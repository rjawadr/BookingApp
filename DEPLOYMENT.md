# InstaBook — Deployment Guide

This guide is written in everyday words for the people who run the office, not only for programmers. The commands are copy‑paste steps for whoever sets up the website.

In plain words, InstaBook needs three things:

1. **A website address** (for example `https://orders.yourcompany.com`).
2. **An always‑on computer** (a small VPS server or a hosting service) that runs the app.
3. **A safe place for the database file** that keeps orders, accounts, items, and the activity history.

The app is one website: the same address serves both the screens and the data. You do **not** need a separate database server for the setup in Part A. The database is a single file, and this guide shows how to back it up.

> **Do not use a static website host on its own** (Vercel, Netlify, GitHub Pages, etc.). Those can show a web page, but they cannot run the app's login/API or keep the database file. Use Part A or Part B.

---

## Before you start

You will need:

- A domain or subdomain you control, for example `orders.yourcompany.com`.
- A small Ubuntu server. A 2 GB RAM / 2 CPU / 20 GB disk server is more than enough for a small team.
- About 30–45 minutes for the first setup.
- A long, private admin password (12+ characters is good).
- Permission to change the domain's DNS records.

### What the office person should know

- The app opens from a web address. Phones can add it to their Home Screen, so it opens like an app.
- Orders created without internet are kept safely on the phone and sent automatically when the internet returns.
- **Nothing is sent until the phone shows “All sent” or the order shows “Sent to the office”.** The app uses plain words like “Waiting to send”, “No internet”, and “Try again”.
- The office can see every order, change its status, download reports, and see who changed what in **Activity**.

---

# Part A — Put InstaBook on your own server (recommended)

This gives you full control of the database file and backups. These steps assume Ubuntu 22.04 or 24.04 and a fresh server.

## Step 1 — Point your website address at the server

In your domain provider's DNS settings, add an **A record**:

- Name: `orders` (or the subdomain you chose)
- Value: your server's public IP address

Wait a few minutes. You can check it from your own computer:

```bash
ping orders.yourcompany.com
```

It should reply from your server's IP address.

## Step 2 — Sign in to the server and install the basics

Use SSH from your computer:

```bash
ssh root@YOUR_SERVER_IP
```

Then install the tools the app needs:

```bash
apt update && apt upgrade -y
apt install -y curl git build-essential python3 sqlite3 ufw
```

Install **Node.js 22**:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node --version
```

You should see a version starting with `v22`.

Install **Caddy** (this gives the padlock and the secure HTTPS address):

```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update
apt install -y caddy
```

Set the server's time zone so order dates and numbers match your office:

```bash
timedatectl set-timezone Asia/Karachi
timedatectl
```

## Step 3 — Make a separate app account and folder

Running the app as a separate user is safer than running it as `root`:

```bash
useradd --system --home /opt/instabook --shell /usr/sbin/nologin instabook
mkdir -p /opt/instabook /var/lib/instabook
chown -R instabook:instabook /opt/instabook /var/lib/instabook
```

## Step 4 — Upload the app

Choose **one** of these two ways.

### Way 1 — Upload a compressed copy (simplest if you do not use Git)

On your own computer, in the folder that contains `BookingApp`, run:

```powershell
tar -czf instabook.tar.gz --exclude=node_modules --exclude=dist --exclude=.env BookingApp
scp instabook.tar.gz root@YOUR_SERVER_IP:/tmp/
```

Back on the server:

```bash
tar -xzf /tmp/instabook.tar.gz -C /opt/instabook --strip-components=1
chown -R instabook:instabook /opt/instabook
```

### Way 2 — Use a private GitHub repository

Push the project to a **private** repository, then on the server:

```bash
git clone https://github.com/YOUR-ACCOUNT/instabook.git /opt/instabook
chown -R instabook:instabook /opt/instabook
```

Do not upload `.env` to GitHub. It contains private passwords.

## Step 5 — Install the app's building blocks

```bash
cd /opt/instabook
sudo -u instabook npm ci --include=dev
sudo -u instabook npx prisma generate --schema server/prisma/schema.prisma
```

> **Important:** use `--include=dev`. This app runs its server code directly with `tsx`, which is a development tool. If you install only production packages, the app will not start.

## Step 6 — Create the private settings file

Generate two long random secrets:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Generate the keys for phone alerts:

```bash
cd /opt/instabook
sudo -u instabook npx web-push generate-vapid-keys
```

It prints a **public key** and a **private key**. Keep both.

Now create the settings file:

```bash
nano /opt/instabook/.env
```

Put this in the file, replacing every value in `<...>`:

```dotenv
DATABASE_URL="file:/var/lib/instabook/prod.db"
JWT_ACCESS_SECRET="<first long random secret>"
JWT_REFRESH_SECRET="<second long random secret>"
PORT=3001
APP_ORIGIN="https://orders.yourcompany.com"
NODE_ENV="production"
VAPID_SUBJECT="mailto:admin@yourcompany.com"
VAPID_PUBLIC="<public key from web-push>"
VAPID_PRIVATE="<private key from web-push>"
VITE_VAPID_PUBLIC_KEY="<same public key from web-push>"
```

Rules for this file:

- `APP_ORIGIN` must be **exactly** the public website address, with `https://` and **no slash at the end**.
- `DATABASE_URL` must point to the folder that survives server restarts. Here it is `/var/lib/instabook/prod.db`.
- `VITE_VAPID_PUBLIC_KEY` is read while building the screens. If you change it later, run the build again.
- Keep this file private.

