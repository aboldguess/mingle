import { type Room, RoomEvent } from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProfileInput } from '../components/AvatarColorPicker';
import { DEFAULT_CAM, DEFAULT_LOOK, type Gesture, GESTURES } from './avatar';
import { BotCrowd } from './bots';
import { BoothPanel, type BoothUpdate, ModelViewer } from './booth-panel';
import { BoothRuntime, type BoothModel, type BoothState, DEMO_BOOTHS, demoDeck } from './booths';
import { sha256, toGlb } from './model-import';
import { Captioner, captionsSupported } from './captions';
import { isTextEntry, World } from './engine';
import { findMatches, type Match } from './match';
import { DEMO_INTERESTS, MAX_INTERESTS, MAX_WAVES, WingmatePanel, type WingmateState } from './wingmate';
import { api } from '../api';
import { connectOnLinkedIn, linkedInNote, normaliseLinkedIn } from '../linkedin';
import { BoardEditor, CardsPanel, PeoplePanel, type PersonRow } from './panels';
import { type Card, type ChatLine, type ScreenMsg, WorldSession } from './session';
import { convertDeck, DECK_ACCEPT, isPowerPoint } from './slides';
import { type EventFile, EventFilesApi, type ScreenId, ScreenSet, stripExt } from './screens';
import { ScreenControls } from './ScreenControls';
import { type BoardId, type Branding, resolveVenue, type VenueDef, type Zone } from './venue';
import { type Stroke, Whiteboards } from './whiteboard';
import { getSite, reportClientError } from '../site';
import { checkSupport } from './support';
import { isTouchDevice, loadAdvancedTouch, saveAdvancedTouch, Thumbstick, useTouchLook } from './touch';
import { CHALLENGES, complete, freshChallenge, GoldenTelly, type ChallengeId } from './challenge';
import { ChallengeList } from './ChallengeList';
import { type Person, Tracker } from './metrics';
import { pulse } from '../pulse';
import { assignSeats, CALL_SECONDS, callableRooms, loadCallSeconds, roomSeats, saveCallSeconds } from './meetings';

/** People you blocked at an event stay blocked if you reload or rejoin it (this browser only). */
const blockedKey = (code?: string) => `mingle.blocked.${code ?? 'solo'}`;
const interestsKey = (code?: string) => `mingle.interests.${code ?? 'solo'}`;
function loadBlocked(code?: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(blockedKey(code)) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : [];
  } catch {
    return [];
  }
}
function saveBlocked(code: string | undefined, ids: Iterable<string>) {
  try {
    localStorage.setItem(blockedKey(code), JSON.stringify([...ids]));
  } catch {
    /* storage unavailable: block still applies for this visit */
  }
}

export interface WorldViewProps {
  mode: 'solo' | 'live';
  name: string;
  color: string;
  profile?: ProfileInput;
  title: string;
  /** Live mode only. */
  room?: Room;
  code?: string;
  isHost?: boolean;
  /** The stage starts roped off for everyone but pre-agreed presenters. */
  stageRestricted?: boolean;
  /** Live mode: our join token, which proves to the server we were admitted (slide uploads). */
  joinToken?: string;
  /** Which venue the event is in: a catalogue id, or a whole definition from the venue builder. The Atrium when left out. */
  venue?: string | VenueDef;
  /** The organiser's interest tags for Wingmate; a demo set when there are none. */
  interestTags?: string[];
  /** Solo demo: start with the camera on (chosen before joining). */
  soloCamera?: { deviceId: string };
  planLimitEndsAt?: string | null;
  /** Live mode: what this event includes. Paid extras it lacks are quietly locked for the host. */
  entitlements?: { plan: string; pass: boolean; features: string[]; breakoutRooms: number | null };
  onLeave: () => void;
  /** What the way out says, when it isn't simply leaving. */
  leaveLabel?: string;
  onEndForAll?: () => void;
}

const EMOTES = ['👋', '👏', '😂', '❤️', '💡', '🎉'];

/** First-run tips, shown one at a time until each is done. */
const TIPS = [
  { id: 'move', text: 'Walk with W A S D and look around with the mouse.', touch: 'Walk with the stick, bottom left. Drag the view to look around.' },
  { id: 'talk', text: 'Walk up to someone to talk: voices get louder as you get closer.', touch: 'Walk up to someone to talk: voices get louder as you get closer.' },
  { id: 'front', text: 'Keynotes are through the big doors. Press F from anywhere for a front-row view.', touch: 'Keynotes are through the big doors. Front row under ⋯ More shows it from anywhere.' },
  { id: 'card', text: 'Stand near someone and press E to give them your business card.', touch: 'Stand near someone and tap ⋯ More → Give card to hand them your business card.' },
  { id: 'pods', text: 'Breakout rooms are soundproof, with a shared whiteboard (B) inside.', touch: 'Breakout rooms are soundproof, with a shared whiteboard inside.' },
  { id: 'more', text: 'Under More: live captions, voice levelling and body language (7 nod, 8 wave, 9 lean in, 0 shrug).', touch: 'Under ⋯ More: people, cards, map, captions, body language and advanced controls.' },
] as const;
type TipId = (typeof TIPS)[number]['id'];

interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function saveJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be blocked */
  }
}

/**
 * The playable venue: a full-screen 3D view plus a HUD with your face cam,
 * familiar meeting controls, chat, minimap, people, cards and the front-row view.
 */
/** Checks the browser can run the venue before building it. */
export function WorldView(props: WorldViewProps) {
  const [support] = useState(() => checkSupport());
  useEffect(() => {
    if (!support.ok) reportClientError('unsupported', new Error(`Unsupported browser: ${support.missing.join('; ')}`));
  }, [support]);
  if (!support.ok) return <Unsupported missing={support.missing} onLeave={props.onLeave} />;
  return <Venue {...props} />;
}

