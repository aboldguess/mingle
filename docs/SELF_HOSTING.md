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

1. Get the code. A fresh Mac needs Apple's command line tools for `git`:

   ```bash
   xcode-select --install          # once; or download the repo as a zip instead
   git clone https://github.com/aboldguess/mingle.git ~/mingle
   cd ~/mingle
   ```

2. Run the setup script. It installs Homebrew, Node.js, git, cloudflared and Docker Desktop
   (anything already installed is left alone), then runs `./mingle doctor`:

   ```bash
   ./scripts/setup-mac.sh
   ```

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
  excluded from Docker builds. Stripe keys can go in the same file (`STRIPE_SECRET_KEY=…`).
- **Data** lives in the `pgdata` Docker volume and survives `mingle down` and upgrades.
- **Upgrading:** `git pull && ./mingle up` rebuilds the image.
- **PowerPoint uploads** need LibreOffice, which is in the image. On a Pi you can save a lot of disk
  and build time by building with `docker build --build-arg WITH_OFFICE=0 -t mingle-app .` and then
  `./mingle up --no-build` (PDF slides still work).
