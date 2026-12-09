# Setting up Mingle on a Mac, step by step

This guide takes a Mac (a Mac mini M1/M2/M4 is ideal, Intel Macs work too) from nothing to Mingle
running in your browser. No previous Terminal experience needed: copy each command, paste it into
Terminal, and press Return.

**Time:** about 20 to 30 minutes, most of it waiting for downloads.
**You need:** an administrator account on the Mac (you'll be asked for your password), an internet
connection, and around 15 GB of free disk space for Docker and Mingle's images.

---

## Step 1. Open Terminal

Press **Cmd + Space**, type `Terminal`, and press Return. A window opens with a prompt that ends in
`%`, something like:

```
phil@Phils-Mac-Mini ~ %
```

The word before the `%` is the folder you are in (`~` means your home folder). Every command below is
typed after that `%`.

## Step 2. Get the Mingle code

Pick **one** of these.

**A. With git (recommended, makes updating easy).** The first command installs Apple's command line
tools, which include `git`. A window pops up: click **Install** and wait for it to finish. If it says
the tools are already installed, that's fine, carry on.

```bash
xcode-select --install
git clone https://github.com/aboldguess/mingle.git ~/mingle
```

**B. As a zip.** On GitHub click **Code > Download ZIP**, double-click the zip in Downloads, and
move the folder to your home folder, renamed to `mingle`. (The setup script fixes the permission
and quarantine flags a zip download can carry.)

Either way you now have a folder at `~/mingle`. Go into it:

```bash
cd ~/mingle
```

Your prompt should now end in `mingle %`. **Stay in this folder for every command that follows.**

## Step 3. Run the setup script

```bash
./scripts/setup-mac.sh
```

Type it exactly, including the `./` at the start. The `./` means "the file here in this folder";
without it macOS says `zsh: command not found` (see [Common errors](#common-errors)).

What it does, in order (anything already installed is skipped, so it's safe to run again):

1. **Homebrew**, the Mac package manager. If it isn't installed yet it asks for your **Mac password**
   (nothing appears while you type it, that's normal) and asks you to **press Return** to continue.
2. **Node.js, git and cloudflared**, installed with Homebrew. Lots of text scrolls past; that's fine.
3. **Docker Desktop**, which runs Mingle's database, video server and app. Docker opens a window the
   first time: **accept the terms**, skip the sign-in (you don't need a Docker account), and leave it
   running. The script waits up to five minutes for Docker to start.
4. **A check** (`./mingle doctor`), which prints a list like this:

   ```
   ✔ Node.js 22.11.0
   ✔ Docker CLI installed
   ✔ Docker is running
   ✔ Docker Compose v2
   ✔ cloudflared 2024.x.x
   › Port 3000 is free
   ```

Green ticks mean ready. A yellow warning tells you what to fix after the arrow.

Already use OrbStack or Colima instead of Docker Desktop? Run `./scripts/setup-mac.sh --no-docker`.

## Step 4. Start Mingle

```bash
./mingle up
```

The first start builds Mingle, which takes a few minutes. When it's ready it prints the address.
Open **http://localhost:3000** in Safari or Chrome. If port 3000 was already in use, Mingle picks the
next free one (3001, 3002, …) and prints that instead.

Useful options:

| Command | What it does |
| --- | --- |
| `./mingle up` | Start, reachable from the internet once your router forwards the port (default) |
| `./mingle up --lan` | Only other devices on your home network |
| `./mingle up --localhost` | Only this Mac |
| `./mingle up --port 4000` | Start on a port of your choice |
| `./mingle up --quick-tunnel` | Instant temporary `https://…trycloudflare.com` link to share, no account |
| `./mingle up --no-office` | Skip PowerPoint support (saves a 1 GB download), PDF slides still work (`--office` undoes it) |
| Ctrl+C, or `./mingle down` | Stop Mingle (your data is kept) |
| `./mingle restart` | Stop and start again, e.g. after changing settings |
| `./mingle doctor` | Check everything again |
| `./mingle help` | Every command |

Allow the camera and microphone when the browser asks. Browsers only allow cameras on `localhost` or
`https://`, so to meet people on other computers use a Cloudflare tunnel (next step).

## Step 5 (optional). Put it on your own domain with Cloudflare Zero Trust

You need a free Cloudflare account with a domain on it. Then:

```bash
./mingle tunnel setup
```

It opens your browser to sign in to Cloudflare (pick your domain and click **Authorize**), then asks
for the address (for example `mingle.example.com`) and where video should run (`cloud` is the easy
choice). Full details, including Cloudflare Access so only invited people can get in:
[CLOUDFLARE.md](CLOUDFLARE.md).

## Step 6 (optional). Make the Mac mini an always-on server

```bash
./scripts/setup-mac.sh --server-power --service
```

- `--server-power` stops the Mac sleeping and restarts it after a power cut (asks for your password).
- `--service` starts Mingle (and its tunnel) whenever you log in, and restarts it if it stops. Logs
  are in `~/Library/Logs/Mingle/mingle.log`.

For a Mac mini with no screen, also turn on **System Settings > Users & Groups > Automatically log
in as…** (FileVault must be off), because Docker Desktop only runs while someone is logged in. To undo
auto-start: `./mingle service uninstall`.

## Step 7 (recommended). Send real email

Until you do this, Mingle can't email anyone: sign-up confirmations, password resets and sign-in
links go to the server log instead, and the app says *"This server isn't sending email yet"*. To grab
one of those links meanwhile:

```bash
./mingle email links
```

To switch on real email (about 10 minutes with a Gmail account), follow
[EMAIL_SETUP.md](EMAIL_SETUP.md). The short version:

```bash
./mingle email setup                 # choose 1 for Gmail and paste a Google App Password
./mingle email test you@gmail.com    # sends you a test email
```

## Updating later

Open Terminal and run these two lines. The second one backs up your data, fetches the latest
Mingle, builds it while the current version keeps running, then switches over:

```bash
cd ~/mingle
./mingle update
```

If something looks wrong afterwards, `./mingle rollback` goes back to the version you had. More in
[SELF_HOSTING.md](SELF_HOSTING.md#updating-mingle).

---

## Common errors

**`zsh: command not found: setup-mac.sh`** (or `mingle`)
You left off the `./`. macOS only runs commands from a few system folders, not the folder you're in.
From `~/mingle` type `./scripts/setup-mac.sh`; if you're inside the `scripts` folder type
`./setup-mac.sh` (or `cd ..` first). Same for Mingle itself: `./mingle up`, not `mingle up`.

**`zsh: no such file or directory: ./scripts/setup-mac.sh`**
You're in the wrong folder. Run `cd ~/mingle` and try again. `pwd` shows where you are and `ls` lists
what's there; you should see `mingle`, `scripts` and `docs`.

**`zsh: permission denied: ./scripts/setup-mac.sh`**
The file lost its "executable" flag (common with zip downloads). Either run it through bash, which
always works, or fix the flag once:

```bash
bash scripts/setup-mac.sh
# or
chmod +x mingle scripts/*.sh && ./scripts/setup-mac.sh
```

**"cannot be opened because it is from an unidentified developer"** or **`Operation not permitted`**
macOS quarantined the downloaded files. Clear the flag, then run the script again:

```bash
xattr -dr com.apple.quarantine ~/mingle
```

**`xcrun: error: invalid active developer path`** when using git
Apple's command line tools aren't installed: run `xcode-select --install` and click Install.

**`brew: command not found`** after the script installed Homebrew
Close Terminal and open a new window (the new window picks up Homebrew), then run the script again.

**`zsh: no such file or directory: ./mingle`**
You're inside the `scripts` folder (the prompt ends in `scripts %`). Go up one level, then try again:
`cd ..` (with a space between `cd` and `..`), then `./mingle up`. The `./mingle` commands only work
from the main `mingle` folder, where `pwd` ends in `/mingle`.

**PowerPoint upload says "PowerPoint support is switched off" or "the converter isn't answering"**
PowerPoint decks are turned into PDFs by a separate container called `office`, which `./mingle up`
downloads as a ready-made image the first time (about 1 GB, so the first start takes a little longer).
Nothing is built or downloaded from Alpine's package servers for it any more. To get it back:

1. If you ever ran `./mingle up --no-office` (or built with `WITH_OFFICE=0`), switch it back on once.
   It's remembered after that:

   ```bash
   git pull
   ./mingle up --office
   ```

2. Otherwise just run `./mingle update` (or `git pull` and `./mingle up`).

3. Check it with `./mingle doctor`: it says `PowerPoint uploads: working` when the converter is up.
   If it says the office image couldn't be downloaded, wait a few minutes and run `./mingle up` again.

PDF slides work either way, so in a pinch export the deck from PowerPoint with **File > Export > PDF**.

**`./mingle up` stops with `DNS: transient error (try again later)` and pages of `no such package`**
Docker couldn't look up a download server while building Mingle, so every package looked missing.
Nothing is wrong with Mingle. `./mingle up` already tries three times. To find the real cause, check
whether Docker can look up addresses at all:

```bash
docker run --rm alpine nslookup cdn.alpinelinux.org
```

If that prints addresses, the server was having a bad moment: try again later. If it errors, try
these one at a time, running the check again after each:

1. Quit Docker Desktop (whale icon in the menu bar > **Quit**), open it again and wait for it to say
   it's running.
2. Turn off any VPN, **iCloud Private Relay**, or ad-blocking / custom DNS app or profile.
3. Docker Desktop > **Settings > Docker Engine**: add `"dns": ["1.1.1.1", "8.8.8.8"],` inside the
   `{ }`, then click **Apply & restart**.
4. Your router's DNS or IPv6 may be the problem: restart the router, or set the Mac's DNS to
   `1.1.1.1` in **System Settings > Network >** your connection **> Details > DNS**.

**`Docker is not running`**
Open **Docker Desktop** from Applications, wait for the whale icon in the menu bar to stop animating,
then run `./mingle doctor`.

**`Node 18 is too old`**
Run `brew upgrade node`, then the script again.

**The page won't load, or the camera is blocked on another computer**
Use `http://localhost:3000` on the Mac itself. For other computers, cameras need `https://`: run
`./mingle up --quick-tunnel` for a quick test, or set up a tunnel (Step 5).

Still stuck? Run `./mingle doctor` and send the output along with what you typed.