function Unsupported({ missing, onLeave }: { missing: string[]; onLeave: () => void }) {
  return (
    <div className="auth-wrap">
      <div className="card auth-card stack">
        <h1>This browser can’t open the venue</h1>
        <ul>
          {missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
        <p className="muted small">
          Mingle works in the latest Chrome, Edge, Firefox and Safari on a laptop or desktop. If you’re using one of those, check that hardware acceleration is on
          (Chrome and Edge: Settings › System) and that a work policy isn’t blocking WebGL.
        </p>
        <button className="btn btn-primary" onClick={onLeave}>Go back</button>
      </div>
    </div>
  );
}

function Venue(props: WorldViewProps) {
  const { mode, room } = props;
  const isHost = mode === 'solo' || Boolean(props.isHost);
  const containerRef = useRef<HTMLDivElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const selfViewRef = useRef<HTMLVideoElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const frontRowRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<World | null>(null);
  const sessionRef = useRef<WorldSession | null>(null);
  const botsRef = useRef<BotCrowd | null>(null);
  const soloCamRef = useRef<{ stream: MediaStream; video: HTMLVideoElement } | null>(null);
  const lastBlockedToast = useRef(0);
  const boardsRef = useRef<Whiteboards | null>(null);
  const captionerRef = useRef<Captioner | null>(null);
  const matchedRef = useRef(new Set<string>());
  const lastNudge = useRef(0);
  const screensRef = useRef<ScreenSet | null>(null);
  const filesApiRef = useRef<EventFilesApi | null>(null);
  /** Solo demo: files opened from this computer, by made-up id. */
  const soloFilesRef = useRef(new Map<string, File>());
  const persistTimers = useRef<Partial<Record<ScreenId, ReturnType<typeof setTimeout>>>>({});

  const cardsKey = `mingle.cards.${props.code ?? 'demo'}`;
  const [locked, setLocked] = useState(false);
  // Desktop control reminders: each one fades a moment after you first use it.
  const [helpers, setHelpers] = useState({ keys: false, look: false });
  /** Phone or tablet: thumbstick, drag-to-look and a slim side bar instead of the bottom bar. */
  const [touch] = useState(isTouchDevice);
  const [advancedTouch, setAdvancedTouch] = useState(loadAdvancedTouch);
  const [mapOpen, setMapOpen] = useState(false);
  const [emotesOpen, setEmotesOpen] = useState(false);
  const [showHelp, setShowHelp] = useState(true);
  const venueDef = resolveVenue(props.venue);
  const [zone, setZone] = useState<Zone>(venueDef.defaultZone);
  // Tips and help were written for The Atrium; say where things are in other venues.
  const hallLabel = venueDef.rooms.find((r) => r.stage)?.label ?? 'the hall';
  const here = (text: string) =>
    venueDef.id === 'atrium' ? text : text.replace('through the big doors', `in the ${hallLabel.replace(/^The /, '')}`).replace('The glass pods in the back corners are', 'The breakout rooms are');
  const zoneLabel = (z: Zone) => worldRef.current?.venue.labelOf(z) ?? z;
  const zoneKind = (z: Zone | null | undefined) => worldRef.current?.venue.kindOf(z) ?? null;
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [panel, setPanel] = useState<'people' | 'cards' | 'wingmate' | 'booth' | null>(null);
  const boothsRef = useRef<BoothRuntime | null>(null);
  /** Solo demo: models and decks you add stay in this browser, as object URLs by hash. */
  const localAssetsRef = useRef(new Map<string, string>());
  const [boothStates, setBoothStates] = useState<Record<string, BoothState>>({});
  const [inBooth, setInBooth] = useState<string | null>(null);
  const [boothBusy, setBoothBusy] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<BoothModel | null>(null);
  const droppedRef = useRef(new Set<string>());
  const interestTags = props.interestTags?.length ? props.interestTags : DEMO_INTERESTS;
  const [interests, setInterestsState] = useState<string[]>(() => loadJson<string[]>(interestsKey(props.code), []).filter((t) => interestTags.includes(t)).slice(0, MAX_INTERESTS));
  const [waves, setWaves] = useState<WingmateState>(() => ({ outgoing: new Set(), incoming: new Map(), mutual: new Map() }));
  const wavesRef = useRef(waves);
  wavesRef.current = waves;
  const [splat, setSplat] = useState<{ by: string; at: number } | null>(null);
  const [timesSplatted, setTimesSplatted] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [, setTick] = useState(0);
  const [splats, setSplats] = useState(0);
  const [seated, setSeated] = useState(false);
  /** A meeting call counting down: ours (we called it) or someone else's (we're being moved). */
  const [call, setCall] = useState<{ room: string; label: string; by: string; endsAt: number; seat: number | null; mine: boolean; botSeats?: Record<string, number | null> } | null>(null);
  const [callSecs, setCallSecsState] = useState(loadCallSeconds);
  const setCallSecs = (n: number) => {
    setCallSecsState(n);
    saveCallSeconds(n);
  };
  const [callNow, setCallNow] = useState(() => Date.now());
  const [seatHint, setSeatHint] = useState(false);
  const [soloCam, setSoloCam] = useState(false);
  const [soloHand, setSoloHand] = useState(false);
  const [soloMic, setSoloMic] = useState<string | null>(null);
  const [thirdPerson, setThirdPerson] = useState(false);
  const [copied, setCopied] = useState(false);
  const [frontRow, setFrontRow] = useState(false);
  const [cards, setCards] = useState<Card[]>(() => loadJson<Card[]>(cardsKey, []));
  const [announcement, setAnnouncement] = useState<{ text: string; by: string; at: number } | null>(null);
  const [connection, setConnection] = useState<'connected' | 'reconnecting'>('connected');
  const [graphics, setGraphics] = useState<'ok' | 'lost' | 'gone'>('ok');
  const [menuOpen, setMenuOpen] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [levelOn, setLevelOn] = useState(true);
  const [board, setBoard] = useState<BoardId | null>(null);
  const [boardRev, setBoardRev] = useState(0);
  const [groups, setGroups] = useState<{ count: number; mine: number | null } | null>(null);
  const [branding, setBrandingState] = useState<Branding | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [, setScreenRev] = useState(0);
  const [files, setFiles] = useState<EventFile[]>([]);
  const [filesInfo, setFilesInfo] = useState<{ canUpload: boolean; accept: string }>({ canUpload: mode === 'solo', accept: DECK_ACCEPT });
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [screenBusy, setScreenBusy] = useState<string | null>(null);
  const [soloStage, setSoloStage] = useState<{ locked: boolean; presenters: string[]; hushed: boolean }>({ locked: false, presenters: [], hushed: false });
  const trackerRef = useRef<Tracker | null>(null);
  const goldenRef = useRef<GoldenTelly | null>(null);
  const [challenge, setChallenge] = useState(freshChallenge);
  const [tipsDone, setTipsDone] = useState<TipId[]>(() => loadJson<TipId[]>('mingle.tipsDone', []));
  const rerender = useCallback(() => setTick((t) => t + 1), []);

  const toast = useCallback((text: string, action?: Toast['action'], ms = 4500) => {
    const id = Math.random();
    // No keyboard, so no "(L)".
    const words = touch ? text.replace(/ \([A-Z]\)/g, '').replace('Press E near them to give yours back.', '⋯ More → Give card gives yours back.') : text;
    setToasts((t) => [...t.slice(-2), { id, text: words, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, [touch]);

  const doneTip = useCallback((id: TipId) => {
    setTipsDone((d) => {
      if (d.includes(id)) return d;
      const next = [...d, id];
      saveJson('mingle.tipsDone', next);
      return next;
    });
  }, []);

  /** Solo demo: tick a challenge off the list, with a small fanfare. */
  const achieve = useCallback(
    (id: ChallengeId) => {
      if (mode !== 'solo') return;
      setChallenge((s) => complete(s, id, Date.now()));
    },
    [mode],
  );
  const doneCount = challenge.done.length;
  useEffect(() => {
    const t = trackerRef.current;
    if (mode !== 'solo') return;
    if (t) t.challenge = { done: doneCount, total: CHALLENGES.length, seconds: challenge.finishedAt && challenge.startedAt ? Math.round((challenge.finishedAt - challenge.startedAt) / 1000) : null };
    if (!doneCount) return;
    pulse('demo_quest');
    const w = worldRef.current;
    w?.playChime(doneCount === CHALLENGES.length);
    if (doneCount < CHALLENGES.length || !w) return;
    pulse('demo_done');
    // The lot: confetti from the rafters.
    const colors = ['#ff006e', '#ffbe0b', '#06d6a0', '#3a86ff'];
    let n = 0;
    const rain = setInterval(() => {
      const at = w.pos.clone();
      at.x += (Math.random() - 0.5) * 7;
      at.z += (Math.random() - 0.5) * 7;
      at.y += 3.2;
      w.burst(at, colors[n % colors.length]!, 70);
      if (++n > 22) clearInterval(rain);
    }, 140);
    botsRef.current?.applaud();
    return () => clearInterval(rain);
    // Runs when the count goes up, not when the clock is tidied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneCount, mode]);

  const pushChat = useCallback((line: ChatLine) => setChat((c) => [...c.slice(-40), line]), []);

  const addCard = useCallback(
    (card: Card) => {
      setCards((cs) => {
        const next = [...cs.filter((c) => c.id !== card.id), card];
        saveJson(cardsKey, next);
        return next;
      });
    },
    [cardsKey],
  );

  const goToTable = useCallback((table: number) => {
    const w = worldRef.current;
    const t = w?.venue.groupTables[table];
    if (!w || !t) return;
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const x = t.x + Math.cos(a) * 1.3;
      const z = t.y + Math.sin(a) * 1.3;
      if (w.teleport(x, z, Math.atan2(-(t.x - x), -(t.y - z)))) break;
    }
  }, []);

  /** The countdown's over (or "Go now"): take our seat in the meeting room, or the chairperson's spot if we called it. */
  const joinMeeting = useCallback((c: { room: string; seat: number | null; mine: boolean; botSeats?: Record<string, number | null> }) => {
    const w = worldRef.current;
    const lead = w?.venue.leads[c.room];
    if (!w || !lead) return;
    if (c.botSeats) botsRef.current?.callTo(c.botSeats, lead);
    if (c.mine) {
      // The chairperson's spot, or just beside it if someone's already standing there.
      for (const side of [0, 1, -1, 2, -2]) {
        const x = lead.x + Math.cos(lead.yaw) * side * 0.9;
        const z = lead.z - Math.sin(lead.yaw) * side * 0.9;
        if (w.teleport(x, z, lead.yaw) && (side === 2 || side === -2 || w.nearest(0.7) === null)) break;
      }
      return;
    }
    let seat = c.seat;
    if (seat === null || w.seatTaken(seat)) seat = roomSeats(w.venue.seats, c.room, lead).find((i) => !w.seatTaken(i)) ?? null;
    if (seat !== null && w.sit(seat)) return;
    // No chair left: stand near the front, facing the chairperson.
    for (let i = 0; i < 16; i++) {
      const d = 1.6 + i * 0.25;
      const a = lead.yaw + (Math.random() - 0.5) * 1.2;
      const x = lead.x - Math.sin(a) * d;
      const z = lead.z - Math.cos(a) * d;
      if (w.venue.zoneAt(x, z, 0) === c.room && w.teleport(x, z, Math.atan2(-(lead.x - x), -(lead.z - z)))) return;
    }
  }, []);

  const goToAuditorium = useCallback(() => {
    const w = worldRef.current;
    if (!w) return;
    // Somewhere in the hall, a little back from the stage, facing it.
    const hall = w.venue.rooms.find((r) => r.id === w.venue.stage.hall)!.rect;
    const a = w.venue.stage.apron;
    const cx = (a.minX + a.maxX) / 2;
    for (let i = 0; i < 20; i++) {
      const z = Math.min(hall.maxZ - 1, a.maxZ + 3 + Math.random() * Math.max(1, hall.maxZ - a.maxZ - 5));
      if (w.teleport(cx + (Math.random() - 0.5) * 3, z, 0)) break;
    }
  }, []);

  // Build the world once.
  useEffect(() => {
    const container = containerRef.current!;
    let disposed = false;
    const world = new World(container, {
      mode: 'play',
      localId: room?.localParticipant.identity ?? 'me',
      name: props.name,
      color: props.color,
      venue: props.venue,
    });
    // The graphics driver can drop us (a sleeping phone, a busy laptop). It usually hands the canvas back.
    let glTimer: ReturnType<typeof setTimeout> | undefined;
    world.renderer.domElement.addEventListener('webglcontextlost', () => {
      if (disposed) return;
      reportClientError('webgl', new Error('WebGL context lost'));
      setGraphics('lost');
      glTimer = setTimeout(() => setGraphics('gone'), 6000);
    });
    world.renderer.domElement.addEventListener('webglcontextrestored', () => {
      clearTimeout(glTimer);
      setGraphics('ok');
    });
    worldRef.current = world;
    world.localAvatar.setTagline(props.profile?.tag ?? '');
    world.localAvatar.setGoal(props.profile?.goal ?? '');
    world.localAvatar.setLook(props.profile?.look ?? DEFAULT_LOOK);
    const boards = new Whiteboards(world.venue);
    boards.onChange = () => setBoardRev((r) => r + 1);
    boardsRef.current = boards;
    const screens = new ScreenSet();
    screensRef.current = screens;
    screens.onChange = (screen) => {
      const canvas = screens.canvas(screen);
      if (screen === 'main') {
        if (sessionRef.current) sessionRef.current.setSlides(canvas, screens.view('main')?.by);
        else if (canvas) world.setScreenCanvas(canvas);
        else if (world.localZone === 'stage' && soloCamRef.current) world.setScreenVideo(soloCamRef.current.video);
        else botsRef.current?.restoreScreen();
      } else {
        world.setPodScreen(screen, canvas);
      }
      setScreenRev((r) => r + 1);
    };
    world.events.onPointerLockChange = setLocked;
    world.touchMode = touch;
    world.advancedTouch = advancedTouch;
    world.events.onZoomChange = setZoom;
    let lastPos = world.pos.clone();
    let walked = 0;
    world.events.onZoneChange = (z) => {
      setZone(z);
      if (z === 'stage') {
        achieve('stage');
        if (mode === 'solo') botsRef.current?.applaud();
      }
      if (z === 'stage') toast(mode === 'live' ? 'You’re at the podium: your mic fills the hall. Put up slides with the podium controls (L), or share your screen (P).' : 'You’re at the podium. Put up slides with the podium controls (L), or turn your camera on to appear on the big screen.');
      const kind = world.venue.kindOf(z);
      if (kind === 'breakout') {
        toast(`${world.venue.labelOf(z).replace(' · private', '')} is a private room: only people inside can hear you. Draw on the whiteboard (B) or put slides on the screen beside it (L).`);
        doneTip('pods');
      }
      if (kind === 'hall') {
        doneTip('front');
        achieve('hall');
      }
    };
    let sitToasts = 0;
    world.events.onSeat = (seat) => {
      setSeated(typeof seat === 'number');
      if (seat === 'taken') toast('Someone’s already sitting there.');
      else if (typeof seat === 'number' && sitToasts++ < 2) toast(touch ? 'You sat down. Push the stick to stand up.' : 'You sat down. Move (W A S D) or right-click to stand up.', undefined, 3000);
    };
    world.events.onBlockedFire = () => {
      if (performance.now() - lastBlockedToast.current < 6000) return;
      lastBlockedToast.current = performance.now();
      toast('Confetti is for the lobby only, so talks and private chats stay focused.');
    };
    const unFrame = world.onFrame(() => {
      walked += world.pos.distanceTo(lastPos);
      lastPos = world.pos.clone();
      if (walked > 4) doneTip('move');
      if (walked > 1 && mode === 'solo') setChallenge((s) => (s.startedAt ? s : { ...s, startedAt: Date.now() }));
      const near = world.nearest(3);
      if (near) doneTip('talk');
    });

    // Exhibitor booths: fascia, looping TV and models on the plinths.
    const demoDecks = new Map<string, ReturnType<typeof demoDeck>>();
    const booths = new BoothRuntime(world.venue, {
      assetUrl: (h) => localAssetsRef.current.get(h) ?? `/api/booth-assets/${h}`,
      localDeck: (k) => demoDecks.get(k) ?? null,
      player: () => world.pos,
    });
    boothsRef.current = booths;
    const unBooths = world.onFrame((dt) => booths.tick(dt));
    if (booths.slots.length && mode === 'live' && props.code) {
      void fetch(`/api/meetings/${props.code}/booths`, { credentials: 'same-origin', headers: props.joinToken ? { 'x-mingle-token': props.joinToken } : {} })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { serverTime: number; booths: BoothState[] } | null) => {
          if (!data || boothsRef.current !== booths) return;
          booths.clockOffset = data.serverTime - Date.now();
          for (const b of data.booths) booths.apply(b.slot, b);
          setBoothStates(Object.fromEntries(data.booths.map((b) => [b.slot, b])));
        })
        .catch(() => {});
    } else if (booths.slots.length) {
      // Solo demo: made-up exhibitors, and you're staff everywhere so you can try the controls.
      const demo: Record<string, BoothState> = {};
      booths.slots.forEach((slot, i) => {
        const d = DEMO_BOOTHS[i % DEMO_BOOTHS.length]!;
        const key = `demo-${i}`;
        demoDecks.set(key, demoDeck(d.name, d.color, d.slides));
        demo[slot] = { slot, name: d.name, color: d.color, tagline: d.tagline, link: d.link, staff: true, models: [], tv: { mode: 'loop', deck: key, deckName: 'Demo slides', seconds: 6, loopStart: Date.now() - i * 2000, index: 0, changedAt: 0 } };
        booths.apply(slot, demo[slot]);
      });
      setBoothStates(demo);
    }

    if (mode === 'live' && room) {
      const session = new WorldSession(room, world, props.color, { stageRestricted: props.stageRestricted });
      sessionRef.current = session;
      (window as unknown as { __mingleSession?: WorldSession }).__mingleSession = session;
      session.setProfile({ ...(props.profile ?? {}), interests });
      void getSite().then((site) => (session.blockedWords = new Set(site.blockedWords)));
      for (const id of loadBlocked(props.code)) session.setBlocked(id, true);
      session.events = {
        onChat: pushChat,
        onRosterChange: rerender,
        onSocialChange: rerender,
        onSplatted: (by) => setSplat({ by, at: Date.now() }),
        onScreenOwner: (who) => who && toast(`${who} ${who.endsWith('slides') ? 'are' : 'is'} on the big screen · press F for a front-row view`),
        onCard: (card) => {
          addCard(card);
          if (card.linkedin) {
            const url = card.linkedin;
            toast(
              `${card.name} gave you their business card. Press E near them to give yours back.`,
              { label: 'Connect on LinkedIn', run: () => void connectOnLinkedIn(url, linkedInNote(card.name, props.title)) },
              12000,
            );
          } else {
            toast(`${card.name} gave you their business card. Press E near them to give yours back.`);
          }
        },
        onSummon: (by) => toast(`${by} is calling everyone to the auditorium.`, { label: 'Take me there', run: goToAuditorium }, 15000),
        onMeetingCall: ({ room: r, seconds, seat, byName }) => {
          const label = world.venue.labelOf(r).replace(' · private', '');
          setCall({ room: r, label, by: byName, endsAt: Date.now() + seconds * 1000, seat, mine: false });
        },
        onAnnounce: (text, by) => setAnnouncement({ text, by, at: Date.now() }),
        onWave: (id, name) => wavedAtRef.current(id, name),
        onBooth: (b) => applyBoothRef.current(b),
        onLead: (slot, card) => {
          addCard(card);
          toast(`🥣 ${card.name} dropped their card in your booth’s bowl. It’s in your Cards.`, undefined, 8000);
        },
        onConnection: (state) => setConnection(state),
        onGroups: (table, by) => {
          if (table === null) {
            setGroups(null);
            toast(`${by} ended the discussion groups. Mingle freely!`);
            return;
          }
          setGroups({ count: 0, mine: table });
          goToTable(table);
          toast(`${by} split the room into discussion groups. You're at table ${table + 1}.`, undefined, 7000);
        },
        onBranding: (b) => {
          world.venue.setBranding(b);
          setBrandingState(b);
        },
        onStroke: (st) => boards.add(st),
        onBoardClear: (b) => boards.clear(b),
        onStageChange: rerender,
        onScreen: (screen, show, by) => applyRemoteScreen(screen, show, by),
        onHushMuted: () => toast('The host has hushed the audience, so your mic stays off in the auditorium. Raise your hand (R) to ask for the mic.', undefined, 6000),
      };
      world.events.onHit = ((orig) => (id: string) => {
        orig?.(id);
        setSplats((n) => n + 1);
        trackerRef.current?.count('confetti');
      })(world.events.onHit);
      if (props.code) {
        // Put up whatever the screens were showing before we walked in.
        const filesApi = new EventFilesApi(props.code, props.joinToken);
        filesApiRef.current = filesApi;
        void refreshFiles();
        filesApi
          .screens()
          .then((now) => {
            for (const [screen, show] of Object.entries(now) as Array<[ScreenId, { fileId: string; page: number; by: string }]>) void loadScreen(screen, show.fileId, show.page, show.by);
          })
          .catch(() => {});
      }
    } else {
      const bots = new BotCrowd(world, { lobby: 9, audience: 7, keynote: true, blastPlayer: true });
      botsRef.current = bots;
      world.events.onHit = (id) => {
        bots.react(id);
        setSplats((n) => n + 1);
        trackerRef.current?.count('confetti');
        setChallenge((s) => {
          const shots = Math.min(3, s.shots + 1);
          return shots === 3 ? complete({ ...s, shots }, 'confetti', Date.now()) : { ...s, shots };
        });
      };
      bots.onHello = (id) => {
        trackerRef.current?.greeted.add(id);
        achieve('hello');
        doneTip('talk');
      };
      goldenRef.current = new GoldenTelly(world, () => {
        achieve('secret');
        toast('📺 You found the golden telly! Nobody ever looks back here.', undefined, 6000);
      });
      world.events.onLocalHit = (id) => setSplat({ by: bots.nameOf(id) ?? 'Someone', at: Date.now() });
      bots.onSay = (b, text) => pushChat({ id: Math.random(), from: b.name, color: world.getAvatar(b.id)?.color ?? '#fff', text, at: Date.now() });
    }
    const tracker = new Tracker({
      mode,
      title: props.title,
      name: props.name,
      color: props.color,
      world,
      nameOf: (id) => (room ? room.remoteParticipants.get(id)?.name || undefined : botsRef.current?.nameOf(id)),
      speaking: () => Boolean(room?.localParticipant.isSpeaking),
      people: () => {
        const out: Person[] = [];
        for (const id of world.remoteIds()) {
          const p = world.remotePosition(id);
          if (!p) continue;
          const who = room?.remoteParticipants.get(id);
          if (who?.name) tracker.remember(id, who.name);
          out.push({ id, x: p.x, z: p.z, zone: world.zoneOf(id), speaking: who ? who.isSpeaking : Boolean(botsRef.current?.isTalking(id)) });
        }
        return out;
      },
      send:
        mode === 'live' && props.code && props.joinToken
          ? (body) =>
              void fetch(`/api/meetings/${props.code}/activity`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-mingle-token': props.joinToken! }, body: JSON.stringify(body), keepalive: true }).catch(() => {})
          : undefined,
    });
    trackerRef.current = tracker;
    tracker.start();
    pulse(mode === 'live' ? 'event_joined' : 'demo_enter');
    world.start();
    // Handy for debugging and the browser smoke tests.
    (window as unknown as { __mingleWorld?: World }).__mingleWorld = world;

    const mapTimer = setInterval(() => {
      const ctx = minimapRef.current?.getContext('2d');
      if (ctx) world.drawMinimap(ctx, (id) => ({ color: sessionRef.current?.colorOf(id) ?? world.getAvatar(id)?.color ?? '#fff' }));
      setThirdPerson(world.thirdPerson);
      // "Right-click to sit" when the crosshair is on a chair.
      setSeatHint(!touch && world.isLocked && world.seated === null && world.seatAtScreen(null) !== null);
    }, 120);

    return () => {
      disposed = true;
      clearTimeout(glTimer);
      clearInterval(mapTimer);
      tracker.stop();
      goldenRef.current?.dispose();
      goldenRef.current = null;
      unFrame();
      unBooths();
      booths.dispose();
      boothsRef.current = null;
      for (const url of localAssetsRef.current.values()) URL.revokeObjectURL(url);
      localAssetsRef.current.clear();
      screensRef.current?.dispose();
      screensRef.current = null;
      filesApiRef.current = null;
      captionerRef.current?.stop();
      captionerRef.current = null;
      boardsRef.current = null;
      setChat([]);
      sessionRef.current?.dispose();
      sessionRef.current = null;
      botsRef.current?.dispose();
      botsRef.current = null;
      soloCamRef.current?.stream.getTracks().forEach((t) => t.stop());
      soloCamRef.current = null;
      world.dispose();
      worldRef.current = null;
    };
    // The world is built once per mount; name/colour changes are not live-updated.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, mode]);

  // Keep the self-view in sync with whichever camera is live.
  const local = room?.localParticipant;
  const camOn = mode === 'live' ? Boolean(local?.isCameraEnabled) : soloCam;
  const micOn = mode === 'live' ? Boolean(local?.isMicrophoneEnabled) : false;
  const sharing = Boolean(local?.isScreenShareEnabled);
  const handUp = mode === 'live' ? Boolean(sessionRef.current?.handUp) : soloHand;
  useEffect(() => {
    const el = selfViewRef.current;
    if (!el) return;
    const src = mode === 'live' ? sessionRef.current?.localVideo?.srcObject : soloCamRef.current?.stream;
    if (el.srcObject !== (src ?? null)) el.srcObject = (src as MediaStream | undefined) ?? null;
  });

  // Live room: re-render on local track changes so buttons stay honest.
  useEffect(() => {
    if (!room) return;
    const events = [RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted] as const;
    for (const e of events) room.on(e, rerender);
    return () => {
      for (const e of events) room.off(e, rerender);
    };
  }, [room, rerender]);

  // Solo mode: show your own camera on the big screen while on stage (slides win).
  useEffect(() => {
    const world = worldRef.current;
    if (mode !== 'solo' || !world) return;
    const slides = screensRef.current?.canvas('main');
    if (slides) world.setScreenCanvas(slides);
    else if (zone === 'stage' && soloCamRef.current) world.setScreenVideo(soloCamRef.current.video);
    else botsRef.current?.restoreScreen();
  }, [zone, soloCam, mode]);

  // Solo mode: the host's stage controls drive the rope locally.
  useEffect(() => {
    if (mode === 'solo') worldRef.current?.setStageAccess(soloStage.locked, true);
  }, [mode, soloStage.locked]);

  // Front-row view: copy whatever is on the big screen into a full-window canvas.
  useEffect(() => {
    if (sessionRef.current) sessionRef.current.frontRow = frontRow;
    if (!frontRow) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = frontRowRef.current;
      const src = worldRef.current?.screenSource();
      if (!canvas || !src) return;
      const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
      const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
      if (!sw || !sh) return;
      if (canvas.width !== sw || canvas.height !== sh) {
        canvas.width = sw;
        canvas.height = sh;
      }
      canvas.getContext('2d')?.drawImage(src, 0, 0, sw, sh);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [frontRow]);

  // Freeze walking while the whiteboard is open, so drawing doesn't move you.
  useEffect(() => {
    const w = worldRef.current;
    if (!w || !board) return;
    w.inputEnabled = false;
    w.clearKeys();
    return () => {
      w.inputEnabled = true;
    };
  }, [board]);

  // Announcements fade after a while.
  useEffect(() => {
    if (!announcement) return;
    const t = setTimeout(() => setAnnouncement(null), 12000);
    return () => clearTimeout(t);
  }, [announcement]);

  const resumeAudio = () => {
    void sessionRef.current?.audioContext.resume();
    void room?.startAudio();
  };

  const toggleMic = async () => {
    if (!local) return toast('The mic needs a live event. This is the solo demo.');
    try {
      await local.setMicrophoneEnabled(!local.isMicrophoneEnabled);
    } catch (e) {
      toast(`Microphone problem: ${(e as Error).message}`);
    }
    rerender();
  };

  const toggleCam = async () => {
    const world = worldRef.current;
    if (mode === 'solo') {
      if (soloCamRef.current) {
        soloCamRef.current.stream.getTracks().forEach((t) => t.stop());
        soloCamRef.current = null;
        world?.localAvatar.setVideo(null);
        setSoloCam(false);
        return;
      }
      try {
        const deviceId = props.soloCamera?.deviceId;
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, deviceId: deviceId ? { exact: deviceId } : undefined } });
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play();
        soloCamRef.current = { stream, video };
        world?.localAvatar.setVideo(video);
        setSoloCam(true);
        toast(touch ? 'Camera on. ⋯ More → Third person shows you your own telly head.' : 'Camera on. Press V to see your own telly head.');
      } catch (e) {
        toast(`Camera problem: ${(e as Error).message}`);
      }
      return;
    }
    if (!local) return;
    try {
      await local.setCameraEnabled(!local.isCameraEnabled);
    } catch (e) {
      toast(`Camera problem: ${(e as Error).message}`);
    }
    rerender();
  };

  // ------------------------------------------------------------ screens

  /** The screen you're standing at: the podium on stage, or your pod's. */
  const activeScreen: ScreenId | null = zone === 'stage' ? 'main' : zone && worldRef.current?.venue.boards[zone] ? zone : null;
  const myId = room?.localParticipant.identity ?? 'me';
  const canControl = (screen: ScreenId) => (sessionRef.current ? sessionRef.current.mayControlScreen(myId, screen) : true);

  const refreshFiles = async () => {
    const filesApi = filesApiRef.current;
    if (!filesApi) return;
    try {
      const list = await filesApi.list();
      setFiles(list.files);
      setFilesInfo({ canUpload: list.canUpload, accept: list.accept });
    } catch {
      /* not allowed or offline: the library just stays empty */
    }
  };

  /** Open a stored event file on a screen (ours or someone else's change). */
  const loadScreen = async (screen: ScreenId, fileId: string, page: number, by: string, known?: { name: string; screenType: 'pdf' | 'image'; mime: string }) => {
    const screens = screensRef.current;
    const filesApi = filesApiRef.current;
    if (!screens) return;
    let meta = known;
    if (!meta) {
      const f = files.find((x) => x.id === fileId) ?? (filesApi ? (await filesApi.list().catch(() => null))?.files.find((x) => x.id === fileId) : undefined);
      if (!f?.screenType) return;
      meta = { name: f.name, screenType: f.screenType, mime: f.mime };
    }
    const solo = soloFilesRef.current.get(fileId);
    const load = solo ? () => (meta!.screenType === 'pdf' && isPowerPoint(solo) ? convertDeck(solo) : solo.arrayBuffer()) : () => filesApi!.view(fileId);
    if (!solo && !filesApi) return;
    try {
      await screens.show(screen, { id: fileId, ...meta }, page, by, load);
    } catch (e) {
      toast(`Couldn’t show “${stripExt(meta.name)}”: ${(e as Error).message}`, undefined, 7000);
    }
  };

  const applyRemoteScreen = (screen: ScreenId, show: ScreenMsg | null, by: string) => {
    if (!show) {
      screensRef.current?.clear(screen);
      return;
    }
    void loadScreen(screen, show.fileId, show.page, by, { name: show.name, screenType: show.screenType, mime: show.mime });
  };

  /** Tell the room and the server what a screen shows now. The server write is debounced while flicking through. */
  const publishScreen = (screen: ScreenId) => {
    const screens = screensRef.current;
    const session = sessionRef.current;
    const filesApi = filesApiRef.current;
    if (!screens || !session || !filesApi) return;
    const view = screens.view(screen);
    const fileId = screens.fileOn(screen);
    const file = files.find((f) => f.id === fileId);
    const show = view && fileId ? { fileId, page: view.index, name: file?.name ?? view.name, screenType: file?.screenType ?? 'pdf', mime: file?.mime ?? 'application/pdf' } : null;
    session.sendScreen(screen, show);
    clearTimeout(persistTimers.current[screen]);
    persistTimers.current[screen] = setTimeout(() => {
      filesApi.setScreen(screen, show ? { fileId: show.fileId, page: show.page } : null).catch((e) => toast(`The screen changed for everyone here, but late arrivals may not see it: ${(e as Error).message}`));
    }, 400);
  };

  const showOnScreen = async (screen: ScreenId, file: EventFile, page = 0) => {
    if (!file.screenType) return toast('That file can’t go on a screen, but it is in the debrief pack.');
    if (!canControl(screen)) return toast(screen === 'main' ? 'Only presenters can change the big screen.' : 'Step into the pod to use its screen.');
    const session = sessionRef.current;
    // Others start loading straight away, in parallel with us.
    session?.sendScreen(screen, { fileId: file.id, page, name: file.name, screenType: file.screenType, mime: file.mime });
    await loadScreen(screen, file.id, page, props.name, { name: file.name, screenType: file.screenType, mime: file.mime });
    if (screensRef.current?.fileOn(screen) === file.id) publishScreen(screen);
  };

  const goToSlide = async (screen: ScreenId, index: number) => {
    const deck = screensRef.current?.deck(screen);
    if (!deck || !canControl(screen)) return;
    const target = Math.max(0, Math.min(deck.count - 1, index));
    if (target === deck.index) return;
    await deck.go(target);
    publishScreen(screen);
  };

  const takeDown = (screen: ScreenId) => {
    if (!canControl(screen)) return;
    screensRef.current?.clear(screen);
    publishScreen(screen);
  };

  /** Upload a file to the event (or open it locally in the demo), and put it up if the screen is free. */
  const uploadFile = async (screen: ScreenId | null, file: File) => {
    if (mode === 'solo') {
      const id = crypto.randomUUID();
      soloFilesRef.current.set(id, file);
      const image = /^image\//.test(file.type);
      const entry: EventFile = {
        id,
        name: file.name,
        kind: image ? 'image' : 'slides',
        mime: file.type || 'application/pdf',
        bytes: file.size,
        inDebrief: false,
        uploaderName: props.name,
        createdAt: new Date().toISOString(),
        showable: true,
        screenType: image ? 'image' : 'pdf',
        downloadUrl: '',
        viewUrl: '',
        canDelete: true,
      };
      setFiles((fs) => [...fs, entry]);
      if (screen) {
        setScreenBusy(isPowerPoint(file) ? 'Converting your PowerPoint…' : 'Opening…');
        try {
          await loadScreen(screen, id, 0, props.name, { name: file.name, screenType: entry.screenType!, mime: entry.mime });
        } finally {
          setScreenBusy(null);
        }
      }
      return;
    }
    const filesApi = filesApiRef.current;
    if (!filesApi) return;
    setScreenBusy(/\.(pptx?|odp|docx?|odt)$/i.test(file.name) ? 'Uploading and converting…' : 'Uploading…');
    try {
      const { file: saved, warning } = await filesApi.upload(file, file.name);
      setFiles((fs) => [...fs.filter((f) => f.id !== saved.id), saved]);
      if (warning) toast(warning, undefined, 9000);
      else toast(`“${stripExt(saved.name)}” is saved to the event and its debrief pack.`);
      if (screen && saved.screenType && !screensRef.current?.view(screen) && canControl(screen)) await showOnScreen(screen, saved);
    } catch (e) {
      toast((e as Error).message, undefined, 8000);
    } finally {
      setScreenBusy(null);
    }
  };

  const toggleLibrary = () => {
    if (!activeScreen) return toast('Slides go on the big screen (step up to the podium on stage) or on the screens in the glass pods.');
    worldRef.current?.unlock();
    setLibraryOpen((o) => {
      if (!o) void refreshFiles();
      return !o;
    });
  };

  // Close the library when you walk away from the screen.
  useEffect(() => {
    if (!activeScreen) setLibraryOpen(false);
  }, [activeScreen]);

  /** Save a pod whiteboard as a picture in the debrief pack (or download it in the demo). */
  const saveBoard = async (b: BoardId) => {
    const board = worldRef.current?.venue.boards[b];
    if (!board) return;
    const canvas = board.canvas;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    const name = `${board.label} whiteboard ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).replace(':', '.')}.png`;
    if (mode === 'solo' || !filesApiRef.current) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return;
    }
    try {
      const { file } = await filesApiRef.current.upload(blob, name, 'whiteboard');
      setFiles((fs) => [...fs, file]);
      toast('Whiteboard saved to the debrief pack. You can also put it on the pod screen (L).');
    } catch (e) {
      toast((e as Error).message, undefined, 7000);
    }
  };

  // Solo demo: honour "camera on" from the pre-join screen.
  const startedSoloCam = useRef(false);
  useEffect(() => {
    if (mode !== 'solo' || !props.soloCamera || startedSoloCam.current) return;
    startedSoloCam.current = true;
    void toggleCam();
    // Once, on entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleShare = async () => {
    if (!local) return toast('Screen sharing needs a live event.');
    if (!sharing && worldRef.current?.localZone !== 'stage') return toast('Walk onto the stage to share your screen.');
    try {
      worldRef.current?.unlock();
      await local.setScreenShareEnabled(!sharing, { audio: true });
    } catch (e) {
      if ((e as Error).name !== 'NotAllowedError') toast(`Screen share problem: ${(e as Error).message}`);
    }
    rerender();
  };

  const toggleHand = () => {
    const up = !handUp;
    if (sessionRef.current) sessionRef.current.setHand(up);
    else {
      worldRef.current?.localAvatar.setHand(up);
      setSoloHand(up);
    }
    if (up) toast('Hand raised. The host can pass you the mic so the whole hall hears you.');
  };

  const giveCard = () => {
    const world = worldRef.current;
    const id = world?.nearest(3.5);
    if (!world || !id) return toast('Stand next to someone (within a few steps) and press E to give them your card.');
    doneTip('card');
    trackerRef.current?.count('cards');
    world.localAvatar.emote('🪪');
    if (sessionRef.current) {
      sessionRef.current.giveCard(id, props.profile?.linkedin);
      toast(`You gave ${sessionRef.current.nameOf(id)} your card. It goes in their connections book.`);
      // The server keeps it for them, so it is still there after the event, on any computer.
      if (props.code && props.joinToken) {
        const p = props.profile;
        void fetch(`/api/meetings/${props.code}/cards`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-mingle-token': props.joinToken },
          body: JSON.stringify({ to: id, card: { name: props.name, tag: p?.tag ?? '', goal: p?.goal ?? '', contact: p?.contact ?? '', pronouns: p?.pronouns ?? '', linkedin: normaliseLinkedIn(p?.linkedin ?? '') ?? '', color: props.color, look: p?.look ?? null } }),
        }).catch(() => {});
      }
    } else {
      const card = botsRef.current?.cardOf(id);
      if (!card) return;
      addCard(card);
      world.getAvatar(id)?.emote('🪪');
      botsRef.current?.thank(id);
      achieve('card');
      toast(`You swapped cards with ${card.name}. See them under Cards.`);
    }
  };

  const blockPerson = (id: string, on: boolean) => {
    const session = sessionRef.current;
    if (!session) return;
    session.setBlocked(id, on);
    saveBlocked(props.code, session.blocked);
    toast(on ? `Blocked ${session.nameOf(id)}: you won't see or hear them. Report them if the host should know.` : `Unblocked ${session.nameOf(id)}`);
  };

  const reportPerson = async (id: string, name: string, reason: string, details: string) => {
    if (!props.code) return;
    const res = await fetch(`/api/meetings/${props.code}/reports`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(props.joinToken ? { 'x-mingle-token': props.joinToken } : {}) },
      body: JSON.stringify({ identity: id, name, reason, details: details.trim() || undefined }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? 'Could not send the report');
  };

  const goTo = (id: string) => {
    const ok = worldRef.current?.teleportTo(id);
    if (!ok) toast('Couldn’t find a free spot next to them. Try again in a moment.');
  };

  const passMic = (id: string | null) => {
    if (sessionRef.current) sessionRef.current.passMic(id);
    else {
      setSoloMic(id);
      if (id) botsRef.current?.lowerHand(id);
      if (id === 'me') {
        worldRef.current?.localAvatar.setHand(false);
        setSoloHand(false);
      }
    }
    rerender();
  };

  /** Call everyone to a meeting room, seated after the countdown. */
  const callMeeting = (r: string) => {
    const w = worldRef.current;
    const lead = w?.venue.leads[r];
    if (!w || !lead) return;
    const label = w.venue.labelOf(r).replace(' · private', '');
    let botSeats: Record<string, number | null> | undefined;
    let count = 0;
    if (sessionRef.current) count = sessionRef.current.callMeeting(r, callSecs);
    else if (botsRef.current) {
      botSeats = assignSeats(w.venue.seats, r, lead, botsRef.current.positions);
      count = Object.keys(botSeats).length;
    }
    const c = { room: r, label, by: 'You', endsAt: Date.now() + callSecs * 1000, seat: null, mine: true, botSeats };
    if (callSecs === 0) joinMeeting(c);
    else setCall(c);
    toast(count ? `Calling ${count} ${count === 1 ? 'person' : 'people'} to the ${label}.` : `Nobody else is here yet. You’ll be taken to the ${label}.`);
  };

  // Tick the meeting countdown, and move us when it runs out.
  useEffect(() => {
    if (!call) return;
    const t = setInterval(() => {
      const now = Date.now();
      setCallNow(now);
      if (now >= call.endsAt) {
        setCall(null);
        joinMeeting(call);
      }
    }, 200);
    return () => clearInterval(t);
  }, [call, joinMeeting]);

  const announce = (text: string) => {
    if (!text.trim()) return;
    sessionRef.current?.announce(text);
    setAnnouncement({ text: text.trim(), by: props.name, at: Date.now() });
  };

  const emote = (e: string) => {
    trackerRef.current?.count('reactions');
    if (sessionRef.current) sessionRef.current.emote(e);
    else worldRef.current?.localAvatar.emote(e);
  };

  const openChat = () => {
    const world = worldRef.current;
    if (world) {
      world.inputEnabled = false;
      world.clearKeys();
    }
    setChatOpen(true);
    setTimeout(() => chatInputRef.current?.focus(), 0);
  };

  const closeChat = (relock: boolean) => {
    setChatOpen(false);
    setChatText('');
    const world = worldRef.current;
    if (world) {
      world.inputEnabled = true;
      if (relock && !world.isLocked) void world.lock();
    }
  };

  const sendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatText.trim();
    if (text) {
      if (sessionRef.current) sessionRef.current.chat(text);
      else {
        worldRef.current?.localAvatar.say(text);
        pushChat({ id: Date.now(), from: props.name, color: props.color, text, at: Date.now() });
        botsRef.current?.hear();
      }
    }
    closeChat(true);
  };

  /** Show a booth's new state. Broadcasts don't say who is staff, so keep what we knew. */
  const applyBooth = (b: BoothState) => {
    setBoothStates((all) => {
      const prev = all[b.slot];
      const next = { ...b, staff: b.staff || Boolean(prev?.staff), staffEmails: b.staffEmails ?? prev?.staffEmails };
      boothsRef.current?.apply(b.slot, next);
      return { ...all, [b.slot]: next };
    });
  };
  const applyBoothRef = useRef(applyBooth);
  applyBoothRef.current = applyBooth;

  /** Run a booth change: through the server in a live event, or right here in the solo demo. */
  const boothCall = async (label: string, live: () => Promise<Response>, solo: () => Promise<BoothState | null>) => {
    setBoothBusy(label);
    try {
      if (mode === 'live') {
        const res = await live();
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error?.message ?? `That didn’t work (${res.status}).`);
        if (data?.booth) applyBooth(data.booth as BoothState);
      } else {
        const next = await solo();
        if (next) applyBooth(next);
      }
    } catch (err) {
      toast((err as Error).message || 'That didn’t work.', undefined, 8000);
    } finally {
      setBoothBusy(null);
    }
  };
  const boothUrl = (slot: string, rest = '') => `/api/meetings/${props.code}/booths/${slot}${rest}`;

  const uploadBoothModel = (slot: string, file: File) =>
    boothCall(
      `Checking ${file.name}…`,
      async () => fetch(boothUrl(slot, `/models?name=${encodeURIComponent(file.name)}`), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'model/gltf-binary' }, body: await toGlb(file) }),
      async () => {
        const glb = await toGlb(file);
        const hash = await sha256(glb);
        if (!localAssetsRef.current.has(hash)) localAssetsRef.current.set(hash, URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' })));
        const b = boothStates[slot]!;
        if (b.models.some((m) => m.hash === hash)) return null;
        const plinths = boothPlinths(slot);
        const name = file.name.replace(/\.(glb|gltf|stl|obj)$/i, '').slice(0, 60) || 'Model';
        return { ...b, models: [...b.models, { hash, name, caption: '', onShow: b.models.filter((m) => m.onShow).length < plinths, triangles: 0 }] };
      },
    );

  const uploadBoothDeck = (slot: string, file: File) =>
    boothCall(
      `Uploading ${file.name}…`,
      async () => {
        const pdf = isPowerPoint(file) ? await convertDeck(file, props.code ? { code: props.code, joinToken: props.joinToken } : undefined) : await file.arrayBuffer();
        return fetch(boothUrl(slot, `/deck?name=${encodeURIComponent(file.name)}`), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/pdf' }, body: pdf });
      },
      async () => {
        const pdf = isPowerPoint(file) ? await convertDeck(file) : await file.arrayBuffer();
        const hash = await sha256(pdf);
        if (!localAssetsRef.current.has(hash)) localAssetsRef.current.set(hash, URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' })));
        const b = boothStates[slot]!;
        return { ...b, tv: { ...b.tv, deck: hash, deckName: file.name.replace(/\.(pdf|pptx?)$/i, ''), mode: 'loop', loopStart: Date.now(), index: 0 } };
      },
    );

  const updateBooth = (slot: string, patch: BoothUpdate) =>
    boothCall(
      'Saving…',
      () => fetch(boothUrl(slot), { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }),
      async () => {
        const b = boothStates[slot]!;
        const tv = { ...b.tv };
        if (patch.tv) {
          if (patch.tv.seconds !== undefined) tv.seconds = patch.tv.seconds;
          if (patch.tv.mode && patch.tv.mode !== tv.mode) {
            tv.mode = patch.tv.mode;
            if (tv.mode === 'loop') tv.loopStart = Date.now();
          }
          if (patch.tv.index !== undefined) tv.index = patch.tv.index;
          if (tv.mode === 'manual') tv.changedAt = Date.now();
        }
        const byHash = new Map(b.models.map((m) => [m.hash, m]));
        let shown = 0;
        const models = patch.models
          ? patch.models.map((m) => {
              const onShow = m.onShow && shown < boothPlinths(slot);
              if (onShow) shown++;
              return { ...byHash.get(m.hash)!, caption: m.caption, onShow };
            })
          : b.models;
        return { ...b, tv, models, tagline: patch.tagline ?? b.tagline, link: patch.link ?? b.link };
      },
    );

  const removeBoothDeck = (slot: string) =>
    boothCall(
      'Removing the slides…',
      () => fetch(boothUrl(slot, '/deck'), { method: 'DELETE', credentials: 'same-origin' }),
      async () => ({ ...boothStates[slot]!, tv: { ...boothStates[slot]!.tv, deck: null, deckName: '' } }),
    );

  const dropCardInBowl = (slot: string) => {
    const b = boothStates[slot];
    if (!b) return;
    droppedRef.current.add(slot);
    rerender();
    if (mode !== 'live' || !props.code || !props.joinToken) {
      toast(`Your card is in ${b.name}’s bowl. (In a real event their staff get it in their connections book.)`);
      return;
    }
    const p = props.profile;
    void fetch(boothUrl(slot, '/card'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-mingle-token': props.joinToken },
      body: JSON.stringify({ card: { name: props.name, tag: p?.tag ?? '', goal: p?.goal ?? '', contact: p?.contact ?? '', pronouns: p?.pronouns ?? '', linkedin: normaliseLinkedIn(p?.linkedin ?? '') ?? '', color: props.color, look: p?.look ?? null } }),
    })
      .then((r) => toast(r.ok ? `Your card is in ${b.name}’s bowl. Their staff will be in touch.` : 'Couldn’t drop your card just now. Try again in a moment.'))
      .catch(() => toast('Couldn’t drop your card just now. Try again in a moment.'));
  };

  const boothPlinths = (slot: string) => worldRef.current?.venue.booths.find((b) => b.slot.id === slot)?.plinths.length ?? 1;

  /** Someone waved at us. If we'd already waved at them, it's a match. */
  const wavedAt = (id: string, name: string) => {
    const w = wavesRef.current;
    if (w.mutual.has(id)) return;
    if (w.outgoing.has(id)) {
      matchWith(id, name);
      return;
    }
    if (w.incoming.size >= 10) return;
    setWaves((s) => ({ ...s, incoming: new Map(s.incoming).set(id, name) }));
    toast(`👋 ${name} waved at you from Wingmate.`, { label: 'Wave back', run: () => waveAt(id, name) }, 12000);
  };
  const wavedAtRef = useRef(wavedAt);
  wavedAtRef.current = wavedAt;

  const matchWith = (id: string, name: string) => {
    setWaves((s) => {
      const outgoing = new Set(s.outgoing);
      outgoing.delete(id);
      const incoming = new Map(s.incoming);
      incoming.delete(id);
      return { outgoing, incoming, mutual: new Map(s.mutual).set(id, name) };
    });
    worldRef.current?.getAvatar(id)?.setBeacon(true);
    toast(`✨ You and ${name} both waved. Follow the pink beacon!`, { label: 'Take me there', run: () => goTo(id) }, 12000);
  };

  /** Wave at someone (or wave back). Only they see it. */
  const waveAt = (id: string, name: string) => {
    const w = wavesRef.current;
    if (w.mutual.has(id) || w.outgoing.has(id)) return;
    if (w.incoming.has(id)) {
      sessionRef.current?.wave(id);
      matchWith(id, name);
      return;
    }
    if (w.outgoing.size >= MAX_WAVES) {
      toast(`You have ${MAX_WAVES} waves waiting for an answer. Go say hello in person!`);
      return;
    }
    setWaves((s) => ({ ...s, outgoing: new Set(s.outgoing).add(id) }));
    if (sessionRef.current) sessionRef.current.wave(id);
    else if (id.startsWith('bot-')) {
      // Demo bots are friendly: most wave back after a moment.
      if (Math.random() < 0.8) setTimeout(() => wavedAtRef.current(id, name), 1500 + Math.random() * 1500);
    }
    toast(`You waved at ${name}. If they wave back you’ll both get a beacon.`);
  };

  const setInterests = (tags: string[]) => {
    setInterestsState(tags);
    saveJson(interestsKey(props.code), tags);
    const session = sessionRef.current;
    if (session) session.setProfile({ ...session.profile, interests: tags });
  };

  const togglePanel = (which: 'people' | 'cards' | 'wingmate' | 'booth') => {
    setPanel((p) => {
      if (p !== which) worldRef.current?.unlock(); // free the mouse so the list can be clicked
      return p === which ? null : which;
    });
  };

  const toggleFrontRow = () => {
    setFrontRow((f) => !f);
    doneTip('front');
  };

  const gesture = (g: Gesture) => {
    if (sessionRef.current) sessionRef.current.gesture(g);
    else worldRef.current?.localAvatar.playGesture(g);
    doneTip('more');
  };

  const toggleCaptions = () => {
    if (captionsOn) {
      captionerRef.current?.stop();
      captionerRef.current = null;
      setCaptionsOn(false);
      return;
    }
    if (!captionsSupported()) return toast('Live captions need Chrome or Edge.');
    const c = new Captioner(
      (text) => {
        if (sessionRef.current) {
          if (room?.localParticipant.isMicrophoneEnabled) sessionRef.current.caption(text);
        } else {
          worldRef.current?.localAvatar.caption(text);
          pushChat({ id: Math.random(), from: props.name, color: props.color, text, at: Date.now(), caption: true });
        }
      },
      (msg) => {
        toast(msg);
        setCaptionsOn(false);
      },
    );
    c.start();
    captionerRef.current = c;
    setCaptionsOn(true);
    doneTip('more');
    toast('Live captions on: what you say appears over your head and in the chat for people nearby.');
  };

  const toggleLevel = () => {
    const on = !levelOn;
    setLevelOn(on);
    if (sessionRef.current) sessionRef.current.levelVoices = on;
    toast(on ? 'Voice levelling on: quiet and loud voices are evened out.' : 'Voice levelling off.');
  };

  const openBoard = () => {
    const z = worldRef.current?.localZone;
    if (!z || zoneKind(z) !== 'breakout') return toast(venueDef.id === 'atrium' ? 'Whiteboards are in the glass pods at the back of the lobby.' : 'Whiteboards are in the breakout rooms.');
    worldRef.current?.unlock();
    setBoard(z);
    setMenuOpen(false);
  };

  const drawStroke = (st: Stroke) => {
    boardsRef.current?.add(st);
    sessionRef.current?.stroke(st);
  };

  const wipeBoard = (b: BoardId) => {
    boardsRef.current?.clear(b);
    sessionRef.current?.clearBoard(b);
  };

  /** Host: split everyone (except whoever is presenting) into n tables. */
  const makeGroups = (n: number) => {
    const world = worldRef.current;
    if (!world) return;
    const meId = room?.localParticipant.identity ?? 'me';
    const ids = (mode === 'live' && room ? [meId, ...room.remoteParticipants.keys()] : [meId, ...(botsRef.current?.mobileIds ?? [])]).filter(
      (id) => (id === meId ? world.localZone : world.zoneOf(id)) !== 'stage',
    );
    const shuffled = [...ids].sort(() => Math.random() - 0.5);
    const tables = Math.max(1, Math.min(n, world.venue.groupTables.length, shuffled.length));
    const seats: Record<string, number> = {};
    shuffled.forEach((id, i) => (seats[id] = i % tables));
    if (sessionRef.current) sessionRef.current.setGroups(seats);
    else botsRef.current?.seat(seats, world.venue.groupTables);
    const mine = seats[meId] ?? null;
    setGroups({ count: tables, mine });
    if (mine !== null) goToTable(mine);
    toast(`Split ${ids.length} people across ${tables} tables. Use “Visit” to drop in on any table.`);
  };

  const endGroups = () => {
    if (sessionRef.current) sessionRef.current.setGroups({});
    else botsRef.current?.seat({}, worldRef.current?.venue.groupTables ?? []);
    setGroups(null);
  };

  const setStageLocked = (locked: boolean) => {
    if (sessionRef.current) sessionRef.current.setStageLocked(locked);
    else setSoloStage((st) => ({ ...st, locked }));
    toast(locked ? 'Stage roped off: only presenters (and hosts) can go up. Make someone a presenter from their row below.' : 'The stage is open to everyone.');
    rerender();
  };

  const setPresenter = (id: string, on: boolean) => {
    if (sessionRef.current) sessionRef.current.setPresenter(id, on);
    else setSoloStage((st) => ({ ...st, presenters: on ? [...st.presenters, id] : st.presenters.filter((x) => x !== id) }));
    rerender();
  };

  const setHush = async (on: boolean) => {
    const session = sessionRef.current;
    if (!session) {
      setSoloStage((st) => ({ ...st, hushed: on }));
      toast(on ? 'Audience hushed (the bots were quiet anyway).' : 'The audience can talk again.');
      return;
    }
    const ids = session.setHush(on);
    if (on && ids.length && props.code) {
      // Also mute them at the media server, so nobody's mic stays live.
      try {
        await api(`/meetings/${props.code}/mute-many`, { body: { identities: ids } });
      } catch (e) {
        toast(`Couldn’t mute everyone: ${(e as Error).message}`);
      }
    }
    toast(on ? `Audience hushed: ${ids.length} mic${ids.length === 1 ? '' : 's'} in the auditorium muted, and they stay off until you lift it. Pass the mic for questions.` : 'The audience can talk again.');
  };

  const applyBranding = (b: Branding) => {
    worldRef.current?.venue.setBranding(b);
    sessionRef.current?.setBranding(b);
    setBrandingState(b);
    toast('Venue signage updated for everyone.');
  };

  const leave = () => {
    worldRef.current?.unlock();
    if (room) void room.disconnect();
    props.onLeave();
  };

  const onMinimapClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const world = worldRef.current;
    const c = e.currentTarget;
    if (!world) return;
    const r = c.getBoundingClientRect();
    const p = world.minimapToWorld(((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height, c.width, c.height);
    if (!world.teleport(p.x, p.z)) toast('Can’t stand there. Pick an open spot on the map.');
  };

  // Touch: drag the view to look, tap it for confetti.
  const getWorld = useCallback(() => worldRef.current, []);
  // A tap on a chair sits on it; anywhere else it's confetti.
  useTouchLook(containerRef, getWorld, touch, (x, y) => {
    const w = worldRef.current;
    if (!w) return;
    if (w.seated !== null) return;
    if (x !== undefined && y !== undefined && w.sitAtScreen({ x, y })) return;
    w.fire();
  });

  // Desktop helpers: walking with the keys, or looking with the mouse, retires its reminder.
  useEffect(() => {
    if (touch || (helpers.keys && helpers.look)) return;
    const walkKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    let moved = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (walkKeys.has(e.code)) setHelpers((h) => (h.keys ? h : { ...h, keys: true }));
    };
    const onMouse = (e: MouseEvent) => {
      if (!document.pointerLockElement) return;
      moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      if (moved > 120) setHelpers((h) => (h.look ? h : { ...h, look: true }));
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousemove', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousemove', onMouse);
    };
  }, [touch, helpers.keys, helpers.look]);
  const [helpersGone, setHelpersGone] = useState(false);
  useEffect(() => {
    if (!helpers.keys || !helpers.look) return;
    const t = setTimeout(() => setHelpersGone(true), 2000);
    return () => clearTimeout(t);
  }, [helpers.keys, helpers.look]);
  const toggleAdvancedTouch = () => {
    const on = !advancedTouch;
    setAdvancedTouch(on);
    saveAdvancedTouch(on);
    if (worldRef.current) worldRef.current.advancedTouch = on;
    toast(on ? 'Advanced controls: the stick strafes, and dragging the view looks up and down too.' : 'Simple controls: the stick walks and turns, and dragging the view turns.');
  };

  // HUD keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = isTextEntry(document.activeElement);
      if (typing) return;
      if (board) return;
      if (e.code === 'Escape' && frontRow) setFrontRow(false);
      else if (e.code === 'Enter' || e.code === 'KeyT') {
        e.preventDefault();
        openChat();
      } else if (e.code === 'Tab') {
        e.preventDefault();
        togglePanel('people');
      } else if (/^Digit[1-6]$/.test(e.code)) emote(EMOTES[Number(e.code.slice(5)) - 1]!);
      else if (e.code === 'KeyH') setShowHelp((h) => !h);
      else if (e.code === 'KeyM') void toggleMic();
      else if (e.code === 'KeyC') void toggleCam();
      else if (e.code === 'KeyP') void toggleShare();
      else if (e.code === 'KeyF') toggleFrontRow();
      else if (e.code === 'KeyR') toggleHand();
      else if (e.code === 'KeyE') giveCard();
      else if (e.code === 'KeyG' && challenge.finishedAt) leave();
      else if (e.code === 'KeyK') togglePanel('cards');
      else if (e.code === 'KeyJ') togglePanel('wingmate');
      else if (e.code === 'KeyI' && inBooth && boothStates[inBooth]) togglePanel('booth');
      else if (e.code === 'KeyB') openBoard();
      else if (e.code === 'KeyL') toggleLibrary();
      else if (activeScreen && screensRef.current?.deck(activeScreen) && (e.code === 'PageDown' || e.code === 'BracketRight')) {
        // Most presentation clickers send Page Down / Page Up.
        e.preventDefault();
        void goToSlide(activeScreen, screensRef.current.deck(activeScreen)!.index + 1);
      } else if (activeScreen && screensRef.current?.deck(activeScreen) && (e.code === 'PageUp' || e.code === 'BracketLeft')) {
        e.preventDefault();
        void goToSlide(activeScreen, screensRef.current.deck(activeScreen)!.index - 1);
      }
      else if (/^Digit[7890]$/.test(e.code)) gesture(GESTURES[(Number(e.code.slice(5)) + 3) % 10]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Fade the splat overlay.
  useEffect(() => {
    if (!splat) return;
    setTimesSplatted((n) => n + 1);
    const t = setTimeout(() => setSplat(null), 1100);
    return () => clearTimeout(t);
  }, [splat]);

  // Matchmaking: every few seconds, look for people who can help with what you're here for.
  useEffect(() => {
    const myTag = mode === 'live' ? sessionRef.current?.profile.tag : props.profile?.tag;
    const myGoal = mode === 'live' ? sessionRef.current?.profile.goal : props.profile?.goal;
    if (!myTag && !myGoal && interests.length === 0) {
      setMatches([]);
      return;
    }
    const check = () => {
      const session = sessionRef.current;
      const others =
        mode === 'live' && room && session
          ? [...room.remoteParticipants.values()].map((p) => ({ id: p.identity, name: p.name || 'Guest', tag: session.profiles.get(p.identity)?.tag, goal: session.profiles.get(p.identity)?.goal, interests: session.profiles.get(p.identity)?.interests }))
          : (botsRef.current?.roster ?? []);
      const found = findMatches({ tag: myTag, goal: myGoal, interests }, others);
      setMatches(found.slice(0, 5));
      // Nudge at most once every couple of minutes; the People panel lists the rest.
      const fresh = found.find((m) => !matchedRef.current.has(m.id));
      if (fresh && Date.now() - lastNudge.current > 120_000) {
        lastNudge.current = Date.now();
        matchedRef.current.add(fresh.id);
        trackerRef.current?.count('nudgesShown');
        toast(`Worth meeting: ${fresh.name} ${fresh.reason}.`, { label: 'Take me there', run: () => {
          trackerRef.current?.count('nudgesFollowed');
          worldRef.current?.teleportTo(fresh.id);
        } }, 9000);
      }
    };
    const first = setTimeout(check, panel === 'wingmate' ? 0 : 6000);
    const t = setInterval(check, panel === 'wingmate' ? 5000 : 20000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [mode, room, props.profile, toast, interests, panel]);

  // Which booth we're standing in; the booth panel closes when we walk away.
  useEffect(() => {
    const t = setInterval(() => {
      const w = worldRef.current;
      const b = w ? (boothsRef.current?.boothAt(w.pos.x, w.pos.z) ?? null) : null;
      setInBooth((prev) => (prev === b ? prev : b));
      if (!b) setPanel((p) => (p === 'booth' ? null : p));
    }, 400);
    return () => clearInterval(t);
  }, []);
  // Keep the booth panel's slide counter moving.
  useEffect(() => {
    if (panel !== 'booth') return;
    const t = setInterval(rerender, 1000);
    return () => clearInterval(t);
  }, [panel, rerender]);

  // Wingmate beacons: a match's beacon goes out once you meet them (or after ten minutes),
  // and the kiosks remind you that J opens Wingmate.
  const kioskHinted = useRef(0);
  useEffect(() => {
    const started = new Map<string, number>();
    const t = setInterval(() => {
      const w = worldRef.current;
      if (!w) return;
      for (const [id] of wavesRef.current.mutual) {
        if (!started.has(id)) started.set(id, Date.now());
        const p = w.remotePosition(id);
        const met = p && Math.hypot(p.x - w.pos.x, p.z - w.pos.z) < 2.5;
        if (met || !p || Date.now() - started.get(id)! > 600_000) {
          w.getAvatar(id)?.setBeacon(false);
          started.delete(id);
          setWaves((s) => {
            const mutual = new Map(s.mutual);
            mutual.delete(id);
            return { ...s, mutual };
          });
          if (met) toast(`You found ${wavesRef.current.mutual.get(id) ?? 'them'}. Say hello!`);
        }
      }
      if (Date.now() - kioskHinted.current > 90_000 && w.venue.kiosks.some((k) => Math.hypot(k.x - w.pos.x, k.y - w.pos.z) < 2.2)) {
        kioskHinted.current = Date.now();
        toast('💘 Wingmate kiosk: press J to find people worth meeting.', { label: 'Open Wingmate', run: () => togglePanel('wingmate') });
      }
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);

  const secondsLeft = useCountdown(props.planLimitEndsAt ?? null);
  const recentChat = chat.filter((c) => chatOpen || Date.now() - c.at < 12000).slice(-6);
  // The walking tip would only repeat the labelled sticks (phones) or the key and mouse helpers (desktop).
  // The solo demo has its challenge list instead.
  const tip = mode === 'solo' ? undefined : TIPS.find((t) => !tipsDone.includes(t.id) && t.id !== 'move');
  // Phones have little room, so each tip bows out on its own after a while.
  const tipId = tip?.id;
  useEffect(() => {
    if (!touch || !tipId || showHelp) return;
    const t = setTimeout(() => doneTip(tipId), 9000);
    return () => clearTimeout(t);
  }, [touch, tipId, showHelp, doneTip]);

  // Everyone in the venue, for the people panel.
  const world = worldRef.current;
  const session = sessionRef.current;
  const whereOf = (id: string) => {
    const z = world?.zoneOf(id);
    return z ? world?.venue.labelOf(z) : undefined;
  };
  const people: PersonRow[] =
    mode === 'live' && room && session
      ? [
          {
            id: room.localParticipant.identity,
            name: props.name,
            color: props.color,
            you: true,
            tag: session.profile.tag,
            goal: session.profile.goal,
            hand: session.handUp,
            mic: session.micHolder === room.localParticipant.identity,
            muted: !room.localParticipant.isMicrophoneEnabled,
            where: zoneLabel(zone),
            presenter: session.stageLocked && session.canPresent(room.localParticipant.identity),
            role: session.roleOf(room.localParticipant.identity),
          },
          ...[...room.remoteParticipants.values()].map((p) => ({
            id: p.identity,
            name: p.name || 'Guest',
            color: session.colorOf(p.identity),
            tag: session.profiles.get(p.identity)?.tag,
            goal: session.profiles.get(p.identity)?.goal,
            hand: session.hands.has(p.identity),
            mic: session.micHolder === p.identity,
            muted: !p.isMicrophoneEnabled,
            where: whereOf(p.identity),
            presenter: session.stageLocked && session.canPresent(p.identity),
            blocked: session.blocked.has(p.identity),
            role: session.roleOf(p.identity),
          })),
        ]
      : [
          { id: 'me', name: props.name, color: props.color, you: true, tag: props.profile?.tag, goal: props.profile?.goal, hand: soloHand, mic: soloMic === 'me', where: zoneLabel(zone) },
          ...(botsRef.current?.roster ?? []).map((b) => ({ ...b, bot: true, hand: botsRef.current?.handsUp.includes(b.id), mic: soloMic === b.id, where: whereOf(b.id), presenter: soloStage.locked && soloStage.presenters.includes(b.id) })),
        ];
  const handsUp = people.filter((p) => p.hand).length;
  const selfCam = props.profile?.look.cam ?? DEFAULT_CAM;
  const stageLocked = mode === 'live' ? Boolean(session?.stageLocked) : soloStage.locked;
  const hushed = mode === 'live' ? Boolean(session?.hushed) : soloStage.hushed;
  const barred = Boolean(world?.stageRestrictedForMe);
  const micHolderName = people.find((p) => p.mic)?.name;

  const venueNow = worldRef.current?.venue;
  const callRooms = venueNow ? callableRooms(venueNow) : [];
  const callHereId = zone === 'stage' ? venueNow?.stage.hall : zone;
  const callHere = callHereId && venueNow?.leads[callHereId] ? callHereId : null;
  const canCall = mode === 'solo' || isHost || Boolean(sessionRef.current && room && sessionRef.current.mayCall(room.localParticipant.identity));

  const copyLink = async () => {
    if (!props.code) return;
    await navigator.clipboard.writeText(`${window.location.origin}/m/${props.code}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggleView = () => {
    if (worldRef.current) worldRef.current.thirdPerson = !worldRef.current.thirdPerson;
  };
  // The everyday buttons. Desktop shows them in the bottom bar; phones tuck them into ⋯ More
  // so the view stays clear (mic, camera, chat and reactions stay on the side bar).
  const quickActions: { id: string; icon: string; label: string; title: string; on?: boolean; run: () => void }[] = [
    { id: 'front', icon: '🎬', label: 'Front row', title: 'Front-row view of the big screen (F)', on: frontRow, run: toggleFrontRow },
    { id: 'people', icon: '👥', label: `People ${people.length}`, title: 'People (Tab)', on: panel === 'people', run: () => togglePanel('people') },
    { id: 'chat', icon: '💬', label: 'Chat', title: 'Chat (Enter)', on: chatOpen, run: openChat },
    { id: 'wingmate', icon: '💘', label: `Wingmate${waves.incoming.size ? ` ${waves.incoming.size}` : ''}`, title: 'Wingmate: who should I meet? (J)', on: panel === 'wingmate', run: () => togglePanel('wingmate') },
    { id: 'cards', icon: '🪪', label: `Cards ${cards.length || ''}`, title: 'Business cards: E to give yours, K to view', on: panel === 'cards', run: () => togglePanel('cards') },
    ...(touch ? [{ id: 'give', icon: '🤝', label: 'Give card', title: 'Give your card to the person next to you', run: giveCard }] : []),
    { id: 'hand', icon: '✋', label: handUp ? 'Lower hand' : 'Raise hand', title: 'Raise hand (R)', on: handUp, run: toggleHand },
    ...(touch ? [{ id: 'view', icon: '👀', label: thirdPerson ? 'First person' : 'Third person', title: 'Switch first/third person', on: thirdPerson, run: toggleView }] : []),
  ];

  return (
    <div className={`world ${touch ? 'touch' : ''}`} onMouseDown={resumeAudio} onTouchEnd={resumeAudio} data-splatted={timesSplatted}>
      <div ref={containerRef} className="world-stage" />

      {/* Top left: where am I */}
      <div className="hud hud-top-left">
        <div className="hud-title">
          <span className="hud-brand">MINGLE</span>
          <strong>{props.title}</strong>
        </div>
        <div className="row hud-chips">
          <span className={`chip chip-${zone === 'stage' ? 'stage' : zoneKind(zone) ?? 'networking'}`}>{zoneLabel(zone)}</span>
          {inBooth && boothStates[inBooth] && (
            <button className="chip chip-btn chip-booth" onClick={() => togglePanel('booth')} title="See this booth (I)">
              🏪 {boothStates[inBooth]!.name}{!touch && ' · I'}
            </button>
          )}
          {mode === 'solo' && !touch && <span className="chip">Solo demo</span>}
          {secondsLeft !== null && <span className={`chip ${secondsLeft < 300 ? 'chip-warn' : ''}`}>{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} left</span>}
          {props.code && <button className="chip chip-btn" onClick={copyLink}>{copied ? 'Link copied' : 'Copy invite link'}</button>}
          {micHolderName && <span className="chip">🎤 {micHolderName} has the mic</span>}
          {canCall && callHere && !call && (
            <span className="chip chip-call">
              <button className="chip-btn-inner" onClick={() => callMeeting(callHere)} title="Seat everyone in this room after a countdown">📣 {touch ? 'Call here' : 'Call everyone here'}</button>
              <select value={callSecs} onChange={(e) => setCallSecs(Number(e.target.value))} aria-label="Countdown">
                {CALL_SECONDS.map((n) => <option key={n} value={n}>{n}s</option>)}
              </select>
            </span>
          )}
          {hushed && <span className="chip">🤫 Audience hushed</span>}
          {stageLocked && (zoneKind(zone) === 'hall' || zone === 'stage') && <span className="chip">{barred ? '🎗️ Stage: presenters only' : '🎗️ Stage roped off · you’re a presenter'}</span>}
          {isHost && handsUp > 0 && <button className="chip chip-btn" onClick={() => togglePanel('people')}>✋ {handsUp} hand{handsUp > 1 ? 's' : ''} up</button>}
        </div>
      </div>

      {/* Top right: minimap */}
      <div className={`hud hud-top-right ${touch && !mapOpen ? 'map-hidden' : ''}`}>
        <canvas ref={minimapRef} width={160} height={256} className="minimap" aria-label="Map: click to teleport" title="Click the map to teleport" onClick={onMinimapClick} />
        <span className="chip small-chip">{touch ? 'Tap the map to teleport' : 'Click map to teleport'}</span>
        {splats > 0 && <div className="chip small-chip">Confetti landed: {splats}</div>}
      </div>

      {(locked || (touch && !showHelp)) && !frontRow && <div className="crosshair" aria-hidden />}
      {seatHint && !frontRow && <div className="seat-hint" aria-hidden>Right-click to sit</div>}

      {connection === 'reconnecting' && <div className="hud-banner hud-banner-warn">Connection lost, reconnecting… you’ll be put back where you were.</div>}
      {graphics !== 'ok' && (
        <div className="hud-banner hud-banner-warn" role="alert">
          {graphics === 'lost' ? 'Your graphics card took a breather. Bringing the venue back…' : 'The picture hasn’t come back. You can still hear everyone.'}
          {graphics === 'gone' && <> <button className="btn btn-sm" onClick={() => window.location.reload()}>Reload the page</button></>}
        </div>
      )}
      {call && (
        <div className="hud-banner call-banner" role="status">
          <span>
            📣 {call.mine ? `Calling everyone to the ${call.label}` : `${call.by} is calling everyone to the ${call.label}`}
            {' · '}
            {call.mine ? 'you’ll take the chair in' : call.seat !== null ? 'taking you to your seat in' : 'taking you there in'}{' '}
            <strong>{Math.max(0, Math.ceil((call.endsAt - callNow) / 1000))}s</strong>
          </span>
          <button className="btn btn-sm" onClick={() => { setCall(null); joinMeeting(call); }}>Go now</button>
          {!call.mine && <button className="btn btn-sm btn-ghost" onClick={() => setCall(null)}>Not me</button>}
        </div>
      )}
      {announcement && (
        <div className="hud-banner" key={announcement.at}>
          <span className="muted-on-dark">📣 {announcement.by}:</span> {announcement.text}
        </div>
      )}

      <div className="hud-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div className="hud-toast" key={t.id}>
            {t.text}
            {t.action && (
              <button className="btn btn-sm" onClick={() => { t.action!.run(); setToasts((ts) => ts.filter((x) => x.id !== t.id)); }}>
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>

      {tip && !showHelp && !frontRow && !activeScreen && (
        <div className="hud-tip">
          <span>💡 {here(touch ? tip.touch : tip.text)}</span>
          <button className="tip-skip" onClick={() => doneTip(tip.id)}>Got it</button>
        </div>
      )}

      {mode === 'solo' && !showHelp && !frontRow && !board && !panel && (
        <ChallengeList state={challenge} touch={touch} secretDistance={() => goldenRef.current?.distance ?? null} nearSomeone={() => Boolean(worldRef.current?.nearest(3.5))} onSwap={giveCard} onFinish={leave} />
      )}

      {/* Chat */}
      <div className="hud hud-chat">
        {recentChat.map((c) => (
          <div key={c.id} className={`chat-line ${c.system ? 'chat-system' : ''} ${c.caption ? 'chat-caption' : ''}`}>
            {!c.system && <b style={{ color: c.color }}>{c.from}: </b>}
            {c.text}
          </div>
        ))}
        {chatOpen && (
          <form onSubmit={sendChat}>
            <input
              ref={chatInputRef}
              className="chat-input"
              value={chatText}
              maxLength={280}
              placeholder="Say something… (Enter to send, Esc to cancel)"
              onChange={(e) => setChatText(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && closeChat(false)}
              onBlur={() => !chatText && closeChat(false)}
            />
          </form>
        )}
      </div>

      {/* Scroll-wheel zoom: a scope-style vignette and a reminder of how to get out. */}
      {zoom > 1 && !frontRow && (
        <div className="zoom-scope" aria-live="polite">
          <div className="zoom-label">
            {zoom.toFixed(1)}× zoom · scroll to zoom · <kbd>Z</kbd> resets
          </div>
        </div>
      )}

      {/* Front-row view */}
      {frontRow && (
        <div className="front-row" onClick={() => setFrontRow(false)}>
          {worldRef.current?.screenSource() ? <canvas ref={frontRowRef} /> : <div className="front-row-empty">Nothing on the big screen yet.</div>}
          <div className="front-row-hint">Front-row view · you can still hear the room · press F or Esc to close</div>
        </div>
      )}

      {activeScreen && !showHelp && (
        <ScreenControls
          screen={activeScreen}
          label={activeScreen === 'main' ? 'Big screen' : `${worldRef.current?.venue.boards[activeScreen]?.label ?? 'Room'} screen`}
          view={screensRef.current?.view(activeScreen) ?? null}
          canControl={canControl(activeScreen)}
          files={files}
          canUpload={filesInfo.canUpload}
          busy={screenBusy}
          open={libraryOpen}
          setOpen={(o) => {
            if (o) void refreshFiles();
            setLibraryOpen(o);
          }}
          accept={mode === 'solo' ? `${DECK_ACCEPT},.png,.jpg,.jpeg,.webp,.gif` : filesInfo.accept}
          solo={mode === 'solo'}
          debriefHref={mode === 'live' && props.code ? `/e/${props.code}#debrief` : undefined}
          onShow={(f) => void showOnScreen(activeScreen, f)}
          onGo={(i) => void goToSlide(activeScreen, i)}
          onClear={() => takeDown(activeScreen)}
          onUpload={(f) => void uploadFile(activeScreen, f)}
        />
      )}

      {/* Bottom bar: familiar meeting controls */}
      <div className="hud hud-bottom">
        <div className={`selfview ${camOn ? '' : 'cam-off'}`} title="Your face, as others see it">
          {/* Framed like your telly: zoomed onto your face (mirrored, like a mirror). */}
          <div className="selfview-zoom" style={{ transform: `scale(${selfCam.zoom})`, transformOrigin: `${(1 - selfCam.x) * 100}% ${selfCam.y * 100}%` }}>
            <video ref={selfViewRef} muted playsInline autoPlay style={{ display: camOn ? 'block' : 'none' }} />
          </div>
          {!camOn && <div className="selfview-off">📺</div>}
          <span className="selfview-name">{props.name}</span>
        </div>
        <div className="hud-buttons">
          <button className={`hud-btn ${micOn ? '' : 'off'}`} onClick={toggleMic} title="Microphone (M)">{micOn ? '🎙️' : '🔇'}<span>{micOn ? 'Mute' : 'Unmute'}</span></button>
          <button className={`hud-btn ${camOn ? '' : 'off'}`} onClick={toggleCam} title="Camera (C)">{camOn ? '📹' : '🚫'}<span>{camOn ? 'Stop video' : 'Start video'}</span></button>
          <span className="hud-sep" />
          {(!touch || zone === 'stage' || sharing) && <button className={`hud-btn ${sharing ? 'on' : ''}`} onClick={toggleShare} disabled={!sharing && zone !== 'stage'} title={zone === 'stage' ? 'Share your screen on the big screen (P)' : 'Walk onto the stage to share your screen'}>🖥️<span>{sharing ? 'Stop share' : 'Share'}</span></button>}
          {(!touch || activeScreen) && <button className={`hud-btn ${libraryOpen ? 'on' : ''}`} onClick={toggleLibrary} disabled={!activeScreen} title={activeScreen ? 'Slides and files for this screen (L)' : 'Step up to the podium, or into a pod, to show slides'}>📑<span>Slides</span></button>}
          {!touch && quickActions.map((a) => (
            <button key={a.id} className={`hud-btn ${a.on ? 'on' : ''}`} onClick={a.run} title={a.title}>{a.icon}<span>{a.label}</span></button>
          ))}
          {touch && <button className={`hud-btn ${chatOpen ? 'on' : ''}`} onClick={openChat} title="Chat">💬<span>Chat</span></button>}
          <span className="hud-sep" />
          {touch ? (
            <div className="hud-more">
              <button className={`hud-btn ${emotesOpen ? 'on' : ''}`} onClick={() => { setEmotesOpen((o) => !o); setMenuOpen(false); }} title="React">😀<span>React</span></button>
              {emotesOpen && (
                <div className="hud-emotes" role="menu">
                  {EMOTES.map((e) => (
                    <button key={e} className="hud-btn emote" onClick={() => { emote(e); setEmotesOpen(false); }}>{e}</button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            EMOTES.map((e, i) => (
              <button key={e} className="hud-btn emote" onClick={() => emote(e)} title={`React (${i + 1})`}>{e}</button>
            ))
          )}
          <span className="hud-sep" />
          {zoneKind(zone) === 'breakout' && <button className={`hud-btn ${board ? 'on' : ''}`} onClick={openBoard} title="Pod whiteboard (B)">🖊️<span>Whiteboard</span></button>}
          <div className="hud-more">
            <button className={`hud-btn ${menuOpen ? 'on' : ''}`} onClick={() => { setMenuOpen((m) => !m); setEmotesOpen(false); worldRef.current?.unlock(); }} title="Captions, voice levelling, body language">⋯<span>More</span></button>
            {menuOpen && (
              <div className="hud-menu" role="menu">
                {touch && (
                  <>
                    <div className="menu-grid">
                      {quickActions.filter((a) => a.id !== 'chat').map((a) => (
                        <button key={a.id} className={`hud-btn ${a.on ? 'on' : ''}`} onClick={() => { setMenuOpen(false); a.run(); }} title={a.title}>{a.icon}<span>{a.label}</span></button>
                      ))}
                      <button className={`hud-btn ${mapOpen ? 'on' : ''}`} onClick={() => { setMenuOpen(false); setMapOpen((m) => !m); }} title="Map: tap it to teleport">🗺️<span>Map</span></button>
                      {props.isHost && props.onEndForAll && <button className="hud-btn danger" onClick={props.onEndForAll} title="End the event for everyone">⏹️<span>End all</span></button>}
                    </div>
                    <div className="menu-title">Controls</div>
                    <label className="toggle">
                      Advanced controls (strafe, look up and down)
                      <input type="checkbox" checked={advancedTouch} onChange={toggleAdvancedTouch} />
                    </label>
                    <div className="hint">{advancedTouch ? 'Move strafes; the Look stick or a drag on the view looks in any direction.' : 'Move walks and turns; the Look stick turns and looks up and down, and the view levels out when you let go.'}</div>
                    <button className="btn btn-sm" onClick={() => { setShowHelp(true); setMenuOpen(false); }}>How to play</button>
                    {props.code && <button className="btn btn-sm" onClick={copyLink}>{copied ? 'Link copied' : 'Copy invite link'}</button>}
                  </>
                )}
                <div className="menu-title">Accessibility</div>
                <label className="toggle">
                  Live captions of my speech
                  <input type="checkbox" checked={captionsOn} onChange={toggleCaptions} />
                </label>
                <label className="toggle">
                  Level voices (even out quiet and loud)
                  <input type="checkbox" checked={levelOn} onChange={toggleLevel} />
                </label>
                <div className="hint">Voices also pan left and right, so you can tell who is speaking.</div>
                <div className="menu-title">Body language</div>
                <div className="gesture-row">
                  {GESTURES.map((g) => (
                    <button key={g.id} className="btn btn-sm" onClick={() => gesture(g.id)} title={`Key ${g.key}`}>{g.label}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {!touch && <button className={`hud-btn ${thirdPerson ? 'on' : ''}`} onClick={toggleView} title="Switch first/third person (V)">👀<span>View</span></button>}
          {!touch && props.isHost && props.onEndForAll && <button className="hud-btn danger" onClick={props.onEndForAll} title="End the event for everyone">⏹️<span>End all</span></button>}
          <button className="hud-btn leave" onClick={leave} title={props.leaveLabel ?? 'Leave'}>{props.leaveLabel ?? 'Leave'}</button>
        </div>
      </div>

      {touch && !showHelp && !frontRow && !board && !menuOpen && !panel && (
        <>
          <Thumbstick world={getWorld} advanced={advancedTouch} kind="move" />
          <Thumbstick world={getWorld} advanced={advancedTouch} kind="look" />
        </>
      )}

      {/* Desktop: two small reminders of how to get about, each fading once you've used it. */}
      {!touch && !showHelp && !frontRow && !chatOpen && !helpersGone && (
        <div className="control-helpers" aria-hidden>
          <div className={`control-helper ${helpers.keys ? 'used' : ''}`}>
            <span className="keycaps"><span /><kbd>W</kbd><span /><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>
            <span className="helper-or">or</span>
            <span className="keycaps"><span /><kbd>↑</kbd><span /><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd></span>
            <span className="helper-label">to walk</span>
          </div>
          <div className={`control-helper ${helpers.look ? 'used' : ''}`}>
            <svg className="mouse-icon" viewBox="0 0 24 34" width="20" height="28">
              <rect x="1.5" y="1.5" width="21" height="31" rx="10.5" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M12 1.5v11M1.5 12.5h21" stroke="currentColor" strokeWidth="2" />
              <path d="M2.5 12V12a9.5 9.5 0 0 1 9-10v10z" fill="var(--hud-accent)" />
            </svg>
            <span className="helper-label">{locked ? 'Move the mouse to look around' : 'Click to look around'}</span>
          </div>
        </div>
      )}

      {splat && (
        <div className="splat" key={splat.at}>
          <div className="splat-text">🎉 {splat.by} got you with confetti</div>
        </div>
      )}

      {!touch && !locked && helpers.look && !chatOpen && !showHelp && !frontRow && <div className="hud-resume">Click the view to look around · <kbd>H</kbd> help</div>}
      {showHelp && !chatOpen && (
        <div className="hud-pause" onClick={(e) => e.target === e.currentTarget && setShowHelp(false)}>
          <div className="pause-card">
            <h2>Welcome to {props.title}</h2>
            <p className="muted">{mode === 'solo' ? 'Everyone here is a friendly bot, and nobody can see or hear you. Work the room: six small challenges, three minutes on the clock.' : here('Walk up to people to talk. Keynotes are through the big doors.')}</p>
            <button className="btn btn-primary btn-lg" onClick={() => { resumeAudio(); setShowHelp(false); if (!touch) void worldRef.current?.lock(); }}>
              {touch ? 'Tap to start' : 'Click to play'}
            </button>
            <div className="starter-keys">
              {(touch
                ? [['🕹️', 'Left stick walks'], ['👀', 'Right stick looks'], ['🗣️', 'Walk up to people to talk'], ['🎉', 'Tap for confetti']]
                : [['W A S D', 'walk'], ['Mouse', 'look around'], ['E', 'swap cards'], ['Click', 'confetti']]
              ).map(([k, what]) => (
                <span key={k}>{touch ? <i aria-hidden>{k}</i> : <kbd>{k}</kbd>} {what}</span>
              ))}
            </div>
            <details className="all-keys">
              <summary>All controls</summary>
            {touch ? (
              <div className="keys touch-keys">
                <span>🕹️ Move stick, bottom left: push up to walk, sideways to {advancedTouch ? 'strafe' : 'turn'}</span>
                <span>🕹️ Look stick, bottom right: turn and look up and down (or drag the view)</span>
                <span>👉 Tap the view: confetti (lobby only)</span>
                <span>Buttons on the right: mic, camera, chat and reactions; everything else is under ⋯ More</span>
                <span>⋯ More → Advanced controls to strafe with the Move stick</span>
              </div>
            ) : (
            <div className="keys">
              <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk</span>
              <span><kbd>Mouse</kbd> look</span>
              <span><kbd>Shift</kbd> run · <kbd>Space</kbd> jump</span>
              <span><kbd>F</kbd> front-row view</span>
              <span><kbd>E</kbd> give your card</span>
              <span><kbd>R</kbd> raise hand</span>
              <span><kbd>M</kbd> mute · <kbd>C</kbd> camera</span>
              <span><kbd>L</kbd> slides (podium or pod) · <kbd>P</kbd> share</span>
              <span><kbd>Enter</kbd> chat · <kbd>1</kbd>–<kbd>6</kbd> react</span>
              <span><kbd>Tab</kbd> people · <kbd>K</kbd> cards · <kbd>J</kbd> Wingmate · <kbd>I</kbd> booth</span>
              <span>Click the map to teleport</span>
              <span><kbd>Click</kbd> confetti (lobby only)</span>
              <span><kbd>V</kbd> third person</span>
              <span><kbd>Scroll</kbd> zoom in · <kbd>Z</kbd> reset</span>
              <span><kbd>Page Up</kbd>/<kbd>Down</kbd> change slide (presenting)</span>
              <span><kbd>7</kbd>–<kbd>0</kbd> nod, wave, lean in, shrug</span>
              <span><kbd>B</kbd> whiteboard (in a pod)</span>
              <span><kbd>Right-click</kbd> a chair to sit · move to stand</span>
              <span><kbd>Esc</kbd> free the mouse</span>
            </div>
            )}
            </details>
          </div>
        </div>
      )}

      {panel === 'people' && (
        <PeoplePanel
          people={people}
          isHost={isHost}
          code={mode === 'live' ? props.code : undefined}
          onGoTo={goTo}
          onPassMic={isHost ? passMic : undefined}
          callRooms={canCall ? callRooms : undefined}
          callSeconds={callSecs}
          onCallSeconds={setCallSecs}
          onCall={callMeeting}
          onAnnounce={announce}
          matches={matches}
          groups={groups}
          tableCount={worldRef.current?.venue.groupTables.length ?? 0}
          onMakeGroups={makeGroups}
          onEndGroups={endGroups}
          onVisitTable={goToTable}
          branding={branding}
          onBranding={applyBranding}
          brandingLocked={Boolean(props.entitlements && !props.entitlements.features.includes('branding'))}
          stageLocked={stageLocked}
          onStageLocked={setStageLocked}
          onPresenter={setPresenter}
          hushed={hushed}
          onHush={(on) => void setHush(on)}
          onBlock={blockPerson}
          onReport={reportPerson}
          onClose={() => setPanel(null)}
        />
      )}
      {board && boardsRef.current && (
        <BoardEditor
          board={board}
          label={worldRef.current?.venue.boards[board]?.label ?? board}
          rev={boardRev}
          paintInto={(c) => boardsRef.current?.paintInto(board, c)}
          onStroke={drawStroke}
          onClear={() => wipeBoard(board)}
          onSave={() => void saveBoard(board)}
          saveLabel={mode === 'solo' ? 'Download' : 'Save to debrief pack'}
          onClose={() => setBoard(null)}
        />
      )}
      {panel === 'booth' && inBooth && boothStates[inBooth] && (
        <BoothPanel
          booth={boothStates[inBooth]!}
          plinths={boothPlinths(inBooth)}
          pages={boothsRef.current?.pages(inBooth) ?? 0}
          slide={boothsRef.current?.slide(inBooth) ?? 0}
          busy={boothBusy}
          canDropCard={!droppedRef.current.has(inBooth)}
          onUploadModel={(f) => void uploadBoothModel(inBooth, f)}
          onUploadDeck={(f) => void uploadBoothDeck(inBooth, f)}
          onRemoveDeck={() => void removeBoothDeck(inBooth)}
          onUpdate={(patch) => void updateBooth(inBooth, patch)}
          onInspect={setInspecting}
          onDropCard={() => dropCardInBowl(inBooth)}
          onClose={() => setPanel(null)}
        />
      )}
      {inspecting && (
        <ModelViewer
          url={localAssetsRef.current.get(inspecting.hash) ?? `/api/booth-assets/${inspecting.hash}`}
          name={inspecting.name}
          caption={inspecting.caption}
          onClose={() => setInspecting(null)}
        />
      )}
      {panel === 'wingmate' && (
        <WingmatePanel
          tags={interestTags}
          picked={interests}
          onPick={setInterests}
          matches={matches}
          waves={waves}
          hasProfile={Boolean((sessionRef.current?.profile ?? props.profile)?.tag || (sessionRef.current?.profile ?? props.profile)?.goal)}
          onWave={waveAt}
          onGoTo={goTo}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'cards' && <CardsPanel cards={cards} eventTitle={props.title} onClose={() => setPanel(null)} />}
    </div>
  );
}

function useCountdown(endsAt: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, Math.floor((new Date(endsAt).getTime() - now) / 1000));
}
