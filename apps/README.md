# City View Tennis Club apps

One Vite project for the club's web apps: the splash page (`index.html`) and
Work Log (`work-log/`), with shared code in `shared/` and the Apps Script
backend in `apps-script/`.

## Local setup

Use a Node.js version supported by the installed Vite release. Run `npm ci` in
this directory, copy `.env.example` to `.env.local`, and fill in the Firebase
web configuration and the Apps Script web app's `/exec` URL. Start the dev
server with `npm run dev`: the splash page is at http://localhost:5234/ and Work
Log at http://localhost:5234/work-log/. Port 5234 must be free.

Enable the desired sign-in providers in Firebase Authentication and authorize
`localhost`. Web configuration values are exposed to the browser; never put
service-account keys or other secrets in Vite environment variables.

## Apps Script

Create a private spreadsheet and Drive folder. In the Apps Script project,
set the following Script Properties:

- `SPREADSHEET_ID`
- `DRIVE_FOLDER_ID`
- `FIREBASE_API_KEY`
- `FIREBASE_PROJECT_ID`

Deploy it as a web app, executing as the owner and allowing access to anyone
(these settings are in `apps-script/appsscript.json`). The owner must authorize
the requested Google permissions. Sign in to the local app and use **Check
connection** before testing with a dummy log.

After changing the script, publish it with [clasp](https://github.com/google/clasp)
from `apps-script/` (`.clasp.json` links the project; `.claspignore` uploads only
the `.gs` files and `appsscript.json`): `clasp push`, `clasp create-version "<note>"`,
then `clasp update-deployment <production deployment ID> -V <version>`, which keeps
the `/exec` URL. The full checklist is in
`.github/skills/deploy-apps-script/SKILL.md`. One-time setup: install
`@google/clasp` globally, enable the Apps Script API at
<https://script.google.com/home/usersettings>, and sign in with
`clasp login --creds <desktop OAuth client JSON>`.

Web app requests can't prompt for authorization. After changing the script,
select `testAttachmentUpload` in the editor and click **Run**; approve any
permission prompt. It creates a tiny file in the folder and moves it to Trash.
Without Drive write permission, submissions with attachments fail with a
generic error.

The endpoint checks each Firebase ID token against the configured project.
Every authenticated user may submit logs, but can list or delete only their
own. Per UID, the server permits two submissions per Toronto calendar day and
seven in any rolling 168-hour period, including deleted logs. Multiple accounts
can bypass per-account limits.

New logs use a 24-hour clock and require start and end times in five-minute
increments; the app rounds picked times to the nearest five minutes. The work
date defaults to today and may be up to 14 days in the past (Toronto time).
Future dates, and end times later than now for today's work, are rejected by
both the app and Apps Script. Existing logs keep their original values.

On phones, **Take photo** opens the camera; **Choose files** selects existing
photos or files. iOS Live Photos are uploaded as still images. Uploads are
saved in a subfolder of the Drive folder named for the work year (for example
`2026`), created automatically. Drive file
names start with the Toronto upload time, the first 8 characters of the log
ID, and a sequence number, for example
`2026-12-26_203340_a1b2c3d4_1_image.jpg`.

Logs are appended to a sheet named for the work year. The coordinator manages
payment and moderation in the private sheet's Status column: blank is unpaid
(legacy `ACTIVE` also counts as unpaid), `PAID` prevents deletion in the app,
and `SPAM` hides the log from the app. The history shows all unpaid logs plus
the four newest visible logs for work dated within the last 28 Toronto calendar
dates, without duplicates and with newest submissions first.

After updating the script, run `configureExistingYearSheets` once from the
Apps Script editor. It adds the Email header and gray conditional formatting
for `DELETED` rows without changing existing logs. New logs record the email
returned by Firebase, when available. Existing emails are not backfilled, and
emails are not returned to the browser.

Deletion marks a row as `DELETED`; attachments remain in the private Drive
folder. The app displays attachment
names but does not provide downloads. Limit attachments to three per log and
5 MiB per file. Do not make the folder public; avoid sensitive personal data
and test with dummy files before collecting real records.

## Checks

Run `npm test` for the local backend and response tests, and `npm run build`
to check the frontend build. These checks use mocks and do not replace a live
Apps Script, spreadsheet, and Drive test.

## Deployment

`.github/workflows/deploy.yml` tests and builds this project on every push to
`main` (or a manual run), then publishes the legacy site files from the repo
root together with `dist/` (splash page at `/`, Work Log at `/work-log/`, built
files in `/static/`). One-time GitHub setup:

1. **Settings → Pages → Build and deployment → Source:** choose
   **GitHub Actions**.
2. **Settings → Secrets and variables → Actions → Variables:** add
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
   `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, and
   `VITE_APPS_SCRIPT_URL`, using the values from `.env.local`. These values are
   included in the public browser bundle, so use variables rather than secrets.
3. In Firebase **Authentication → Settings → Authorized domains**, add the
   site's domain.

The build fails with a clear error if a variable is missing.