Lock the file:

```bash
chown instabook:instabook /opt/instabook/.env
chmod 600 /opt/instabook/.env
```

## Step 7 — Build the app

```bash
cd /opt/instabook
sudo -u instabook npm run build
```

This creates the `dist` folder. When `NODE_ENV=production`, the app server also serves that folder, so the screens and the data live at the same address.

## Step 8 — Create the database

```bash
cd /opt/instabook
sudo -u instabook npx prisma db push --schema server/prisma/schema.prisma
sudo -u instabook npm run db:seed
```

The seed creates:

- Admin account: `admin` / `admin123`
- Booker accounts: `ali.raza` / `booker123` and `bilal.khan` / `booker123`
- Dispatcher account: `usman.dispatch` / `dispatch123`
- 12 sample items
- One sample order (assigned to the dispatcher) so the delivery, report and order screens are not empty

### Change the demo passwords before anyone else can sign in

The demo passwords are public knowledge. Change them now:

```bash
read -s -p "New admin password: " NEWPASS; echo
sudo -u instabook env NEW_PASSWORD="$NEWPASS" npm run user:password -- admin
unset NEWPASS
```

Repeat for each booker and the dispatcher:

```bash
read -s -p "New password for ali.raza: " NEWPASS; echo
sudo -u instabook env NEW_PASSWORD="$NEWPASS" npm run user:password -- ali.raza
unset NEWPASS

read -s -p "New password for bilal.khan: " NEWPASS; echo
sudo -u instabook env NEW_PASSWORD="$NEWPASS" npm run user:password -- bilal.khan
unset NEWPASS

read -s -p "New password for usman.dispatch: " NEWPASS; echo
sudo -u instabook env NEW_PASSWORD="$NEWPASS" npm run user:password -- usman.dispatch
unset NEWPASS
```

If you do not need the demo accounts, disable them in **Admin → People** after your first sign‑in. Never leave `admin123` on a live site.

### Who can do what

- **Booker** books orders and sees only their own. They can edit an order until the office confirms it.
- **Dispatcher** sees only orders assigned to them. They can mark a delivery dispatched, delivered, or failed (with a reason). They cannot confirm or cancel. They see the delivery amount (cash to collect, or the order total when there is no cash to collect) but not per‑item prices.
- **Admin** confirms orders, assigns a dispatcher, cancels, edits delivery details, manages people and roles, and sees all reports and activity.

The quick‑fill demo buttons on the sign‑in screen are hidden in the production build. They remain available only while developing on your own computer.

## Step 9 — Keep the app running all the time

Create a service file:

```bash
nano /etc/systemd/system/instabook.service
```

Paste:

```ini
[Unit]
Description=InstaBook booking app
After=network.target

[Service]
Type=simple
User=instabook
Group=instabook
WorkingDirectory=/opt/instabook
EnvironmentFile=/opt/instabook/.env
ExecStart=/opt/instabook/node_modules/.bin/tsx server/index.ts
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/var/lib/instabook

[Install]
WantedBy=multi-user.target
```

Start it:

```bash
systemctl daemon-reload
systemctl enable --now instabook
systemctl status instabook --no-pager
```

Check that it answers:

```bash
curl http://127.0.0.1:3001/api/health
```

You should see something like `{"ok":true,"time":"..."}`.
If you do not, read the log:

```bash
journalctl -u instabook -n 80 --no-pager
```

## Step 10 — Add the padlock (HTTPS) with Caddy

Open the Caddy settings:

```bash
nano /etc/caddy/Caddyfile
```

Paste this, replacing the example address with yours:

```caddyfile
orders.yourcompany.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3001
}
```

Apply it:

```bash
systemctl reload caddy
systemctl status caddy --no-pager
```

Caddy gets and renews the security certificate automatically. Test the public address in a browser:

```text
https://orders.yourcompany.com/api/health
```

You should see the same `{"ok":true,...}` message.

If the server firewall is on, allow only the web ports and SSH:

```bash
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable
ufw status
```

