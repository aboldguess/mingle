# Hosting Mingle on your own machine

Mingle runs happily on a Mac mini, a Raspberry Pi 4/5 or a Windows PC. The `mingle` host tool
builds and starts everything with Docker, picks free ports, and can put Mingle on your own domain
through Cloudflare Zero Trust (see [CLOUDFLARE.md](CLOUDFLARE.md)).

| | macOS / Linux | Windows (PowerShell) |
| --- | --- | --- |
| Start | `./mingle up` | `.\mingle up` |
| Help | `./mingle help` | `.\mingle help` |

`node scripts/mingle.mjs <command>` and `npm run mingle -- <command>` do the same thing anywhere.
Plain `docker compose up --build` still works too; the host tool just adds the conveniences below.

## Mac mini (Apple Silicon M1/M2/M4, or Intel)

New to Terminal? Follow **[MAC_SETUP.md](MAC_SETUP.md)**: every step from opening Terminal to Mingle
in your browser, plus fixes for common errors. The short version:

1. Get the code. A fresh Mac needs Apple's command line tools for `git`:

   ```bash
   xcode-select --install          # once; or download the repo as a zip instead
   git clone https://github.com/aboldguess/mingle.git ~/mingle
   cd ~/mingle
   ```

2. Run the setup script. It installs Homebrew, Node.js, git, cloudflared and Docker Desktop
   (anything already installed is left alone), then runs `./mingle doctor`:

   ```bash
   ./scripts/setup-mac.sh          # from the mingle folder; the ./ is required
   ```

   `zsh: command not found` means the `./` was missed (or you're in the wrong folder: `cd ~/mingle`).
   `permission denied` means the file lost its executable flag: run `bash scripts/setup-mac.sh`.

   The first time Docker Desktop opens, accept its terms. Already using OrbStack or Colima? Add
   `--no-docker`; anything that gives you a working `docker` command is fine.

3. Start Mingle: `./mingle up`, then open http://localhost:3000.

### Running the Mac mini as an always-on server

```bash
./scripts/setup-mac.sh --server-power --tunnel --service
```

- `--server-power` stops the Mac sleeping, wakes it for network access and restarts it after a power
  cut (`pmset`, asks for your password).
- `--tunnel` runs `mingle tunnel setup` so Mingle gets an `https://` address on your domain.
- `--service` installs a launchd agent (`~/Library/LaunchAgents/com.mingle.server.plist`) that starts
  Mingle, and its tunnel, whenever you log in and restarts it if it stops. It also adds Docker
  Desktop as a login item. Logs: `~/Library/Logs/Mingle/mingle.log`.

Docker Desktop runs inside your login session, so for a headless Mac mini turn on
**System Settings > Users & Groups > Automatically log in as…** (FileVault must be off for this).
Remove auto-start with `./mingle service uninstall`.

## Raspberry Pi 4/5, Debian, Ubuntu

Use 64-bit Raspberry Pi OS (the LiveKit video server has no 32-bit build). A Pi 5 with 8 GB is
comfortable; the first image build takes a while on a Pi 4.

```bash
git clone https://github.com/aboldguess/mingle.git ~/mingle && cd ~/mingle
./scripts/setup-linux.sh                 # Docker, Node.js 22, cloudflared
./scripts/setup-linux.sh --tunnel --service   # optional: Cloudflare + start at boot (systemd)
```

The service is `/etc/systemd/system/mingle.service`: `journalctl -u mingle -f` shows its log.

## Windows 10/11

Phil's usual setup. In PowerShell:

```powershell
cd C:\code\mingle
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1   # Docker Desktop, Node, Git, cloudflared via winget
.\mingle up
```

`-Tunnel` and `-Service` do the same as on the Mac. Auto-start on Windows is a script in your
Startup folder, so it runs when you sign in; tick **Start Docker Desktop when you sign in** in
Docker Desktop's settings too. Logs: `%LOCALAPPDATA%\Mingle\mingle.log`.

## Before you invite real people

A checklist for the Mac mini (each command is explained below):

1. `./mingle email setup` (it offers to restart Mingle), then `./mingle email test you@example.com`.
   Step by step: [EMAIL_SETUP.md](EMAIL_SETUP.md).
2. `./mingle alerts setup` so your phone hears about errors, failed backups and safety reports.
3. `./mingle backup`, then `./mingle backup schedule` (nightly at 03:30), and
   `./mingle backup copy-to "/Volumes/Backup/Mingle"` (or a folder in iCloud Drive) for a copy off
   the Mac.
4. Free external checks: a [healthchecks.io](https://healthchecks.io) check for backups
   (`./mingle backup ping https://hc-ping.com/<uuid>`, expecting one a day), and an UptimeRobot or
   healthchecks.io HTTP check on `https://<your-domain>/readyz` so you hear if the Mac itself goes
   down. A machine can't report its own power cut.
5. Read `/terms`, `/privacy`, `/cookies` and `/conduct` on your site. They fill in your name and
   contact email, but get them reviewed before inviting the public.
6. Run a load test from another computer (below) before the first big event.
7. `./mingle health` any time to see all of the above at a glance.

### Email

Mingle sends a handful of emails: confirming a new account's address, password resets, sign-in
links, team invitations and safety reports. It sends them through an SMTP server: your Gmail (with an
App Password), or a sending service such as Resend or Brevo for mail from your own domain.

**Step-by-step guide, including the Cloudflare DNS records that keep mail out of spam:
[EMAIL_SETUP.md](EMAIL_SETUP.md).**

```bash
./mingle email setup        # pick Gmail, iCloud, Fastmail, Microsoft 365, Resend, Brevo or any SMTP server
./mingle email test you@example.com
./mingle email status       # is it set up, and is the running app using it?
```

`./mingle email setup` offers to restart Mingle so the app picks the settings up (or run
`./mingle restart`). The password is kept in `.mingle/settings.env`, readable only by your user.

Until email is set up, every email (with its link) is written to the app log instead, so you can
still test sign-up and password reset: `./mingle email links` lists them. `./mingle doctor` and
`./mingle health` warn while email is off.

### Alerts

```bash
./mingle alerts setup       # ntfy phone app (recommended) or a Slack/Discord webhook
./mingle alerts test
```

You get one short message per problem (repeats are held back for 10 minutes): server errors,
browser crashes reported by visitors, failed backups and safety reports. ntfy is a free app for
iPhone and Android; the setup makes a private topic name for you.

### Backups

| Command | What it does |
| --- | --- |
| `mingle backup` | Dump the database to `.mingle/backups/` now. The newest 14 are kept (`--keep 30`, or `MINGLE_BACKUP_KEEP` in settings). |
| `mingle backup list` | Show them. |
| `mingle backup schedule [--time 03:30]` | Back up every night. macOS: a launchd agent (runs when the Mac wakes if it was asleep). Linux: a systemd timer. Windows: Task Scheduler. |
| `mingle backup unschedule` | Stop the nightly backup. |
| `mingle backup copy-to <folder>` | Also copy each backup to an external disk or cloud folder, pruned the same way. `off` to stop. |
| `mingle backup ping <url>` | Check in with healthchecks.io (or similar) after each backup, and report failures. |
| `mingle restore <file> [--yes]` | Replace the database with a backup. Takes a safety backup first; people in a live event are dropped. |

Backups hold personal data (names, emails, password hashes), so keep copies somewhere private.
They are standard `pg_dump` files: `pg_restore` works on them without Mingle.

### Load testing

`e2e/load.cjs` fills an event with headless bots that walk around, chat and wave, and measures
what one more attendee experiences. Run it from a **different computer** to the Mac mini, because
each bot is a full browser:

```bash
npm install                 # once, in a clone of the repository
# Create an event with guests allowed and the door queue off, then:
EVENT_URL=https://mingle.example.com/m/abc-defg-hij BOTS=10 node e2e/load.cjs
BOTS=25 CAMERA=0 MINUTES=5 EVENT_URL=… node e2e/load.cjs     # lighter bots, longer run
```

It prints join times, how many stayed connected, the observer's frame rate and any page errors,
and exits non-zero if bots failed. A laptop runs about 10 to 25 bots; use two or three computers
at once for more. Watch `./mingle logs` and Activity Monitor on the Mac mini while it runs.

### Safety settings

| Setting (in `.mingle/settings.env`) | What it does |
| --- | --- |
| `OPERATOR_NAME` | Who runs this Mingle, shown on the legal pages and emails (set by `mingle email setup`). |
| `CONTACT_EMAIL` | Where privacy requests and safety reports go. |
| `BLOCKED_WORDS` | Extra words for the filter, comma separated. |

Hosts see reports in the People panel during an event and can ban from there. Banned people are
refused if they rejoin that event; signed-in people by account, guests by a cookie in their browser.

## `mingle up` options

| Option | What it does |
| --- | --- |
| `--port 4000` | Preferred port (default 3000, or `MINGLE_PORT` in settings). If it is taken, the next free port is used and printed. Postgres and LiveKit's ports move the same way. |
| *(no option)* / `--internet` | Listen on every network interface, ready for router port forwarding or a tunnel. This is the default. |
| `--lan` | Listen on your local network address only (choose one with `--lan-ip 192.168.1.20`). |
| `--localhost` | Only this machine can connect. Good with a Cloudflare tunnel and LiveKit Cloud, since nothing is exposed directly. |
| `-d`, `--detach` | Run in the background; `mingle down` stops it, `mingle logs` follows it. |
| `--quick-tunnel` | Instant `https://<random>.trycloudflare.com` address, no Cloudflare account needed. |
| `--no-tunnel` | Do not start the configured Cloudflare tunnel this time. |
| `--public-url https://…` | The address people use, if you run your own reverse proxy instead of Cloudflare. |
| `--no-build` | Start without rebuilding the image. |
| `--no-office` | Skip PowerPoint support: the `office` container (LibreOffice in a ready-made Gotenberg image, about 1 GB) isn't downloaded or started. PDF slides still work. Remembered in `.mingle/settings.env`; `--office` turns it back on. |

Other commands: `mingle down`, `mingle status`, `mingle logs`, `mingle doctor`,
`mingle service install|uninstall|status`, `mingle livekit cloud|local`, and the Cloudflare commands
in [CLOUDFLARE.md](CLOUDFLARE.md).

### Things worth knowing

- **Cameras need HTTPS.** Browsers only allow cameras and microphones on `http://localhost` or an
  `https://` address. So on other computers, even on your LAN, use a tunnel
  (`mingle up --quick-tunnel` to try it, `mingle tunnel setup` for good) rather than
  `http://192.168.x.x:3000`.
- **Secrets.** On first start the tool generates a random LiveKit secret instead of the development
  one in the repository, and keeps it in `.mingle/settings.env`. That folder is git-ignored and
  excluded from Docker builds. Stripe keys go in the same file: `./mingle billing setup` asks for
  your secret key (test mode first), creates the webhook in Stripe for your public address, and saves
  both. Prices need no Stripe setup; see [PRICING.md](PRICING.md).
- **Data** lives in the `pgdata` Docker volume and survives `mingle down` and upgrades.
- **Upgrading:** `git pull && ./mingle up` rebuilds the image.
- **PowerPoint uploads** are converted by the `office` container (LibreOffice inside the ready-made
  `gotenberg/gotenberg:8` image; it has no published ports, only the app talks to it). It's on by
  default and pulled like Postgres and LiveKit, so building Mingle downloads nothing for it.
  `mingle doctor` and `mingle health` say whether PowerPoint uploads work. On a small Pi you can save
  about 1 GB of disk with `./mingle up --no-office` (PDF slides still work). Running the image without
  compose? Set `OFFICE_URL` to a Gotenberg server, or build with `--build-arg WITH_OFFICE=1` to bake
  LibreOffice in.
- **Build fails with `DNS: transient error` or `no such package`?** Docker couldn't reach a download
  server. `mingle up` retries three times and then explains what to check. Details in
  [MAC_SETUP.md](MAC_SETUP.md#common-errors).
