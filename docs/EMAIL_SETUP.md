# Setting up email, step by step

Mingle sends a handful of emails:

- **Confirm your email** after someone signs up.
- **Reset your password** when someone forgets it.
- **Sign-in links** ("Email me a sign-in link instead") and **Save your Passport** links.
- Team invitations, calendar invites and safety reports (to you).

Until email is set up, Mingle doesn't send any of these. It writes each one, with its link, to the
server's log instead, and the app says *"This server isn't sending email yet, so the link went to the
server's log"*. That's fine while you test on your own, but real guests need real email.

This guide gets you from that message to working email. It takes about 10 minutes with Gmail.

> **Every command below is typed in Terminal, inside the Mingle folder.** On the Mac that's:
>
> ```bash
> cd ~/mingle
> ```
>
> Copy each command, paste it into Terminal and press Return. On Windows use PowerShell, `cd C:\code\mingle`
> (or wherever you put it), and type `.\mingle` instead of `./mingle`.

---

## Right now: get a link without email

If you're stuck on that message this minute (say you asked for a password reset), run:

```bash
./mingle email links
```

It prints the emails Mingle would have sent since it last started, newest last, each with its link:

```
  07/12/2026, 22:31:05  to you@gmail.com: Reset your Mingle password
  https://mingle.aboldguess.com/reset-password?token=…
```

Copy the link into your browser. Links work for one hour. If it says there are none, ask for the link
again in the app, then rerun the command. (The raw log is `./mingle logs`; press Ctrl+C to stop it.)

---

## Pick how to send

| | **Gmail** (start here) | **Resend** (for your own domain) |
|---|---|---|
| Time to set up | 10 minutes | 20 to 30 minutes, plus waiting for DNS |
| Emails come from | your Gmail address, e.g. `you@gmail.com` | your domain, e.g. `no-reply@mail.aboldguess.com` |
| Free limit | about 500 a day | 3,000 a month, 100 a day |
| Lands in inboxes | well, for small numbers | best, once the DNS records are in |
| You need | a Google account with 2-Step Verification | your domain in Cloudflare (you have this) |

**Recommendation:** set up Gmail now (Part A), so everything works today. When you're ready to invite
the public, switch to Resend (Part B) so emails come from your own domain and are less likely to be
marked as spam. Switching later is just running `./mingle email setup` again.

