import { AccessToken, DataPacket_Kind, RoomServiceClient, TokenVerifier, TrackSource, WebhookReceiver, type WebhookEvent } from 'livekit-server-sdk';
import type { Config } from '../config.js';

export interface JoinGrant {
  roomName: string;
  identity: string;
  name: string;
  isHost: boolean;
  /** Seconds the token stays valid for joining. */
  ttlSeconds?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Thin wrapper around LiveKit so routes stay testable: tests swap in a fake
 * that records calls instead of talking to a media server.
 */
export interface MediaService {
  readonly url: string;
  createJoinToken(grant: JoinGrant): Promise<string>;
  ensureRoom(roomName: string, opts: { maxParticipants: number; emptyTimeoutSeconds?: number }): Promise<void>;
  removeParticipant(roomName: string, identity: string): Promise<void>;
  muteParticipant(roomName: string, identity: string): Promise<void>;
  endRoom(roomName: string): Promise<void>;
  listParticipantCount(roomName: string): Promise<number>;
  receiveWebhook(body: string, authHeader: string | undefined): Promise<WebhookEvent>;
  /** Send a data message from the server to everyone in a room (booth state). Clients trust only these for booths. */
  sendData(roomName: string, topic: string, payload: unknown, to?: string[]): Promise<void>;
  /** Check a join token we issued: which room and who it admits, or null if it isn't valid. */
  verifyJoinToken(token: string): Promise<JoinClaims | null>;
}

/** Who a join token admits, and the flags we put in it. */
export interface JoinClaims {
  room: string;
  identity: string;
  name: string;
  isHost: boolean;
  isPresenter: boolean;
}

/** LiveKit's HTTP API uses http(s); clients connect over ws(s). */
function toHttpUrl(url: string): string {
  return url.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
}

export function createLiveKitService(config: Config): MediaService {
  const rooms = new RoomServiceClient(config.LIVEKIT_API_URL ?? toHttpUrl(config.LIVEKIT_URL), config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);
  const receiver = new WebhookReceiver(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);
  const verifier = new TokenVerifier(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);

  return {
    url: config.LIVEKIT_URL,

    async createJoinToken(grant) {
      const token = new AccessToken(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET, {
        identity: grant.identity,
        name: grant.name,
        ttl: grant.ttlSeconds ?? 60 * 60 * 6,
        metadata: JSON.stringify({ ...grant.metadata, isHost: grant.isHost }),
      });
      token.addGrant({
        room: grant.roomName,
        roomJoin: true,
        roomAdmin: grant.isHost,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
      });
      return token.toJwt();
    },

    async ensureRoom(roomName, opts) {
      await rooms.createRoom({
        name: roomName,
        maxParticipants: opts.maxParticipants,
        emptyTimeout: opts.emptyTimeoutSeconds ?? 5 * 60,
      });
    },

    async removeParticipant(roomName, identity) {
      await rooms.removeParticipant(roomName, identity);
    },

    async muteParticipant(roomName, identity) {
      const participant = await rooms.getParticipant(roomName, identity);
      for (const track of participant.tracks) {
        if (track.source === TrackSource.MICROPHONE && !track.muted) {
          await rooms.mutePublishedTrack(roomName, identity, track.sid, true);
        }
      }
    },

    async endRoom(roomName) {
      try {
        await rooms.deleteRoom(roomName);
      } catch (err) {
        // Deleting a room that no longer exists is fine.
        if (!String(err).includes('not found')) throw err;
      }
    },

    async listParticipantCount(roomName) {
      try {
        const list = await rooms.listParticipants(roomName);
        return list.length;
      } catch {
        return 0;
      }
    },

    async sendData(roomName, topic, payload, to) {
      try {
        await rooms.sendData(roomName, new TextEncoder().encode(JSON.stringify(payload)), DataPacket_Kind.RELIABLE, { topic, destinationIdentities: to });
      } catch {
        // Nobody in the room yet: late arrivals read the state from the API.
      }
    },

    async receiveWebhook(body, authHeader) {
      return receiver.receive(body, authHeader);
    },

    async verifyJoinToken(token) {
      try {
        const claims = await verifier.verify(token);
        if (!claims.video?.roomJoin || !claims.video.room || !claims.sub) return null;
        let meta: { isHost?: unknown; isPresenter?: unknown } = {};
        try {
          meta = JSON.parse(claims.metadata ?? '{}');
        } catch {
          /* no metadata */
        }
        return { room: claims.video.room, identity: claims.sub, name: claims.name ?? '', isHost: meta.isHost === true, isPresenter: meta.isPresenter === true };
      } catch {
        return null;
      }
    },
  };
}

export const roomNameFor = (meetingCode: string) => `mingle-${meetingCode}`;
