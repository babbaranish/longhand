# Longhand

[![CI](https://github.com/babbaranish/longhand/actions/workflows/ci.yml/badge.svg)](https://github.com/babbaranish/longhand/actions/workflows/ci.yml)

A private place to write novels. It runs on your own computer, for one writer. Your words stay there, unless you choose to save copies in your own Google Drive.

[![Watch the video: Longhand in a minute and a half](docs/images/video.png)](docs/video/longhand-demo.mp4)

![The writing view in the light theme: chapters on the left, the page in the middle, and the tools on the right](docs/images/workspace-light.png)

![The same writing view in the dark theme](docs/images/workspace-dark.png)

## What it does

- **A shelf of books.** Every project is a book whose spine gets thicker as you write. Give each one a status, from idea to completed, and search your library.
- **A calm page.** Acts, parts, chapters and scenes on the left, your text in the middle, and nothing else when you turn on focus mode.
- **Built to keep your text safe.** Each change is kept in your browser first, then on your computer. You can go on writing without a connection, and in two windows at once. The save status always says what is true: unsaved, saving, saved or failed.
- **Several drafts per chapter.** Try another version of a chapter without losing the first, and compare two drafts side by side.
- **An outline.** Plan your book with acts, parts, chapters, scenes and plot points, with room for notes.
- **Versions.** Save a named version, look back at older ones, and restore any of them.
- **Comments.** Highlight some text and leave yourself a comment on it.
- **Characters and notes,** each with its own profile page, linked to the chapters they belong to.
- **Search and replace** across the whole book.
- **Writing checks.** Spelling, grammar and repeated words are underlined while you write. Click an underlined word to see suggestions. The checks panel also shows long sentences. Everything is checked on your own device, and your text only changes when you choose a suggestion.
- **Goals and live word counts.** Daily, weekly, monthly, chapter, book and milestone goals, with streaks. The counts change while you type, and words you delete are taken off again.
- **Writing sprints.** Write for 15, 25 or 45 minutes and see how many words you wrote. Start one in the Goals panel.
- **Read aloud.** Hear a chapter from your cursor on, while each sentence is marked. Only voices installed on your device are used, so your text stays there.
- **Typewriter scrolling,** if you want it: the line you are writing stays in the middle of the screen. Turn it on in Settings.
- **Import** Word (.docx), Markdown (.md), text (.txt) and Longhand files. You see what is in a file before anything is added.
- **Export** to Word, to a typeset 6 by 9 inch PDF, to an e-book (EPUB) for Kindle and other readers, and to plain text.
- **Automatic copies** of all your books in a folder on your computer, once you turn them on in Settings, under Backup. [How it works](docs/RUN-LOCALLY.md#copies-in-a-folder).
- **Backup to Google Drive,** if you want it, in a folder of your own, by hand or automatically. [How to set it up](docs/GOOGLE-DRIVE.md).
- **Works on a phone and a tablet,** with a layout made for each, over a private network.

![A shelf with several books, their spines as thick as their word counts](docs/images/shelf-light.png)

![A page of an exported PDF, with the chapter title, text and page number](docs/images/export-page.png)

## Set it up

This works on Windows, Mac and Linux. Everyone who does this gets their own private copy, on their own computer.

1. **Install [Docker Desktop](https://www.docker.com/products/docker-desktop/)** and open it once. On Linux, install [Docker Engine](https://docs.docker.com/engine/install/) 28 or newer with the Compose plugin. You also need [Git](https://git-scm.com/downloads) and about 8 GB of free disk space. On Linux, then run `sudo usermod -aG docker $USER` and restart the computer, or put `sudo` in front of every `docker` command.

2. **Open a new terminal window,** after everything is installed. On Windows, click Start, type `PowerShell` and press Enter. On a Mac, open Terminal. On Ubuntu, press Ctrl+Alt+T. If it says `git` or `docker` is not recognized, close the window and open a new one. Get Longhand and start it:

   ```
   git clone https://github.com/babbaranish/longhand
   cd longhand
   docker compose up -d --build
   ```

3. **Writing on your phone too, or in Safari?** Read [Choose your address first](docs/RUN-LOCALLY.md#choose-your-address-first) now. Your sign-in only works at the address you create it for.

4. **Get your setup code.** It is the part after `=`:

   ```
   docker compose exec app grep SETUP_CODE /secrets/app.env
   ```

5. **Open http://longhand.localhost:3210** in Chrome, Edge or Firefox, or your Tailscale address if you set one up in step 3. Enter your name and the setup code, and choose a password. You can use a passkey instead (your fingerprint, your face, a PIN or a security key), or add one later in Settings. Both work side by side.

6. **Save your recovery codes**, on paper or in a password manager. They are the only way in if you forget your password or lose your passkey.

7. **Start your first book.**

Every day after that, open a terminal and run `cd longhand` first. Then:

| To do this | Do this |
|---|---|
| Stop Longhand | `docker compose stop` |
| Start it again | Open Docker Desktop, wait until it is running, then run `docker compose start` |
| Back up your writing | [the backup steps](docs/RUN-LOCALLY.md#back-up-with-docker) |
| Update to a new version | [the update steps](docs/RUN-LOCALLY.md#update) |

Never run `docker compose down --volumes`, unless you want to delete all your writing. If something does not work, look at [When something goes wrong](docs/RUN-LOCALLY.md#when-something-goes-wrong).

## Other ways to run it

[The guide](docs/RUN-LOCALLY.md) has every step in plain words: running without Docker on a Mac, updating, backups, writing on your phone, removing everything, and what to do when something goes wrong. Backup to Google Drive has [its own guide](docs/GOOGLE-DRIVE.md).

## How your writing is kept safe

Text goes to your browser's own storage first, then to a Postgres database on your computer. Edits from several windows or devices are merged, so neither side is lost. Versions are saved as you go, and before every restore and every replace.

None of that helps when the disk breaks, so **make backups**:

- **With Docker, the easiest way** is to turn on automatic copies in Settings, under Backup. Longhand then saves a file with all your books in the folder `Longhand backups` in your home folder, from every 6 hours to once a week, and keeps the newest 14. [How it works](docs/RUN-LOCALLY.md#copies-in-a-folder). Put that folder on another disk or copy it there now and then, because these copies are not encrypted and are lost with the disk.
- **With Docker** you can also back up the whole database yourself, with [a few commands](docs/RUN-LOCALLY.md#back-up-with-docker). They are not encrypted.
- **On a Mac without Docker** they are [encrypted and made every day](docs/RUN-LOCALLY.md#daily-backup-on-a-mac), once you turn that on.
- **Both ways,** Settings can also give you one file with all your books, or save it in [your Google Drive](docs/GOOGLE-DRIVE.md). Copies to Google Drive can also be made by themselves, from every 6 hours to once a week. These files are not encrypted.

## Security and privacy

- Longhand only answers on your own computer. No accounts elsewhere, no tracking, no AI services. Once installed, it makes no connections to the internet, except to Google if you connect a Google Drive folder.
- You sign in with a password, a passkey, or either one. Recovery codes are the only other way in. Only a scrambled form (a hash) of your password is stored, and wrong guesses are limited.
- The app uses a database login that can only read and change rows.
- The browser that makes your PDFs runs in its sandbox, with scripts and network access off.

**Never put Longhand on the public internet.** It is not made for that. See [SECURITY.md](SECURITY.md) for this and for reporting a problem.

## Limits

- One writer. There is no sharing and no working together.
- Longhand does not encrypt the database and the images. Turn on disk encryption (BitLocker, FileVault or LUKS), and use a passcode on your phone.
- Each browser keeps a copy of your text until you sign out there.
- A program running under your own user account can read your files, and so your writing.
- On a Mac without Docker, Postgres usually lets any program on the Mac in without a password. [You can change that.](docs/RUN-LOCALLY.md#make-postgres-ask-for-a-password)
- Safari does not open `longhand.localhost`. It does work with the address for your phone.
- The writing checks are for English.

## Built with

[Next.js](https://nextjs.org), [React](https://react.dev), [Postgres](https://www.postgresql.org) with [Drizzle](https://orm.drizzle.team), [Tiptap](https://tiptap.dev) and [Yjs](https://yjs.dev) for the editor, [Harper](https://writewithharper.com) for the writing checks, [Better Auth](https://www.better-auth.com) for passkeys, and the typefaces Literata and Instrument Sans.

## Development

You need Node 24, pnpm 10 and Docker.

```
pnpm install
pnpm lint
pnpm typecheck
pnpm test
```

The database tests use a throwaway Postgres in Docker. Start it with `pnpm db:test:up`, run `pnpm test:db`, and stop it with `pnpm db:test:down`. The same checks run on GitHub for every push and pull request. The tests that make a PDF with Google Chrome run only on a Mac.

To change the tables, edit the files in `src/server/db`, run `pnpm db:generate`, and add the new file to `tests/db/compose.yml`.

## Licence

[MIT](LICENSE). Parts made by others are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
