# Moving Kordelo's files to the InMotion server

Kordelo keeps its data and logins on Supabase. Uploaded files (task images,
comment and chat files, backgrounds, avatars, logos, review screenshots,
submissions) go to `taskflow-files/` on the InMotion VPS, served at
**https://files.palmerindustries.com**.

The app keeps using Supabase Storage until step 4, so nothing breaks while
you set this up. Old links keep working until step 6.

## 1. Make the subdomain
cPanel → **Domains** → **Create A New Domain** → `files.palmerindustries.com`.
Leave "Share document root" **unticked**. Note the folder it makes
(e.g. `/home/palmer/files.palmerindustries.com`).

- If palmerindustries.com's DNS isn't on InMotion (e.g. it's on Cloudflare),
  add an **A record** `files` → `173.231.214.94` there.
- cPanel → **SSL/TLS Status** → tick the new domain → **Run AutoSSL**, so it
  has https.

## 2. Put the upload scripts there
Zip the contents of `inmotion/taskflow-files`, from the Kordelo folder
(`tar` keeps folder paths Linux-friendly; Compress-Archive doesn't):

```powershell
tar.exe -a -c -f taskflow-files.zip -C inmotion\taskflow-files .htaccess .user.ini config.sample.php delete.php lib.php upload.php thumb.php fetch.php files
```

cPanel → **File Manager** → open the subdomain's folder → **Upload** the zip →
right-click it → **Extract** → delete the zip. Turn on **Settings → Show
Hidden Files** and check `.htaccess`, `.user.ini` and `files/.htaccess` are there.

In File Manager, copy `config.sample.php` to `config.php`, then edit it:
paste the `REACT_APP_SUPABASE_ANON_KEY` value from Kordelo's `.env` into
`supabase_anon_key`. Nothing in it is secret.

## 3. Check it
- https://files.palmerindustries.com/upload.php shows `{"error":"POST only"}`
- https://files.palmerindustries.com/config.php shows **403 Forbidden**

## 4. Switch new uploads over
Vercel → the Kordelo project → **Settings → Environment Variables** → add
`REACT_APP_FILES_URL` = `https://files.palmerindustries.com` (Production and
Preview) → **Redeploy**. Add the same line to `.env` for local development.

Upload an image to a task comment and check its link starts with
`https://files.palmerindustries.com/files/`.

## 5. Copy the existing files
On this computer (only reads Supabase; safe to re-run):

```powershell
node scripts/export-supabase-files.js --download
```

```powershell
tar.exe -a -c -f files-export.zip -C files-export files
```

Upload `files-export.zip` to the subdomain's folder in File Manager and
**Extract** it there, so its `files` folder merges into the existing one.
Then delete the zip.

## 6. Point the saved links at the server
Open one moved file at its new address to be sure, for example a task
image's link with the start swapped to `https://files.palmerindustries.com/files/`.
Then run `supabase-move-files-to-inmotion.sql` in Supabase → SQL Editor.

## 7. Free the Supabase space (a week later)
Once nothing looks broken, Supabase → **Storage → task-images** → select the
folders → **Delete**.

## Thumbnails (thumb.php)
Boards and gallery cards ask `thumb.php` for smaller copies of images instead
of downloading full-size originals. It makes each size once (with PHP's GD,
which cPanel PHP has on by default) and keeps it in `thumbs/`.

To add it to a server that's already set up: cPanel → **File Manager** → the
subdomain's folder → **Upload** `thumb.php` and the updated `delete.php`
(it now removes a file's thumbnails too).

Check: https://files.palmerindustries.com/thumb.php shows an empty page with
status **400** (no image named), not 404. Until it's there, the app quietly
uses the originals.

## Asana files (fetch.php)
Asana won't let a browser download its files from another site, so the Asana
import asks `fetch.php` to copy each file from Asana's storage into `files/`,
server to server. Signed-in users only, and only from Asana's own storage.
Upload `fetch.php` next to `upload.php`. Without it, imported files show as links.

## Notes
- Uploads count against the VPS disk (cPanel shows free space). Make sure
  your backups include the home folder that holds the subdomain.
- Files up to 100 MB (set in `config.php` and `.user.ini`).
- Only signed-in Kordelo users can upload or delete. The public submission
  form can add images (up to 15 MB) to `submissions/` and nothing else.
- Uploaded files can never run as code on the server.
