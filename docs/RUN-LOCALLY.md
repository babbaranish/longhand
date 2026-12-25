# Run Longhand on your computer

This guide takes you from nothing to writing your first chapter. You do not need to know the project.

There are two ways to run Longhand:

- **Way 1, Docker.** Works on Windows, Mac and Linux. Choose this one if you are not sure.
- **Way 2, without Docker.** Mac only. It makes encrypted backups by itself every day, but needs more setup.

Type or paste each command into a terminal and press Enter. On Windows, use **PowerShell**. On a Mac, use **Terminal**. Every command works the same in all of them unless the guide says otherwise.

- [What you need](#what-you-need)
- [Get the code](#get-the-code)
- [Choose your address first](#choose-your-address-first)
- [Way 1: Docker](#way-1-docker)
- [Way 2: without Docker, on a Mac](#way-2-without-docker-on-a-mac)
- [Create your account](#create-your-account)
- [Use it on your phone](#use-it-on-your-phone)
- [Change the port](#change-the-port)
- [Go back to the old version](#go-back-to-the-old-version)
- [Where your data is](#where-your-data-is)
- [Remove everything](#remove-everything)
- [Run the tests](#run-the-tests)
- [When something goes wrong](#when-something-goes-wrong)

## What you need

For way 1:

- **Docker.** On Windows and Mac, install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and open it once. On Linux, install version 28 or newer of [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin.
- **On Windows, if Docker Desktop does not start or asks for WSL:** right-click Start, open Terminal (Admin), run `wsl --install`, then `wsl --update`, and restart the computer. If it mentions virtualization, follow [Docker's steps](https://docs.docker.com/desktop/troubleshoot-and-support/troubleshoot/topics/#virtualization). You need at least 8 GB of memory.
- About 8 GB of free disk space. The first start downloads a good part of that.

For both ways:

- **A browser:** Chrome, Edge or Firefox. Safari does not open `longhand.localhost`. To use Safari, follow [Use it on your phone](#use-it-on-your-phone), which gives you an address that works in every browser.
- **For a passkey only: something that can hold it.** You can use a password instead and skip this. On Windows, set up Windows Hello first (Settings, Accounts, Sign-in options). On a Mac, use Touch ID. On Linux, use Chrome signed in to a Google account, or a security key with a PIN. Firefox on Linux only works with a security key. Some password managers, such as Bitwarden, refuse `http://longhand.localhost`. If yours shows an error, turn it off for this address and try again.
- **Git**, if you want easy updates: [git-scm.com](https://git-scm.com/downloads).

## Get the code

With Git:

```
git clone https://github.com/babbaranish/longhand
cd longhand
```

Without Git: open https://github.com/babbaranish/longhand, choose **Code**, then **Download ZIP**, and unpack it. Open the folder that contains the file `compose.yml`. On Windows this is often a `longhand-main` folder inside another one. Right-click an empty spot in it and choose **Open in Terminal**. If Docker says `no configuration file provided`, you are in the wrong folder.

Run every other command in this guide in that folder.

## Choose your address first

A passkey only works at the address it was created for, and Longhand only opens at one address at a time. So decide this before you create your account:

- **Only on this computer:** use `http://longhand.localhost:3210`. There is nothing to do. The name always means "this computer", and no internet address is involved.
- **On your phone too, or in Safari:** first start Longhand, then follow [Use it on your phone](#use-it-on-your-phone), and only then create your account.

Plain `localhost` and `127.0.0.1` do not work, on purpose. Browsers send the cookies for `localhost` to every other program running there, and your sign-in is one of those cookies.

## Way 1: Docker

### Start it for the first time

Make sure Docker is running, then:

```
docker compose up -d --build
```

The first time takes several minutes. When the command is done, open http://longhand.localhost:3210 and go on with [Create your account](#create-your-account).

This is the command that shows your setup code:

```
docker compose exec app grep SETUP_CODE /secrets/app.env
```

The code is the part after `=`.

### Start and stop

```
docker compose stop
docker compose start
```

If you do not stop Longhand yourself, it starts again whenever Docker starts. On Windows and Mac, Docker Desktop does not open by itself after a restart: open it, or turn on "Start Docker Desktop when you sign in to your computer" in its settings. Your writing is kept either way.

### Update

Do these steps in this order:

1. **Make a [backup](#back-up-with-docker)** and move it to another disk. It is the only way back to the old version. A file from **Download everything** in Settings does not replace it: an older Longhand may not be able to open that file.
2. Write down which version you have now. This prints its short code:

   ```
   git rev-parse --short HEAD
   ```

3. Get the new code:

   ```
   git pull
   ```

   Without Git, skip step 2. Download the ZIP again, unpack it to a new folder, copy your `.env` file there if you made one, and go to the new folder with `cd`. Keep the old folder. Your writing is not in either folder, so it is kept.

4. Build it and start it:

   ```
   docker compose pull db
   docker compose build --pull --no-cache
   docker compose up -d
   ```

5. Reload Longhand in every tab and on every device where it was open.

The database is upgraded by itself when Longhand starts. You do not run anything for it. If Longhand does not start, run `docker compose logs setup` to see why.

This also brings security updates for the database and for the browser that makes your PDFs. If something is wrong, you can [go back to the old version](#go-back-to-the-old-version).

### Back up with Docker

**These files are not encrypted.** Anyone who has them can read your books. Keep them on an encrypted disk, or lock them with a tool you trust.

Run these one by one. They work the same in PowerShell, on a Mac and on Linux. Don't use `>` to save the files: PowerShell can damage them.

```
docker compose exec db pg_dump -U owner --format=custom --exclude-table-data=session --exclude-table-data=verification --file=/tmp/longhand.dump longhand
docker compose exec app tar -czf /tmp/longhand-images.tar.gz --exclude=./transfers -C /data .
docker compose cp db:/tmp/longhand.dump longhand.dump
docker compose cp app:/tmp/longhand-images.tar.gz longhand-images.tar.gz
docker compose exec db rm /tmp/longhand.dump
docker compose exec app rm /tmp/longhand-images.tar.gz
```

You now have two files in the Longhand folder:

- `longhand.dump` holds all your text, notes and settings.
- `longhand-images.tar.gz` holds your covers and images.

Move both to another disk and put the date in their names. Nothing does this for you, so choose a fixed day for it.

Settings also has **Download everything**, can save copies in a [folder on this computer](#copies-in-a-folder), and can save copies in [your Google Drive](GOOGLE-DRIVE.md). Those bring back your books, but not your account and settings. Use the commands above before an update.

### Restore with Docker

Use this on a new computer, or to go back to an earlier day. Your current writing is not overwritten: it stays in a database called `longhand_before`.

1. On a new computer, start Longhand once with `docker compose up -d --build`. Don't create an account.
2. Put `longhand.dump` and `longhand-images.tar.gz` in the Longhand folder.
3. Put the images back, then stop the app:

   ```
   docker compose cp longhand-images.tar.gz app:/tmp/longhand-images.tar.gz
   docker compose exec app tar -xzf /tmp/longhand-images.tar.gz -C /data
   docker compose exec --user root app rm /tmp/longhand-images.tar.gz
   docker compose stop app
   ```

   On a Mac or Linux, if `tar` says `Permission denied`, run `chmod 644 longhand-images.tar.gz` and repeat this step.

4. Put the text back. If you restored before and `longhand_before` still exists, remove it first with the last command in this section. If a command shows an error, stop there and do not go on to the next one.

   ```
   docker compose cp longhand.dump db:/tmp/longhand.dump
   docker compose exec db psql -U owner -d postgres -c "ALTER DATABASE longhand RENAME TO longhand_before"
   docker compose exec db createdb -U owner longhand
   docker compose exec db pg_restore -U owner -d longhand --no-owner --no-acl --single-transaction /tmp/longhand.dump
   docker compose exec db rm /tmp/longhand.dump
   ```

5. If you want exactly the older text, clear the website data for Longhand's address in every browser you use it in. Each browser keeps its own copy and adds anything that is missing. This also removes writing that was never saved to Longhand.
6. Start it again and sign in:

   ```
   docker compose up -d
   ```

7. In Settings, set your password again if you use one, check your passkeys and make new recovery codes. A backup brings back the password, passkeys and codes from the time it was made.

When you are sure that everything is there, remove the old copy:

```
docker compose exec db dropdb -U owner longhand_before
```

Sign in as before. Passkeys only work at the address they were made for. If you cannot use that address any more, sign in with your password or a recovery code.

### Copies in a folder

In Settings, under Backup and **Automatic copies on this computer**, Longhand can save a copy of all your books to a folder on this computer: every 6 hours, every 12 hours, every day or every week. This is off until you choose how often. An automatic copy is skipped when nothing has changed. **Save a copy now** saves one at once. Each copy is the same file as **Download everything**, named like `Longhand 2026-12-22 09-30.longhand`. With Docker, the time in the name is UTC. Only the newest 14 are kept.

This is not the encrypted daily backup on a Mac, below. The copies are not encrypted either, and a copy on the same computer does not help if the computer is lost.

- **Where:** the folder `Longhand backups` in your home folder, unless you chose another. To choose another, put a line like this in the `.env` file next to `compose.yml`, then run `docker compose up -d` again:

  ```
  LONGHAND_BACKUP_DIR=/Volumes/My disk/Longhand
  ```

- **macOS:** if the folder is in Documents, on Desktop or on an external disk, macOS may ask Docker or Terminal for permission to use it. Allow it. If you said no, allow it later in System Settings under Privacy & Security.
- **Linux:** create the folder yourself before you choose it, and make it writable for your user. Docker may otherwise create it as root, and the copies cannot be saved there.
- **Problems:** if the last try failed, Settings says so under the button. Check that the folder still exists and can be written to, then press **Save a copy now**.
- **Restore:** in Settings, Backup, press **Restore from a file** and choose one of the copies. You see what is in it first, and nothing you have now is erased.

## Way 2: without Docker, on a Mac

This needs a Mac with an Apple chip (M1 or later). On an Intel Mac, use way 1. You also need [Homebrew](https://brew.sh) and, for PDF export, Google Chrome. Then:

```bash
brew install node pnpm postgresql@17
brew services start postgresql@17
```

### Set it up

1. Install the parts Longhand is built from:

   ```bash
   pnpm install
   ```

2. Create the database, the app's login and the settings file. It shows what it will do and asks first. Running it again is safe.

   ```bash
   ./scripts/setup-db.sh
   ```

3. Create the tables:

   ```bash
   npx tsx scripts/migrate.ts
   ```

4. Start Longhand, then go on with [Create your account](#create-your-account). Your setup code is `SETUP_CODE` in the file `.env.local`.

   ```bash
   ./scripts/longhand.sh
   ```

5. Make your first backup, then write the recovery key on paper:

   ```bash
   npx tsx scripts/backup.ts
   npx tsx scripts/backup.ts --show-key
   ```

### Start and stop

Start it with `./scripts/longhand.sh`. It builds Longhand first if the code has changed, then opens it in your default browser. Press Control-C in that window to stop it.

### Update

Do these steps in this order:

1. Stop Longhand: press Control-C in the window where it runs.
2. Make a backup. It is the only way back to the old version.

   ```bash
   npx tsx scripts/backup.ts
   ```

3. Write down which version you have now, then get the new code:

   ```bash
   git rev-parse --short HEAD
   git pull
   pnpm install
   ```

4. Upgrade the database. It shows what it will do and asks first. Type `y` and press Enter.

   ```bash
   npx tsx scripts/migrate.ts
   ```

   It refuses while Longhand is still running, and then changes nothing. Stop Longhand and run it again. `npx tsx scripts/migrate.ts --dry-run` only shows what is waiting.

5. Start Longhand with `./scripts/longhand.sh`, then reload it in every tab and on every device where it was open.

If something is wrong, you can [go back to the old version](#go-back-to-the-old-version).

### Daily backup on a Mac

A backup is one encrypted file with your writing and your images. The newest 30 are kept in `Documents/Longhand Backups`. Each one is opened again and checked before it counts as made.

To back up every day at 13:00:

```bash
sed -e "s|__NODE__|$(command -v node)|" -e "s|__PROJECT__|$PWD|" -e "s|__HOME__|$HOME|" \
  scripts/com.longhand.backup.plist.example > ~/Library/LaunchAgents/com.longhand.backup.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.longhand.backup.plist
```

Try it once now. If macOS asks whether `node` may use your Documents folder, allow it.

```bash
launchctl kickstart gui/$(id -u)/com.longhand.backup
cat ~/Library/Logs/longhand-backup.log
```

- You must be logged in to your Mac for it to run. If the Mac was asleep, it runs when it wakes.
- You are not told when a backup fails. Look at the dates in the folder now and then.
- After updating or moving Node, run the commands again, starting with `launchctl bootout gui/$(id -u)/com.longhand.backup`.
- Copy the backups to another disk too. They are encrypted, so any disk will do.
- To use another folder, run `npx tsx scripts/backup.ts --to "/Volumes/My disk/Longhand"`. For the daily backup, add `--to` and the folder as two more `<string>` lines after `backup.ts` in the plist file.

**The recovery key matters.** It is stored in this Mac's keychain. If the Mac is lost and you do not have the key on paper, nobody can open the backups.

### Restore on a Mac

A restore never replaces anything. It makes a new database and a new images folder beside the current ones.

1. Restore the backup you want:

   ```bash
   npx tsx scripts/restore.ts \
     --file ~/"Documents/Longhand Backups/longhand-2026-12-20T13-00-00Z.lhbackup" \
     --database longhand_restored \
     --assets ~/"Library/Application Support/Longhand restored"
   ```

   On a new Mac, do steps 1 and 2 of [Set it up](#set-it-up) before this, and add `--enter-key` to type the recovery key from paper.

2. Stop Longhand, then switch the names. Your current writing stays in `longhand_old`. Either both names change or neither does.

   ```bash
   /opt/homebrew/opt/postgresql@17/bin/psql -h /tmp -d postgres -1 -v ON_ERROR_STOP=1 \
     -c 'ALTER DATABASE longhand RENAME TO longhand_old' \
     -c 'ALTER DATABASE longhand_restored RENAME TO longhand'
   ```

3. In `.env.local`, change `DATA_DIR` to the new images folder. On a new Mac, also set `APP_ORIGIN` to the address you used before: your passkey only works there. If you cannot use that address any more, sign in with your password or a recovery code.

4. If you want exactly the older text, clear the website data for Longhand's address in every browser you use it in. Each browser keeps its own copy and adds anything that is missing. This also removes writing that was never saved to Longhand.

5. Run `npx tsx scripts/migrate.ts`, then start Longhand and sign in again. A restore signs out every device.

6. In Settings, set your password again if you use one, check your passkeys and make new recovery codes. The backup brings back the password, passkeys and codes from the time it was made.

7. On a new Mac, run `npx tsx scripts/backup.ts` once yourself, then `npx tsx scripts/backup.ts --show-key`, and write the new key down. Only then turn on the daily backup. Keep the old key too: the older backups still need it.

Keep the old database and folder until you are sure.

### Make Postgres ask for a password

Postgres from Homebrew lets any program on your Mac read every database without a password. `setup-db.sh` warns you when this is so, but never changes it, because all projects on the Mac share one server. Find the settings file with:

```bash
/opt/homebrew/opt/postgresql@17/bin/psql -h /tmp -d postgres -c 'SHOW hba_file'
```

**Small change, affects only Longhand's login.** Add these lines above all other rules in that file. The login then always needs its password, and cannot reach other projects' databases.

```
local  longhand  longhand_app                scram-sha-256
host   longhand  longhand_app  127.0.0.1/32  scram-sha-256
local  all       longhand_app                reject
host   all       longhand_app  0.0.0.0/0     reject
host   all       longhand_app  ::/0          reject
```

**Full change, affects every project.** Until you do this, a program can still connect as you without a password.

1. Make a copy of the file.
2. Give your own login a password. Run `/opt/homebrew/opt/postgresql@17/bin/psql -h /tmp -d postgres`, type `\password`, and leave with `\q`. If other projects use other logins, do the same for each with `\password name`.
3. Save your password where the scripts look for it. Create the file `~/.pgpass` with the line below, using your Mac user name, then run `chmod 600 ~/.pgpass`.

   ```
   *:5432:*:YOUR_MAC_USER:YOUR_PASSWORD
   ```

4. In the settings file, change `trust` to `scram-sha-256` on every line that has it.
5. Other projects that connect without a password stop working until you add one to their settings.

After either change, load it and check that Longhand still works:

```bash
/opt/homebrew/opt/postgresql@17/bin/psql -h /tmp -d postgres -c 'SELECT pg_reload_conf()'
```

If you can no longer connect, put the copy back and run `brew services restart postgresql@17`.

A program running under your Mac account could still read `~/.pgpass` or `.env.local`. This change stops programs that only try the open door, and other users of the Mac.

## Create your account

Longhand has one account: yours. You do this once.

1. Open Longhand at the address you chose. It shows **Set up Longhand**.
2. Type your name and the setup code. You get the code as described for [Docker](#start-it-for-the-first-time) or [the Mac](#set-it-up).
3. Choose a password of at least 10 characters and press **Create my account**. Or press **Use a passkey instead**, then **Create my passkey**, to sign in with your fingerprint, face or device PIN.
4. Save the recovery codes on paper or in a password manager. Each one signs you in once, if you ever forget your password or lose your passkey.

After this, the setup code opens nothing any more.

You can have both. In Settings, under Security, you can set or change the password and add passkeys, for example on your phone. Either one signs you in.

## Use it on your phone

[Tailscale](https://tailscale.com) makes a private network between your own devices. Longhand stays off the internet.

Do this before you create your account if you want to use a passkey. A passkey made at `longhand.localhost` does not work at the new address, or the other way round. A password works at both. If you already have an account, sign in at the new address with your password or a recovery code, and add a passkey there.

1. Install Tailscale on the computer and on the phone, and sign in to the same Tailscale account on both.
2. On the Tailscale admin page, under DNS, turn on MagicDNS and HTTPS certificates. The name of your computer then appears in a public list of certificates, so rename it in Tailscale first if its name is personal.
3. Start Longhand, then run this on the computer. On Linux, put `sudo` in front.

   ```
   tailscale serve --bg 3210
   ```

   It prints an address like `https://my-computer.example.ts.net`.

4. Tell Longhand about the address. It must start with `https://` and have no slash at the end.

   - **Docker:** make a text file called `.env` in the Longhand folder with this line, then run `docker compose up -d`.

     ```
     LONGHAND_ORIGIN=https://my-computer.example.ts.net
     ```

   - **Mac without Docker:** change the `APP_ORIGIN` line in `.env.local`, then start Longhand again.

5. Open that address on the phone and on the computer. From now on use only this address, on the computer too.

Set a passcode on the phone. The browser keeps a copy of your text there until you sign out.

**Never use `tailscale funnel`.** It puts Longhand on the public internet.

To stop sharing, run `tailscale serve --https=443 off`.

## Change the port

Do this if another program already uses 3210. The port is part of the address, so do it before creating your account if you can. An existing passkey keeps working, because it belongs to the name and not to the port.

- **Docker:** make a text file called `.env` in the Longhand folder with this line, run `docker compose up -d`, and open http://longhand.localhost:3300.

  ```
  LONGHAND_PORT=3300
  ```

- **Mac without Docker:** change 3210 in `scripts/longhand.sh` (it appears in several places) and in the `APP_ORIGIN` line of `.env.local`.

On Windows, make the `.env` file with Notepad: `notepad .env`. Check that it was not saved as `.env.txt`.

## Go back to the old version

The old version cannot use the upgraded database. So going back means restoring the backup you made before the update. What you wrote after that backup is not in the old version. Export or copy it first if you want to keep it.

In the commands below, put the code you wrote down before the update in place of `OLD`.

**Docker:**

1. Get the old code and build it:

   ```
   git checkout OLD
   docker compose build
   ```

   Without Git, go to the old folder with `cd` and run only `docker compose build`.

2. Follow [Restore with Docker](#restore-with-docker) from step 2, with the backup from before the update. Do step 5 too, so that no browser adds newer text. Step 6 starts the old version.

**Mac without Docker:**

1. Stop Longhand, then get the old code:

   ```bash
   git checkout OLD
   pnpm install
   ```

2. Follow [Restore on a Mac](#restore-on-a-mac) with the backup from before the update. Do step 4 too, so that no browser adds newer text.

To update again later, run `git switch main` first, then follow the update steps.

## Where your data is

| | Docker | Mac without Docker |
|---|---|---|
| Text, notes, settings | volume `longhand_database` | Postgres database `longhand` |
| Covers and images | volume `longhand_images` | `~/Library/Application Support/Longhand` |
| Secrets | volume `longhand_secrets` | `.env.local` in the Longhand folder |
| Backups | where you put them | `~/Documents/Longhand Backups` |

Each browser you write in also keeps a copy of your text, so that you can go on without a connection. It stays there until you sign out.

None of this is encrypted by Longhand, except the Mac backups. Turn on disk encryption: BitLocker or Device Encryption on Windows, FileVault on a Mac, LUKS on Linux.

## Remove everything

First export your books or make a backup. There is no way back.

Sign out in every browser, which removes the copies there. Then:

**Docker.** The word `--volumes` is what deletes your writing. Without it, everything is kept.

```
docker compose down --volumes --rmi all
```

**Mac without Docker.** The first two lines turn off the daily backup, if you use it.

```bash
launchctl bootout gui/$(id -u)/com.longhand.backup
rm ~/Library/LaunchAgents/com.longhand.backup.plist
/opt/homebrew/opt/postgresql@17/bin/dropdb -h /tmp longhand
/opt/homebrew/opt/postgresql@17/bin/dropuser -h /tmp longhand_app
rm -r ~/"Library/Application Support/Longhand"
security delete-generic-password -a longhand -s longhand-backup-key
```

The last line deletes the backup key. After that, only the key on paper opens your backups.

Then delete the Longhand folder. If you used Tailscale, run `tailscale serve --https=443 off`.

## Run the tests

This is only for people who change the code. You need Node 24 and Docker. The database tests use a throwaway Postgres in Docker, kept in memory and apart from your writing.

```
npm install --global pnpm@10
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm db:test:up
pnpm test:db
pnpm db:test:down
```

`pnpm test:db` is written for a Mac or Linux shell. On Windows, run it in WSL. The tests that make a PDF with Google Chrome run only on a Mac and are skipped elsewhere.

## When something goes wrong

With Docker, `docker compose ps -a` shows what is running, and `docker compose logs app` shows the last messages. It is normal that `setup` says `Exited (0)`: it only runs at the start.

| What you see | What to do |
|---|---|
| `failed to connect to the docker API`, `Cannot connect to the Docker daemon` or `error during connect` | Docker is not running. Open Docker Desktop and wait until it says it is running. On Linux: `sudo systemctl start docker`. |
| `permission denied while trying to connect to the docker API` or `to the Docker daemon socket` (Linux) | Put `sudo` in front of the command. Or run `sudo usermod -aG docker $USER` once and restart the computer. This gives your account full control of the computer through Docker. |
| `Ports are not available`, `port is already allocated` or `address already in use` | Another program uses the port, or Windows has reserved it. Stop that program, or [change the port](#change-the-port). |
| `Something is already running on port 3210` (Mac without Docker) | Longhand is already running in another window, or with Docker. Stop that one first. |
| `Open Longhand at its own address.` | You opened `localhost`, `127.0.0.1` or an old address. Use the address you chose. The logs also show `http://localhost:3210`: ignore that. |
| The browser cannot find `longhand.localhost` | You are probably using Safari. Use Chrome, Edge or Firefox, or the [Tailscale address](#use-it-on-your-phone). |
| The page does not load right after starting | Wait ten seconds and try again. Then look at `docker compose ps -a`. |
| `service "setup" didn't complete successfully` | Run `docker compose logs setup`. If the disk is full, make room and run `docker compose up -d` again. |
| `That setup code is not right.` | Copy the whole line that the command printed, or only the part after `=`. |
| `Setup took too long. Enter the setup code again.` | Type the code again and finish the passkey step within a few minutes. |
| `Longhand is already set up. Go to the sign-in page.` | The account exists. If you forgot the password or lost the passkey, choose **Use a recovery code instead** on the sign-in page. |
| The browser offers no passkey when you sign in | You are at another address or in another browser than the one you created it in. Use that one, or a recovery code. |
| You prefer a password to your passkey | Sign in, with a recovery code if needed. Then open Settings, Security, and choose **Set a password**. |
| You lost your password or passkey, and your recovery codes | Longhand has no way back in without one of them. Your writing is still in its database, so do not delete anything, and [ask for help](https://github.com/babbaranish/longhand/issues). |
| `PDF export could not start Chromium safely on this computer.` | Your system does not let Chromium build its safety sandbox. Some Linux systems block this. Export to Word and make the PDF there. Longhand never turns the sandbox off. |
| `PDF export needs Google Chrome installed on this computer.` | Install Google Chrome, then try again. |
| `Postgres is not answering.` (Mac without Docker) | Run `brew services start postgresql@17`. |
| `Missing or invalid settings in .env.local` | With Docker, check the address in your `.env` file. On a Mac, compare `.env.local` with `.env.example`. |
| `ERR_PNPM_OUTDATED_LOCKFILE` | The code is only partly updated. Get all of it again, then repeat the command. |