Do **not** open port `3001` to the internet. Only the app on the server needs it.

## Step 11 — First sign‑in and phone setup

1. Open `https://orders.yourcompany.com` in a browser.
2. Sign in with the admin username and the new password you set.
3. Check **Settings**: price change limit, order number prefix, and daily cutoff.
4. Check **Items & Prices**: the sample items can be edited or replaced.
5. On a booker phone, open the same address and sign in.
6. Add it to the Home Screen:
   - **iPhone/iPad:** open in Safari, tap **Share**, choose **Add to Home Screen**, then open InstaBook from the new icon.
   - **Android/Chrome:** open the menu and choose **Install app** (or **Add to Home screen**).
7. In **Phone & Alerts**, tap **Enable Alerts** and then **Send Test Alert**.
8. Test the important promise: put the phone in airplane mode, create a small order, and check that it says **Saved on this phone**. Turn the internet back on and confirm the order shows **Sent to the office**.

> iPhone alerts work only after the app is added to the Home Screen and opened from that icon. This is an Apple rule, not an InstaBook setting.

## Step 12 — Back up the database

The whole database is one file: `/var/lib/instabook/prod.db`. Do not copy it while the app is writing. Use SQLite's safe backup command:

```bash
mkdir -p /var/backups/instabook
sqlite3 /var/lib/instabook/prod.db ".backup '/var/backups/instabook/prod-$(date +%F-%H%M).db'"
```

Make a daily automatic backup:

```bash
nano /etc/cron.daily/instabook-backup
```

Paste:

```bash
#!/bin/sh
set -e
mkdir -p /var/backups/instabook
sqlite3 /var/lib/instabook/prod.db ".backup '/var/backups/instabook/prod-$(date +%F-%H%M).db'"
find /var/backups/instabook -name 'prod-*.db' -mtime +30 -delete
```

Make it runnable:

```bash
chmod +x /etc/cron.daily/instabook-backup
```

**A backup on the same server is not enough.** Copy the backup folder to another place regularly (another computer, cloud storage, or a backup service). If the server's disk fails, the backup must still exist somewhere else.

To restore a backup:

```bash
systemctl stop instabook
cp /var/backups/instabook/prod-YYYY-MM-DD-HHMM.db /var/lib/instabook/prod.db
chown instabook:instabook /var/lib/instabook/prod.db
systemctl start instabook
curl http://127.0.0.1:3001/api/health
```

## Step 13 — Update the app later

Always take a backup first. Then:

```bash
cd /opt/instabook
# If you use GitHub:
sudo -u instabook git pull

# If you upload files, replace the code files first, then continue here.
sudo -u instabook npm ci --include=dev
sudo -u instabook npx prisma generate --schema server/prisma/schema.prisma
sudo -u instabook npx prisma db push --schema server/prisma/schema.prisma
sudo -u instabook npm run build
systemctl restart instabook
curl http://127.0.0.1:3001/api/health
```

Notes:

- The database push step is safe for normal additions. If a future update intentionally removes or renames database fields, take a backup and ask for a migration plan first.
- Phones receive the new version when they reopen the app. The app shows a small "update ready" message; users can reload when they are not in the middle of an order.
- If you change `VAPID_PUBLIC` / `VAPID_PRIVATE`, existing alert subscriptions stop working. Users must enable alerts again. Generate new keys only when necessary.
- If you change `VITE_VAPID_PUBLIC_KEY`, run `npm run build` again.

## Step 14 — Troubleshooting in plain words

### The website does not open

```bash
systemctl status caddy --no-pager
systemctl status instabook --no-pager
journalctl -u caddy -n 50 --no-pager
journalctl -u instabook -n 50 --no-pager
```

- Check that the DNS record points to the server.
- Check that ports 80 and 443 are allowed.
- Check that `APP_ORIGIN` exactly matches the address in the browser.

### The app opens but sign‑in fails

- Open the site with the exact address in `APP_ORIGIN` (`https://...`).
- Clear old cookies for the site and try again.
- Confirm the account password with the password command from Step 8.
- Look at `journalctl -u instabook -n 80 --no-pager`.

### Orders stay on the phone

- Check the phone has internet.
- Sign out and sign in again if the app says the sign‑in has ended.
- Open **My Orders** and read the message on the unsent order. Fix the item or price it mentions.
- Check `https://orders.yourcompany.com/api/health` from the phone.

### Alerts do not arrive

- The site must use HTTPS.
- On iPhone/iPad, the app must be added to the Home Screen and opened from there.
- Allow notifications for the site in the phone's settings.
- Make sure `VAPID_PUBLIC`, `VAPID_PRIVATE`, and `VAPID_SUBJECT` are set.
- Use **Send Test Alert** in **Phone & Alerts**.
- Changing the VAPID keys requires every phone to enable alerts again.

