# Putting Mingle online with Cloudflare Zero Trust

A Cloudflare Tunnel gives Mingle a real `https://` address on your own domain without opening any
web ports on your router or exposing your home IP. The `cloudflared` program on your Mac mini, Pi or
PC dials out to Cloudflare, and Cloudflare forwards visitors down that connection. Cloudflare Access
can then sit in front, so only people you allow can even load the page.

```
 browser ──https──▶ Cloudflare ◀──outbound tunnel── cloudflared ──▶ Mingle app (port 3000)
                    (Access sign-in)                             └─▶ LiveKit signalling (7880)
 browser ════ WebRTC media (UDP/TCP) ════▶ LiveKit Cloud, or your router ▶ LiveKit (7881/7882)
```

The tunnel carries web pages, the API and WebSockets. It cannot carry WebRTC video and audio:
see [Video and the tunnel](#video-and-the-tunnel) before you pick where video runs.

## Try it in one command (no account)

```bash
./mingle up --quick-tunnel          # Windows: .\mingle up --quick-tunnel
```

cloudflared is installed if needed, and Mingle comes up at a random
`https://<words>.trycloudflare.com` address you can send to anyone. The address changes every time,
so invite links break after a restart, and there is no Access protection. Good for a quick test with
a friend; use a named tunnel for anything real.

## Set up a permanent address (guided)

You need a free Cloudflare account with a domain on it (any domain whose nameservers point at
Cloudflare). Then:

```bash
./mingle tunnel setup
```

It walks through five steps and can be run again at any time to change things:

1. **Sign in.** Your browser opens; choose the domain and click Authorize. This saves
   `~/.cloudflared/cert.pem`, which lets cloudflared manage tunnels on that account.
2. **Address.** For example `mingle.example.com`.
3. **Video.** `cloud` (LiveKit Cloud, recommended) or `local` (the LiveKit container on this
   machine, which also needs a second hostname such as `mingle-rtc.example.com` and two router port
   forwards). See below.
4. **Tunnel.** Creates a tunnel called `mingle` (or reuses it) and its credentials file
   `~/.cloudflared/<id>.json`.
5. **DNS.** Points the hostname(s) at the tunnel. If a record already exists it asks before
   replacing it.

Then start Mingle as usual. `mingle up` starts cloudflared next to the app, rewrites the tunnel's
config so it always points at the port actually in use (even if 3000 was busy and it moved to 3001),
and restarts cloudflared if it ever drops:

```bash
./mingle up                 # https://mingle.example.com
./mingle service install    # start app + tunnel automatically (launchd / systemd / Windows Startup)
./mingle tunnel status      # what is configured, and the tunnel's live connections
```

Flags let you script it: `mingle tunnel setup --hostname mingle.example.com --video cloud --access`.
`mingle tunnel remove` stops using the tunnel (`--delete` also deletes it from Cloudflare).

Tips:

- With a tunnel and LiveKit Cloud, nothing needs to listen publicly, so `mingle up --localhost`
  (or `mingle service install --localhost`) is the tightest setup.
- Keep hostnames one level under your domain (`mingle-rtc.example.com`, not
  `rtc.mingle.example.com`): Cloudflare's free certificate only covers one level.
- Mingle's own sign-in and invite links keep working as before; the tunnel just makes them https.

## Lock it down with Cloudflare Access

Access makes visitors prove who they are (a one-time code sent to their email) before Cloudflare
lets them through to Mingle at all. Good for internal events, betas and demos.

```bash
./mingle access setup --allow "phil@example.com, @mycompany.com"
./mingle access setup --allow anyone      # anyone, as long as they verify an email address
./mingle access remove
```

It needs a Cloudflare API token, which is asked for and never saved (or set
`CLOUDFLARE_API_TOKEN`). Create one at **dash.cloudflare.com > My Profile > API Tokens > Create
Custom Token** with these account permissions:

- **Access: Apps and Policies** – Edit
- **Access: Organizations, Identity Providers, and Groups** – Edit

The first time, open [one.dash.cloudflare.com](https://one.dash.cloudflare.com) once to switch on
Zero Trust: pick a team name and the Free plan (up to 50 users). Then `mingle access setup`:

- turns on the **One-time PIN** login method if it is off,
- creates a reusable **allow** policy with your emails, `@domains` or "anyone",
- creates an Access application for `mingle.example.com` using it (24-hour sessions),
- creates a **bypass** application for `mingle.example.com/api/webhooks`, so LiveKit Cloud and Stripe
  webhooks still reach Mingle.

Running it again updates the same policy and applications. Notes:

- Guests you invite with a Mingle link must also be on the Access list (or use `--allow anyone`).
- The video hostname (`mingle-rtc…`) is deliberately left outside Access: browsers connect to it with
  a short-lived token that LiveKit checks itself, and an Access login page there would break video.
- You can fine-tune the policy later in the Zero Trust dashboard (Access > Applications), for
  example to add Google or Microsoft sign-in.

## Video and the tunnel

Mingle's video, audio and screen sharing go through LiveKit using WebRTC. WebRTC sends media over
UDP (falling back to TCP), straight to the LiveKit server's IP address. A Cloudflare Tunnel only
carries HTTP and WebSocket traffic, so it can carry LiveKit's **signalling** (`wss://`) but not the
**media**. You have three ways to deal with that:

| Option | Router changes | Notes |
| --- | --- | --- |
| **LiveKit Cloud** (recommended) | None | `mingle livekit cloud` (or answer `cloud` in tunnel setup) with your project's URL, key and secret. Works behind CGNAT and strict networks, has a free tier, scales to big events. Add a webhook to `https://<your address>/api/webhooks/livekit`. |
| **Local LiveKit + port forwarding** | Forward **UDP 7882** and **TCP 7881** to this machine | Free and private. The tunnel carries signalling on the second hostname; the media ports must be reachable directly. LiveKit finds your public IP with STUN. Not possible if your ISP uses CGNAT (your router's WAN address is 100.64–100.127.x.x or differs from your public IP). |
| **Your own server in the cloud** | n/a | Run LiveKit on a small VPS with a public IP, and point `mingle livekit cloud` at it (`wss://…`). See [DEPLOYMENT.md](DEPLOYMENT.md). |

`mingle up` prints the exact ports to forward if they moved because something else was using them.

### TURN and TCP fallback

- **TCP fallback is built in.** When a visitor's network blocks UDP, their browser uses LiveKit's TCP
  port (7881) instead. Forward both ports.
- **TURN over TLS (port 443)** gets through the strictest corporate firewalls by disguising media as
  HTTPS. LiveKit Cloud includes it. For a self-hosted LiveKit you can enable LiveKit's built-in TURN
  server (`turn:` in the LiveKit config, see LiveKit's deployment docs). It needs its own hostname
  with a certificate and a DNS-only (grey cloud) record pointing at your public IP, plus the TURN port
  forwarded, because Cloudflare's proxy will not pass it through.
- **Cloudflare's TURN service** (part of Cloudflare Realtime) helps visitors behind restrictive
  firewalls reach a LiveKit server that is already publicly reachable. It does not make a LiveKit
  server behind a closed router reachable, so it is not a substitute for the port forwards or LiveKit
  Cloud.

### Hairpin NAT

With local LiveKit, people *on your own network* reach the media ports through your public IP. Most
routers handle this ("NAT loopback"); if yours does not, video works for outside visitors but not
for you at home. Either test from a phone on mobile data, or set `MINGLE_NODE_IP=<this machine's LAN
IP>` in `.mingle/settings.env` while testing at home (outside visitors will then not get video).

## Where things are stored

| File | What |
| --- | --- |
| `~/.cloudflared/cert.pem` | Your Cloudflare sign-in for managing tunnels (created by `tunnel setup`). |
| `~/.cloudflared/<tunnel-id>.json` | The tunnel's credentials. Keep it private. |
| `.mingle/settings.env` | Hostnames, tunnel id, LiveKit choice and secrets. Git-ignored, never baked into images. |
| `.mingle/cloudflared.yml` | Tunnel config, regenerated on every `mingle up`. |
| `.mingle/logs/cloudflared.log` | cloudflared's log. |

## Troubleshooting

- **`mingle tunnel status`** shows the tunnel's live connections. No connections: check
  `.mingle/logs/cloudflared.log`. Outbound port 7844 (UDP or TCP) must be allowed by your network.
- **Error 1033 / "Argo Tunnel error"**: the tunnel is not running. Start Mingle with `mingle up`.
- **502 Bad Gateway**: the tunnel is up but Mingle is not answering yet (it is still building or
  starting). `mingle logs`.
- **"Cross-site request blocked"**: you opened Mingle at a different address than the one it was
  started for. Use the address `mingle up` printed.
- **Video connects but stays black**, with local LiveKit: the media ports are not reachable. Check
  the router forwards for TCP 7881 and UDP 7882, CGNAT, and the hairpin note above, or switch to
  `mingle livekit cloud`.
- **Access keeps asking guests to sign in**: that is Access working. Add them to the list, or use
  `--allow anyone`.