Brevo (300 a day free), Mailgun, Postmark and Amazon SES also work: see [Other providers](#other-providers).

---

## Part A: Gmail (about 10 minutes)

Gmail won't let apps use your normal password. You make a separate 16-letter **App Password** just
for Mingle. You can delete it any time without affecting your Gmail.

### A1. Turn on 2-Step Verification (skip if it's already on)

1. Open <https://myaccount.google.com/security> and sign in.
2. Under **How you sign in to Google**, click **2-Step Verification** and follow the steps.

App Passwords only exist once 2-Step Verification is on.

### A2. Make an App Password

1. Open <https://myaccount.google.com/apppasswords>.
2. Under **App name**, type `Mingle` and click **Create**.
3. Google shows a 16-letter password in a yellow box, like `abcd efgh ijkl mnop`.
   **Copy it now.** Google never shows it again (you can always make a new one).

Spaces don't matter: Mingle removes them.

If that page says *"The setting you are looking for is not available for your account"*:
2-Step Verification isn't on yet (go back to A1), or you're using a work/school account whose admin
has switched App Passwords off (use a personal Gmail, or Part B).

### A3. Give it to Mingle

In Terminal:

```bash
cd ~/mingle
./mingle email setup
```

Answer the questions like this (press Return after each one):

| Question | What to type |
|---|---|
| Which do you use? (type the number) | `1` (Gmail) |
| SMTP username | your full Gmail address, e.g. `you@gmail.com` |
| SMTP password | paste the App Password from A2. **Nothing appears as you paste**: that's normal, it's hidden. Press Return. |
| Send from address | press Return to accept your Gmail address |
| Who runs this Mingle | your name or company, e.g. `A Bold Guess Ltd`. Shown in emails and on the legal pages. |
| Contact email for privacy and safety reports | press Return to accept, or type another address you read |
| Mingle is running. Restart it now…? | press Return (yes) |

The "From" address must be your Gmail address. Gmail replaces any other address with yours, unless
you've added it under Gmail **Settings > Accounts > Send mail as**.

### A4. Test it

```bash
./mingle email test you@gmail.com
```

(Use any address you can check.) You should see `✔ Sent a test email`, and within a minute or two an
email called **Mingle test email** arrives. Check the spam folder too. If it fails, the message says
why: see [Troubleshooting](#troubleshooting).

### A5. Check the app is using it

```bash
./mingle email status
```

You want: `✔ Email: sending through smtp.gmail.com`. Then try the real thing: open your Mingle site,
click **Sign in > Forgot your password?**, enter your email, and the reset email should arrive. The
"isn't sending email yet" message is gone.

Done. `./mingle doctor` and `./mingle health` also show the email line from now on.

---

## Part B: Resend, sending from your own domain

Resend is a sending service with a free plan (3,000 emails a month, 100 a day). Emails come from your
domain, and with the DNS records below, mail providers can check they're really from you, so they're
far less likely to land in spam.

These steps use `mail.aboldguess.com` as the sending domain. Resend recommends a subdomain like this
so Mingle's emails never affect your main address's reputation. Swap in your own domain if it's
different.

### B1. Make a Resend account

1. Go to <https://resend.com> and sign up (free plan).

### B2. Add your domain

1. In Resend, open **Domains** and click **Add Domain**.
2. Type `mail.aboldguess.com`, pick the region nearest your guests (e.g. Ireland, `eu-west-1`, for the
   UK), and click **Add**.
3. Resend shows a list of DNS records to add (usually 3: an `MX` and a `TXT` for sending, and a `TXT`
   called `resend._domainkey…` for DKIM). Keep this page open.

If Resend offers to add the records to Cloudflare for you (a Cloudflare sign-in button), use it and
skip to B4. Otherwise add them by hand:

### B3. Add the DNS records in Cloudflare

1. Open <https://dash.cloudflare.com>, click **aboldguess.com**, then **DNS > Records**.
2. For **each** record Resend lists, click **Add record** and fill in:
   - **Type**: same as Resend (`MX` or `TXT`).
   - **Name**: copy Resend's *Name* column exactly, e.g. `send.mail` or `resend._domainkey.mail`.
     Cloudflare adds `.aboldguess.com` on the end by itself; don't type it twice.
   - **Content** (for TXT) or **Mail server** (for MX): copy Resend's *Value* exactly. Use the copy
     button; one wrong character breaks it.
   - **Priority** (MX only): what Resend says, usually `10`.
   - **Proxy status**: if you're adding a `CNAME`, click the orange cloud so it turns **grey (DNS
     only)**. A proxied (orange) record stops verification.
   - **TTL**: leave on Auto. Click **Save**.
3. Add one more record so inbox providers know what to do with fakes (**DMARC**). First look in the
   list for a `TXT` named `_dmarc`. **If there already is one, leave it alone.** If not, add:
   - Type `TXT`, Name `_dmarc`, Content `v=DMARC1; p=none;`

Notes:
- **Don't touch existing records** for `aboldguess.com` itself, such as your tunnel's `mingle` record
  or any `MX` records for your normal email. Resend's records are all on the `mail` subdomain, so
  they don't clash.
- A name can only have **one** SPF record (a TXT starting `v=spf1`). Resend's goes on `send.mail`,
  which won't have one already.

### B4. Wait for Resend to verify

Back in Resend, click **Verify DNS Records**. It usually turns green within 15 minutes; it can take
longer. You can't send until the domain shows **Verified**.

### B5. Make an API key (this is the SMTP password)

1. In Resend, open **API Keys**, click **Create API Key**.
2. Name it `Mingle`, permission **Sending access**, domain `mail.aboldguess.com`. Click **Add**.
3. Copy the key (it starts `re_`). Resend only shows it once.

### B6. Give it to Mingle

```bash
cd ~/mingle
./mingle email setup
```

| Question | What to type |
|---|---|
| Which do you use? (type the number) | `5` (Resend) |
| SMTP password | paste the `re_…` key (hidden as you paste), then Return |
| Send from address | `no-reply@mail.aboldguess.com` (any name before the `@` works, but the part after must be the domain you verified) |
| Who runs this Mingle | your name or company |
| Contact email for privacy and safety reports | an address you actually read, e.g. your Gmail |
| Mingle is running. Restart it now…? | press Return (yes) |

The username is filled in for you (`resend`).

Then test and check exactly as in [A4](#a4-test-it) and [A5](#a5-check-the-app-is-using-it). `./mingle
email status` should say `sending through smtp.resend.com`. Resend's **Emails** page also lists every
email it sent, and whether it was delivered.

---

## Other providers

`./mingle email setup` also has presets for **iCloud Mail**, **Fastmail**, **Outlook / Microsoft 365**
and **Brevo**: pick the number and follow the hint it prints. For anything else (Mailgun, Postmark,
Amazon SES, your own server) choose **Another SMTP server** and type in the host, port, username and
password your provider gives you. Port `465` or `587` both work; Mingle picks the right encryption.

Any provider that sends from your domain will ask for DNS records like Resend's: add them in
Cloudflare the same way (B3).

---

## Restarting

Mingle reads its email settings when it starts. `./mingle email setup` offers to restart for you. To
restart yourself at any time (also after changing payment or other settings):

```bash
./mingle restart
```

That works whether Mingle runs in the background or starts automatically at login (`./mingle service
install`). If you started Mingle in a Terminal window with `./mingle up` and it's still showing its
log, you can instead press **Ctrl+C** in that window and run `./mingle up` again.

---

## Troubleshooting

Run `./mingle email status` first: it tells you which of these you're in.

**"Email: not set up"**
You haven't run `./mingle email setup` on this machine, or it didn't finish. Run it again.

**"Email: set up …, but the running app started before that"**
Run `./mingle restart`.

**`./mingle email test` says "The username or password was refused" (535, Invalid login)**
- Gmail: you used your normal Google password. Make an App Password (A2) and run setup again.
- Gmail: you deleted the App Password, or changed your Google password (which deletes App Passwords).
  Make a new one.
- Resend: the key was deleted or copied incompletely. Make a new key (B5).

**"Could not reach the mail server" (timeout, ECONNREFUSED)**
Something between the Mac and the internet is blocking outgoing mail ports. Some home routers and
broadband providers block port 25 but not 465 or 587, which Mingle uses. Try the other port: run
setup again and choose **Another SMTP server** with the same host and port `587` (or `465`). A VPN on
the Mac can also block it.

**"The provider refused the From address" (550, 553, domain not verified)**
- Resend: the domain isn't verified yet (B4), or the From address isn't on it (it must end
  `@mail.aboldguess.com` if that's what you verified).
- Gmail: the From address isn't your Gmail address.

**The test says it was sent, but nothing arrives**
- Look in the spam (or Promotions) folder, and search the mailbox for "Mingle".
- Gmail sending to the same Gmail address sometimes files it under **Sent** only. Send the test to a
  different address.
- Resend: open **Emails** in Resend to see whether it was delivered, bounced or marked as spam.
- Emails keep landing in spam: use your own domain with Resend and all the DNS records in B3,
  including DMARC.

**"Start Mingle first" or "Mingle is not running"**
Start it: `./mingle up -d`, wait for it to say it's ready, then try again.

**`command not found: ./mingle` or `no such file or directory`**
You're not in the Mingle folder. Run `cd ~/mingle` and try again (see [MAC_SETUP.md](MAC_SETUP.md)).

**Gmail stops sending after a busy day**
Gmail caps how much one account sends (around 500 a day) and pauses it for 24 hours if you go over.
Move to Resend or another sending service for big events.

---

## Where the settings live

`./mingle email setup` saves four lines in `.mingle/settings.env` (only readable by your user, never
committed to git):

| Setting | What it is |
|---|---|
| `SMTP_URL` | The mail server, username and password in one line, e.g. `smtps://you%40gmail.com:…@smtp.gmail.com:465` |
| `MAIL_FROM` | The From line on every email, e.g. `Mingle <you@gmail.com>` |
| `OPERATOR_NAME` | Who runs this Mingle, shown in emails and on the legal pages |
| `CONTACT_EMAIL` | Where privacy requests and safety reports go |

To change any of them, run `./mingle email setup` again. To switch email off again, delete the
`SMTP_URL` line from that file and run `./mingle restart`: links go back to the log.

If you deploy without the `mingle` tool (Docker Compose, a cloud host), set the same variables in the
app's environment; see [DEPLOYMENT.md](DEPLOYMENT.md).
