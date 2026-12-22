# Back up to Google Drive

Longhand can save copies in a folder of your own Google Drive, and bring files back from it. You do not connect your
Google account to Longhand. Instead, a small script in your own account saves the files. You set it up once, in about
five minutes.

You can also do without Google: **Settings, Backup, Download everything** gives you one file with all your books, and
**Restore from a file** brings it back.

This was tested with a pretend Google only, not yet with a real Google account. After you connect, press **Back up
everything** once, look in the folder for the file, and open it with **Restore** next to the copy.

## Set it up

Make a folder in Google Drive first. Keep it private: Longhand works just as well with a private folder.

In Longhand, open **Settings**, go to **Backup** and press **Connect Google Drive**. On a book's details page the same steps
are behind **Set up Google Drive**.

**Step 1. Choose the folder.** Open the folder in Google Drive, copy the address from your browser and paste it
under **Link to the folder**. Press **Next**.

**Step 2. Add the script.** Press **Copy script**, then **Open Google Apps Script**. A new, empty script opens in another
tab. If your browser does not allow copying, Longhand shows the script: select all of it and copy it yourself. In the new
tab:

1. Check at the top right that this is the account with your folder.
2. Delete the few lines of code that are there.
3. Paste the script.
4. Press the disk above the code to save it.
5. On the left, press the + next to **Services**.
6. Choose **Drive API** and press **Add**.
7. At the top right, press **Deploy**, then **New deployment**.
8. Press the gear next to **Select type** and choose **Web app**.
9. Under **Execute as**, choose **Me**.
10. Under **Who has access**, choose **Anyone**.
11. Press **Deploy**, and allow everything Google asks for. See the warning below.
12. Copy the URL under **Web app**.

Go back to Longhand and press **Next**.

**Step 3. Connect.** Paste the Web app URL and press **Check**. It looks like
`https://script.google.com/macros/s/AKfy.../exec`. When Longhand says it is connected, choose
how often it should back up by itself, and press **Done**. **Once a day** is chosen for you the first time.

The check also opens an upload in the folder without sending anything, so it only passes when saving works. No file is
made.

Lost the URL? In the script, press **Deploy**, then **Manage deployments**.

## The warning from Google

Google says that it has not verified this app. It says so about every script it has not reviewed, also one you made
yourself. Press **Advanced**, then the link that goes to your project.

If Google shows a box to tick for each kind of access, tick them all. Without them the script can't save.

Google then asks for access to your whole Drive. It has no smaller permission that works for a folder you already have.
What that means:

- The script belongs to you and runs in your own account. Nobody else gets access to your Drive through Google.
- It looks at one folder only. It lists and reads the files there, and adds new ones. It cannot change or delete files.
- "Anyone" means that the script can be reached without signing in, because Longhand does not sign in to Google. It does
  nothing without the long password inside it. Do not share the script or pictures of it.
- It also asks for your email address. Longhand shows it, so that you can see which account your backups go to. It is
  not stored.
- Longhand keeps that password encrypted in its database, and never shows it again. Each time you copy the script, it gets
  a new password. The script you already use goes on working until the new one has passed the check.

## Who can read your book

Backups are not locked with a password. Whoever can open the folder can read your unpublished book. Longhand warns you
when the folder is open to anyone with the link. To close it, open **Share** in Google Drive and set General access to
**Restricted**. If Google does not tell Longhand who can see the folder, Longhand says so. Look in the same place then.

## What is saved

- **Back up everything** saves all books with their drafts, versions, notes, goals and pictures in one `.longhand` file.
- On a book's details page you can back up that book, or save it as Word, PDF, e-book or text.

Every copy is a new file with the date in its name. Longhand never removes old ones, so delete those you no longer need
in Google Drive.

A copy is called saved only after Google's checksum of the file matched the one Longhand made. If something goes wrong,
press **Retry**. A file that had arrived after all is not sent a second time.

## Automatic backup

