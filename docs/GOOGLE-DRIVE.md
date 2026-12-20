# Back up to Google Drive

Longhand can save copies in a folder of your own Google Drive, and bring files back from it. You do not connect your
Google account to Longhand. Instead, a small script in your own account saves the files. You set it up once, in about
five minutes.

You can also do without Google: **Settings, Backup, Download everything** gives you one file with all your books.

## Set it up

Make a folder in Google Drive first. Keep it private: Longhand works just as well with a private folder.

In Longhand, open **Settings**, go to **Backup** and press **Connect Google Drive**.

**Step 1. Choose the folder.** Open the folder in Google Drive, copy the address from your browser and paste it
under **Link to the folder**. Press **Next**.

**Step 2. Add the script.** Press **Copy script**, then **Open Google Apps Script**. A new, empty script opens in another
tab. If your browser does not allow copying, Longhand shows the script: select all of it and copy it yourself. If you have
more than one Google account, check at the top right that it is the one with the folder. In the new tab:

1. Delete what is there, paste the script and save it.
2. Next to **Services**, press +, choose **Drive API**, then press **Add**.
3. Press **Deploy**, then **New deployment**. Next to "Select type", press the gear and choose **Web app**.
4. Set "Execute as" to **Me** and "Who has access" to **Anyone**. Press **Deploy**.
5. Approve the access Google asks for. See the warning below.
6. Copy the **Web app** URL it shows.

Go back to Longhand and press **Next**.

**Step 3. Connect.** Paste the Web app URL and press **Check**. It looks like
`https://script.google.com/macros/s/AKfy.../exec`. When Longhand says it is connected, press **Done**.

Lost the URL? In the script, press **Deploy**, then **Manage deployments**.

## The warning from Google

Google says that it has not verified this app. It says so about every script it has not reviewed, also one you made
yourself. Press **Advanced**, then the link that goes to your project.

Google then asks for access to your whole Drive. It has no smaller permission that works for a folder you already have.
What that means:

- The script belongs to you and runs in your own account. Nobody else gets access to your Drive through Google.
- It looks at one folder only. It lists and reads the files there, and adds new ones. It cannot change or delete files.
- "Anyone" means that the script can be reached without signing in, because Longhand does not sign in to Google. It does
  nothing without the long password inside it. Do not share the script or pictures of it.
- Longhand keeps that password encrypted in its database, and never shows it again. Each time you copy the script, it gets
  a new password, and a script you copied before stops working.

## Who can read your book

Backups are not locked with a password. Whoever can open the folder can read your unpublished book. Longhand warns you
when the folder is open to anyone with the link. To close it, open **Share** in Google Drive and set General access to
**Restricted**. If Google does not tell Longhand who can see the folder, Longhand says so. Look in the same place then.

## What is saved

- **Back up everything** saves all books with their drafts, versions, notes, goals and pictures in one `.longhand` file.
- On a book's details page you can back up that book, or save it as Word, PDF or text.

Every copy is a new file with the date in its name. Longhand never removes old ones, so delete those you no longer need
in Google Drive. It does not make backups by itself: press the button when you want one.

A copy is called saved only after Google's checksum of the file matched the one Longhand made. If something goes wrong,
press **Retry**. A file that had arrived after all is not sent a second time.

## Bring files back

Press **Restore or import from the folder**. Longhand lists its own files, Word, Markdown and text files, and Google
documents, which arrive as Word files. You see what is in a file before anything is added.

From the folder, Longhand files can be up to 200 MB, Word files 25 MB, Markdown and text files 5 MB.

## When something is wrong

| Longhand says | What to do |
| --- | --- |
| The script has an older password | Update the script, as described below. |
| It asks for "Anyone" | In the script, open **Deploy**, **Manage deployments** and set "Who has access" to **Anyone**. Some work and school accounts do not allow this. Use a personal account then. |
| It cannot read its password | This happens when Longhand moved to another computer with a new secret. Update the script. |
| The Drive API is not turned on | In the script, add **Drive API** under **Services**, then deploy a new version, as described below. |
| The storage is full | Make room in Google Drive, then press **Retry**. |

**Update the script:** in Settings, press **Change the folder or script**, then **Next**. Press **Copy script**, paste it
over the old one and save. Press **Deploy**, **Manage
deployments**, the pencil, choose **New version** and press **Deploy**. The URL stays the same. Then press **Next**
and **Check** in Longhand. Do the same when you choose another folder, because a script saves to one folder only.

## Disconnect

Press **Disconnect** in Settings. Longhand forgets the folder and the password, and your files stay in Google Drive. To
remove the rest, delete the script at [script.google.com](https://script.google.com) and remove its access in your Google
account under third-party apps and services.