### “Cannot find module tsx” or the service restarts repeatedly

The app was installed without development tools. Run:

```bash
cd /opt/instabook
sudo -u instabook npm ci --include=dev
systemctl restart instabook
```

### The database is locked

Use only **one** running copy of the app with this SQLite database. Stop the app before copying the database file:

```bash
systemctl stop instabook
# do the copy or restore
systemctl start instabook
```

### The build fails

```bash
node --version        # should be v22
cd /opt/instabook
sudo -u instabook npm ci --include=dev
sudo -u instabook npx prisma generate --schema server/prisma/schema.prisma
sudo -u instabook npm run build
```

---

# Part B — Use Railway or Render instead (less server work)

This is a good choice if you do not want to manage a server. The important rule is: **the app needs a permanent disk, and it must run as one instance.** A free temporary disk loses the database when the app restarts or redeploys.

## What to prepare

1. Put the project in a **private GitHub repository**.
2. Create a new **Web Service** in Railway or Render from that repository.
3. Add a **persistent volume/disk** and mount it at `/data`.
4. Set the service's health check path to `/api/health`.

## Build and start commands

Use these exactly:

**Build command**

```bash
npm ci --include=dev && npx prisma generate --schema server/prisma/schema.prisma && npm run build
```

**Start command**

```bash
npx tsx server/index.ts
```

## Environment settings

Add the same values as Part A, with these changes:

```dotenv
DATABASE_URL="file:/data/prod.db"
APP_ORIGIN="https://your-public-service-address"
NODE_ENV="production"
```

Do not set `PORT` unless the hosting service tells you to. The service provides the port automatically. Keep `APP_ORIGIN` exactly equal to the public address, including `https://` and no trailing slash.

Add the same `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and VAPID values. If you set `VITE_VAPID_PUBLIC_KEY` in the build settings, it must be available **during the build**, not only at runtime.

## First-time database setup

Use the hosting service's **one-off command / shell** feature once:

```bash
npx prisma db push --schema server/prisma/schema.prisma
npm run db:seed
```

Then change the demo passwords immediately:

```bash
read -s -p "New admin password: " NEWPASS; echo
NEW_PASSWORD="$NEWPASS" npm run user:password -- admin
```

On a platform whose shell does not support `read`, use the password argument form instead:

```bash
npm run user:password -- admin "a long private password"
```

## Important limits

- Use **one** app instance. SQLite is not made for several app copies writing at once.
- A free web service that sleeps or a free disk that disappears is not suitable for real orders.
- Configure platform disk snapshots or your own backup job. A persistent disk is not the same as a backup.
- If the team grows beyond a small office, move to PostgreSQL. The app's database schema is portable; switch the Prisma provider, create a Postgres database, and run `prisma db push` and the seed/setup steps again. Ask a developer before switching a live database.

---

# Go-live checklist

Print this and tick each line:

- [ ] `https://orders.yourcompany.com` opens with a padlock.
- [ ] `/api/health` returns `{"ok":true}`.
- [ ] Admin signs in with a new, private password.
- [ ] `admin123`, `booker123`, `dispatch123` are no longer usable.
- [ ] Demo booker and dispatcher accounts are changed or disabled.
- [ ] A dispatcher phone can see only its assigned orders, with the delivery amount shown (no per‑item prices).
- [ ] Settings are correct (price limit, order prefix, cutoff).
- [ ] Item names, pack sizes, and prices are correct.
- [ ] A test order can be created, confirmed, dispatched, and delivered.
- [ ] The order history shows who changed the status and when under **Activity**.
- [ ] CSV downloads open correctly in Excel (amounts and dates look right).
- [ ] A phone installed the app from the Home Screen.
- [ ] Offline order test succeeded: saved on phone, then sent when internet returned.
- [ ] Test alert arrived on the phone.
- [ ] Daily backup job runs and a copy exists outside the server.
- [ ] The database file is on the permanent disk, not inside the app's temporary folder.
- [ ] Only one copy of the app is running.
- [ ] `.env` is readable only by the app account (`600` permission).
- [ ] The office knows the simple rule: **“All sent” means the office has the order.**

---

## Where the important things live

| What | Where |
| --- | --- |
| App code | `/opt/instabook` |
| Private settings | `/opt/instabook/.env` |
| Database file | `/var/lib/instabook/prod.db` |
| Database backups | `/var/backups/instabook/` |
| App service | `instabook` (systemd) |
| Website/padlock service | `caddy` |
| App logs | `journalctl -u instabook -f` |
| Web server logs | `journalctl -u caddy -f` |
| Change a password | `npm run user:password -- <username> "<new password>"` |

If someone else is helping you, give them this guide and the domain name. Do not send private keys or passwords through ordinary chat or email.