Once the folder is connected, Longhand can back up everything by itself: every 6 hours, every 12 hours, once a day or once
a week. You choose this on the last page of the setup, and can change it at any time in **Settings**, **Backup**, under
**Automatic backup**: **Off**, **Every 6 hours**, **Every 12 hours**, **Once a day** or **Once a week**. It is saved at
once, and Longhand shows when the next one comes. These copies are marked "Automatic" in the list.

- It works while Longhand is running. If the computer was off or asleep, a backup that was due is made a few minutes
  after it is back.
- When nothing has changed since the last backup of everything, it waits. Backups you make yourself count as well.
- If one fails, it is in the list with the reason, and Longhand tries again after an hour.
- The time in the file's name is that of the computer Longhand runs on. With Docker that is usually UTC, so it can differ
  from your own clock.
- Changing the folder, the script or the account does not turn it off. Disconnecting does.

## Bring files back

In **Settings**, **Backup**, there are three ways. You always see what is in a file before anything is added, and nothing you
have now is erased.

- **Restore** next to a finished backup of everything under "Latest copies" opens that one.
- **Restore from Google Drive** lists the folder: Longhand files, Word, Markdown and text files, and Google documents, which
  arrive as Word files.
- **Restore from a file** opens a Longhand file from this device, for example one you downloaded from Google Drive.

From the folder, Longhand files can be up to 200 MB, Word files 25 MB, Markdown and text files 5 MB.

## When something is wrong

| Longhand says | What to do |
| --- | --- |
| There is a newer version of the script | Update the script, as described below. |
| The script has an older password | Update the script, as described below. |
| Google does not let the script save files yet | Open the script, choose **allowAccess** in the list next to **Debug**, press **Run**, and allow everything Google asks for. Then check again. |
| The script can't find the folder | Look whether the folder is in the bin, and whether the script is in the Google account that has the folder. |
| The account may not add files | The folder belongs to someone else. Ask them to make your account an Editor, or choose a folder of your own. |
| It asks for "Anyone" | In the script, open **Deploy**, **Manage deployments** and set "Who has access" to **Anyone**. Some work and school accounts do not allow this. Use a personal account then. |
| It cannot read its password | This happens when Longhand moved to another computer with a new secret. Update the script. |
| The Drive API is not turned on | In the script, add **Drive API** under **Services**, then deploy a new version, as described below. Google can need a few minutes after that. |
| The storage is full | Make room in Google Drive, then press **Retry**. |
| The script has used up what Google allows in one day | Try again tomorrow. |

**Update the script:** in Settings, press **Set up the script again** next to the message. Without a message, press **Change
the folder or script**, then **Next**. Press **Copy script**, open your script at
[script.google.com](https://script.google.com), paste the new one over it and save. Press **Deploy**, **Manage deployments**, the pencil, choose **New version** and press
**Deploy**. Google may ask for access again: allow all of it. The URL stays the same. Then press **Next** and **Check** in
Longhand. Until you deploy the new version, the old script goes on working. After that, do not forget **Check**: backups
fail until you press it. Do the same when you choose another folder, because a script saves to one folder only.

**If you connected Google Drive before automatic backup existed,** you have version 1 of the script. Copy version 2 and
deploy it once, as described above. Google gave the first version
of the script permission to look at your files but not to save them, so its backups failed. The new version asks for the
right access, so Google asks you to approve it again.

## Use another Google account

1. In your browser, sign in to Google with the other account, and make a folder there.
2. In Settings, press **Use another Google account** and paste the link to the new folder.
3. Press **Copy script**, then **Open Google Apps Script**. Check at the top right that it is the other account, and make a
   new script there with all the steps under "Set it up".
4. Paste the new Web app URL in Longhand and press **Check**. Longhand then shows the new account.

Backups go to the old account until that check has passed, so you can stop half-way without losing anything. Files you
saved before stay in the old account. Once the new one is connected, you can delete the old script there.

## Disconnect

Press **Disconnect** in Settings. Longhand forgets the folder and the password, and your files stay in Google Drive. To
remove the rest, delete the script at [script.google.com](https://script.google.com) and remove its access in your Google
account under third-party apps and services.
