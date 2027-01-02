# City View Tennis Club apps

One Vite project for the club's web apps: the splash page, called the Club Hub (`index.html`), Work
Log (`work-log/`) and Issue Tracker (`issues/`), with shared code in `shared/`
and the Apps Script backend in `apps-script/`.

## Local setup

Use a Node.js version supported by the installed Vite release. Run `npm ci` in
this directory, copy `.env.example` to `.env.local`, and fill in the Firebase
web configuration and the Apps Script web app's `/exec` URL. Start the dev
server with `npm run dev`: the splash page is at http://localhost:5234/, Work
Log at http://localhost:5234/work-log/ and Issue Tracker at
http://localhost:5234/issues/. Port 5234 must be free.

Enable the desired sign-in providers in Firebase Authentication and authorize
`localhost`. Web configuration values are exposed to the browser; never put
service-account keys or other secrets in Vite environment variables.

## Apps Script

Create a private spreadsheet and Drive folder. In the Apps Script project,
set the following Script Properties:

- `SPREADSHEET_ID` (Work Log)
- `DRIVE_FOLDER_ID` (uploads for every app)
- `FIREBASE_API_KEY`
- `FIREBASE_PROJECT_ID`
- `ISSUES_SPREADSHEET_ID` (Issue Tracker; until it is set, only the Issue
  Tracker reports "not set up yet")
- `TASKS_SPREADSHEET_ID` (Task Tracker and its **Team** tab of admins and
  frequent helpers)
- `BOARD_SPREADSHEET_ID` (Board Projects and its **Board** tab of members;
  until it is set, nobody is a board member)
- `OWNER_EMAIL` (optional; defaults to `cityviewtennis@gmail.com`; the owner is
  always an admin and is the only one who can add or remove admins). The word
  "owner" stays in code and docs only: the apps call this account "the club
  account" (or "the club" in messages to others), and Board Projects calls an
  item's owner its "lead".
- `ADMIN_EMAILS` (optional, comma-separated extra admins that can't be removed
  in the app)
- `MEMBERSHIP_EMAIL` (optional, default `admin@cityviewtennis.ca`): where
  "add me to the mailing list" requests from non-members go

Deploy it as a web app, executing as the owner and allowing access to anyone
(these settings are in `apps-script/appsscript.json`). The owner must authorize
the requested Google permissions. Sign in to the local app and submit a dummy log to
check the connection.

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
A verified token is remembered in the script cache (keyed by a hash of the
token) until it expires, at most an hour, so a user's later requests skip the
Firebase lookup. A disabled or revoked account therefore keeps working until
its current token expires.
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
saved under the configured Drive folder in `Work Log/<work year>/Photos` (images)
or `Work Log/<work year>/Files` (anything else); the folders are created
automatically. File names start with the log number and the Toronto upload
time, for example `WL-2026-00001_2026-12-26_203340_image.jpg`; when several
files are uploaded together, a sequence number follows the time (`_1`, `_2`).

Photos are shrunk in the browser before upload (`shared/attachments.js`): to
at most 2400 pixels on the long side in the Issue Tracker, where detail helps
show the problem, and 1600 pixels in the Task Tracker and Work Log, saved as
JPEG. Phone photos up to 40 MB can be picked; other files must be 5 MB or less.
A photo the browser can't read (for example HEIC on some desktops) is sent
unchanged. Each photo also gets a 160 x 160 centre-cropped JPEG preview (a data
URL under 14,000 characters). Drive files are private, so the apps can't show
them; instead previews are stored in a **Thumbnails** tab of each app's
spreadsheet (Record No., Thumbnails (JSON), one row per record) and returned
with the lists, where each card shows them at 72 pixels. Keeping them out of the
record rows keeps the sheets every request reads small.

After a save, the apps show the record the server returned instead of reloading
the list; reloading the page always fetches the full list.

Each new log gets a number such as `WL-2026-00001` in the **Log No.** column.
Numbers restart at 00001 for each work year and continue from the highest
number in that year's sheet. Logs created before numbering have no number.

Logs are appended to a sheet named for the work year. The coordinator manages
payment and moderation in the private sheet's Status column: blank is unpaid
(legacy `ACTIVE` also counts as unpaid), `PAID` prevents deletion in the app,
and `SPAM` hides the log from the app. The history shows all unpaid paid-hour
logs plus
the four newest visible logs for work dated within the last 28 Toronto calendar
dates, without duplicates and with newest submissions first.

The verified club owner can open **Unpaid work by user** in Work Log to
review all unpaid paid-hour logs across years, grouped by account with total
minutes. Expand a group to see each log's date, start time, minutes, and the
first 60 characters of its description. After paying someone, use **Mark all
as paid** on their group and confirm. This updates only that account's listed
logs; it does not send money.
If the unpaid list changes before confirmation, review the refreshed list and
try again. Other admins cannot use this view.

After updating the script, run `configureExistingYearSheets` once from the
Apps Script editor. Year tabs that have no logs yet get the current header row
(Log ID, User UID, Display Name, Email, Work Date, Start Time, End Time,
Minutes, Description, Log No., Supervisor, …, Attachments (JSON), Hour Type,
Related To); the same happens automatically on the next submission. Tabs from
before Hour Type and Related To were added get those two headers even when they
hold logs, because the new columns are at the end. A tab that
still holds logs in an older column layout is left unchanged and reports
"unexpected headers". It also keeps one gray conditional-formatting rule for
`DELETED` rows. New logs record the email returned by Firebase, when available;
emails appear only in the owner's unpaid work view. Attachments (JSON) lists each file's
name before its Drive ID.

Each log is **paid** or **volunteer** hours (a switch, paid by default), saved
in **Hour Type** as `PAID` or `VOLUNTEER`; blank (older logs) means paid.
Volunteer logs never wait for payment: they aren't listed as unpaid in the
history or counted on the hub dashboard. When the user has pending issues
(reported or assigned to them) or open tasks assigned to them, the form lists
each with a switch under "This work log is related to:", showing its number and
the first 30 characters of the description or title. Chosen numbers are saved
in **Related To**, comma-separated; the server checks they are still the
user's open items.

Deletion marks a row as `DELETED`; attachments remain in the private Drive
folder. The app displays attachment
names and photo previews but does not provide downloads. Limit attachments to three per log and
5 MiB per file after resizing. Do not make the folder public; avoid sensitive personal data
and test with dummy files before collecting real records.

## Issue Tracker

Anyone signed in can report an issue: **Reported on** (date and time, default
now, up to 14 days back, never in the future), a description and up to three
photos or files. Each reporter may submit 5 issues per Toronto day and 10 in
any rolling 28 days, closed issues included. Issues get numbers such as
`ISS-2027-00012` per reported year; uploads go to
`Issue Tracker/<year>/Photos` or `Files`, named with the issue number.

The issue spreadsheet gets a tab per year (`2027`) for open issues, a
`2027 Closed` tab, and an `Assignees` tab listing previously assigned emails for
quick picking. Statuses:

- **OPEN** when reported.
- **ASSIGNED**: an admin types (or picks) an assignee email; the assignee is
  emailed. Reassigning is allowed until the issue is complete.
- **RESOLVED**: the assignee (signed in with that verified email) or an admin
  enters **Resolved on** (default now, not before the report, not in the
  future). The reporter is emailed and admins are copied.
- **COMPLETE**: an admin confirms a resolved issue.
- **CLOSED**: an admin can close an issue at any status; the row moves to the
  year's Closed tab and the reporter is emailed.

Reporters see their own open issues, assignees see issues assigned to them, and
admins see every open issue, newest first. Admins are the owner, the admins on
the Task Tracker **Team** list and any `ADMIN_EMAILS`, matched by verified
sign-in email. Gmail addresses are compared the way Gmail delivers them,
ignoring dots and any `+tag` in the name (`first.last@gmail.com` matches
`firstlast@gmail.com`); this applies to admins, the owner, the Team list and
issue or task assignees. Only verified reporter emails are stored and notified
(Google sign-in emails are verified; Microsoft ones may not be; email/password
accounts are not until the user verifies, so those
reporters aren't emailed). Emails are sent from the script owner's account with
`MailApp`; run `testEmailPermission` once in the editor to grant the permission
(it sends nothing). If an email fails, the change is kept and the app says the
notification could not be sent.

Every email goes through `sendEmail_`, which sends it as "City View Tennis Club"
with a branded HTML version (logo from `https://go.cityviewtennis.ca/logo-96.png`,
club-green band, footer) built by `emailHtml_` in `Email.gs` from the plain-text
body; the plain text stays as the fallback. Blank lines separate paragraphs,
short `Label: value` lines get a bold label, and URLs and email addresses become
links. Run `testEmailTemplate` in the editor to email yourself a sample. The
Firebase email-verification message can't use this template: Firebase lets you
change only its sender name, reply-to and subject (Authentication > Templates).

## Photo Contest (pilot in progress)

`/photo-contest/` is the Stage 1 pilot: members upload photos, see their own
photos, change the retention choice or withdraw them, and photo admins review
them. Every signed-in user sees an **Approved photos** grid, rates other
members' photos, and sees the published **Winners**. Photo admins see the
**Standings** and publish each month's winners.

Unlike the other apps, photos don't go through Apps Script. The page talks to
Firebase directly (project `cvtc-apps`, both in `us-east1`), and the security
rules in `firestore.rules` and `storage.rules` enforce access:

- Firestore `photos/{id}`: `uid`, `name`, `title`, `month` (Toronto `YYYY-MM`),
  `retention` (`contest`, `season`, `winner`, `archive`), `status`
  (`pending`, then `approved`, `hidden` or `rejected`; uploaders may set
  `withdrawn`), `createdAt`, `updatedAt`. Uploaders and photo admins can read a
  record; any verified signed-in user can read approved ones.
- Firestore `uploadCounts/{uid}_{month}`: each new photo must take the next
  slot in the same batch, which caps uploads at 30 per Toronto month.
- Storage `photos/{uid}/{id}/original` (private to the uploader and photo admins)
  and `display.jpg`, a copy redrawn in the browser at up to 2048 px, which
  drops EXIF data such as the location. Signed-in users can read the display
  copy once the photo is approved. Files are uploaded before the record and
  can't be replaced once it exists.
- Photo admins are the owner (`cityviewtennis@gmail.com`, hard-coded in both
  rules files) plus the emails in Firestore `photoAdmins/{email}` (lower-case
  email as the ID). Only the owner adds or removes them, on the page's
  **Photo admins** card.
- Rejecting records `rejectedBy` (the admin's lower-case email), `rejectedAt`
  and an empty `restoreVotes`. A rejected photo comes back only when two
  different admins agree: one adds their email to `restoreVotes` (and may take
  it back), then another approves, adding theirs. The rejecting admin can be
  either one.
- Firestore `ratings/{uid}_{photoId}`: `stars` (1 to 5) and an optional
  `comment`, private to the reviewer and photo admins. Each save must also update
  `ratingCounts/{uid}_{month}` in the same batch, which caps a reviewer at 5
  photos per contest month, at most 2 without a comment. Reviewers can't rate
  their own photos and can change a rating until the deadline: noon on the
  6th of the next month, Toronto time (the rules work out daylight time from
  the date, since they can't use time zones).
- Firestore `results/{month}`: the top 6 by average stars (ties broken by more
  ratings, then by an admin's "Move up"). Only photo admins publish, after the
  deadline; publishing again replaces it. Any verified user can read results.
- Withdrawing deletes both files. A daily Apps Script trigger
  (`cleanUpPhotos` in `apps-script/PhotoContest.gs`) deletes files the
  retention choice no longer covers: `contest` 30 days after rating closes,
  `season` on November 30 (December photos count toward the next season, and
  never before the contest ends), `winner` with `contest` unless the photo is
  among that month's published winners (it waits for publishing), and rejected
  photos 30 days after rejection. It keeps the record, with `status: removed`
  (rejected and withdrawn ones keep their status) and `removedAt`, so published
  winners and ratings still make sense. It calls Firestore and Storage with the
  owner's Google access (scopes listed in `appsscript.json`), which security
  rules don't limit. Run `previewPhotoCleanup` in the editor to see what the
  next run would remove, and `installPhotoCleanupTrigger` once to schedule it.
- A second daily trigger (`sendPhotoReviewReminder`, around 8am) emails the
  owner and every photo admin while photos are pending, hidden, or rejected
  with a restore vote waiting for a second admin; it sends nothing otherwise.
  Run `installPhotoReviewReminderTrigger` once in the editor to schedule it.

Rules commands (run from `apps/`; they need the Firebase CLI, `npm install -g
firebase-tools`, signed in with `firebase login`):

- `npm run test:rules`: rules tests in `photo-contest/rules.test.js` and
  `scorekeeper/rules.test.js` against the Firestore and Storage emulators (needs Java 25 or later).
- `npm run deploy:rules`: deploys both rules files. GitHub Actions doesn't.

The bucket allows browser downloads (CORS `GET`) only from the live site and
`localhost:5234`/`7234`. The Storage service account has the
`firebaserules.firestoreServiceAgent` role so Storage rules can read Firestore.

Uploads are limited to members of the `cityviewmembers@googlegroups.com`
Google Group, whatever their email subscription setting. `isClubMember_` in
`Shared.gs` (also used by Scorekeeper) checks the signed-in user's verified email with `GroupsApp`
`hasUser` and caches the answer per account (6 hours for members, 10 minutes
for others), because Groups reads are rate-limited. Avoid listing the whole
group with `getUsers`. The script owner must be in the group; run
`testMembersGroup` once in the editor to grant the Groups permission.

The page shows the upload button only after a lazy
`checkPhotoMember` call, made after the page loads, returns `member: true`.
Upload actions skip the membership check: photos stay hidden until approved,
so this check is a convenience, not a security gate. When `member` is false,
the page (like Scorekeeper's umpire card) shows the shared form from
`shared/membership-request.js`: a collapsed "Ask the club to add this email"
section with optional order number, primary account and "also known as" fields.
`requestClubMembership` (`Email.gs`) emails `MEMBERSHIP_EMAIL` from the script
owner's account, with the user's verified email as reply-to and cc, and allows
one request per account every 6 hours. A "no" is cached for 10 minutes, so a
newly added email shows after a reload within that time.

## Scorekeeper (pilot)

`/scorekeeper/` is a live scoreboard. Anyone signed in with a verified email
sees the day's matches and follows a score live, unless the umpire makes the
match private; members (the City View Members group, checked by
`isClubMember_`) claim a court and umpire.

- Claims: courts 1 to 5, starting on the hour from 7am to 10pm, for 1 or 2
  hours, today only, and at most 2 hours a day per member (checked and committed
  under the script lock, so claims made at the same moment can't exceed it;
  only the backend sets a match's umpire and hours). The owner can claim any
  day up to 60 days ahead, for up to 4 hours, and on a match can change the
  umpire's email or the hours, or delete it. The umpire can give the court back
  until the first point.
- Claims go through Apps Script (`Scorekeeper.gs`: `checkScoreUmpire`,
  `claimCourt`, `releaseCourt`, `changeCourtClaim`), which writes Firestore with
  the owner's Google access. Each claimed hour is a `scoreSlots/{date}_{court}_{HH}`
  document created with an "exists: false" precondition in the same commit as
  the match, so two claims can't overlap. Signed-in users can read slots (court
  and match ID only), so private matches still show as taken; nobody writes them
  directly.
- Firestore `scoreMatches/{id}`: the claim (`date`, `court`, `startHour`,
  `hours`, `startsAt`, `endsAt`, `umpireEmail`, `umpireName`), the setup
  (`sideA`, `sideB`, `format` of `bo3`, `bo3mtb`, `one` or `pro8`, `noAd`,
  `balls` of `none`, `7-9` or `9-11`, `firstServer`), `private`, `emailTo`
  (any of `umpire`, `A`, `B`), `resultEmail` (`queued` or `sent`, set only by
  the backend), `status` (`scheduled`, `live`, `finished`), `points` (a string
  of `A`/`B`, one letter per point) with `pointCount`, an optional break
  `timer`, and timestamps. Viewers need one listener; the score is worked out
  in the browser (`scorekeeper/src/score.js`).
- Player emails (optional, up to 2 a side, separated by spaces, commas,
  semicolons, colons or slashes) are in `scoreMatches/{id}/people/contacts`
  (`emailsA`, `emailsB`). Only the umpire writes them; only the umpire, those
  players and the club account read them.
- Private matches: only the umpire, the players (by their emails) and the club
  account can read the match and its points. The day's list queries
  `private == false` plus the umpire's own matches, and shows other private
  matches as "Private match" from their slots. The rules check
  `private == false` rather than `get('private', false)`, which lets list
  queries through for every document.
- The umpire's Match settings (collapsed, below the score pad so they aren't
  tapped by mistake) fix names and player emails, change who serves first until
  the first point, switch privacy and pick who gets the result email.
- Result email: when a match ends, the umpire's page calls `queueMatchResult`.
  `sendScoreResults` runs every 5 minutes and, about 10 minutes after the
  match ended (time to undo a mis-tapped last point), emails each picked person
  once (the umpire may also be a player) a scoreboard-style result. If play has
  resumed, nothing is sent; a match's result is emailed only once, even if it's
  finished again after an undo. The backend scores matches with `ScoreRules.gs`, a
  copy of `scorekeeper/src/score.js` made by `npm run sync-score` (a test checks
  they match). Run `installScoreResultTrigger` once from the Apps Script editor
  to schedule it; it also marks matches from before the private switch as public.
- Each point is also recorded as `scoreMatches/{id}/points/{n}` (`winner`,
  `at`, `by`) in the same batch; undo deletes the last one. The rules allow only
  the umpire (exact sign-in email, lower case) to change a match, from an hour
  before the claim until 3 hours after it ends, one point at a time, and lock
  the format once play starts.
- The board shows sets, games and points, the server, game, break, set and
  match points, change of ends, ball changes and break timers (90 seconds at
  changeovers, 2 minutes between sets). Full screen and zoom suit a tablet or a
  TV; the screen stays awake while a match is open.
- Stage 2 (planned, in this order): a point-by-point history viewer;
  Scorekeeper admins with similar privileges to the club account; a
  members-only chat during a match (not replayable); and photos and videos
  members attach during a match, which only its players can view or share.

## Matchmaker (pilot)

`/matchmaker/` is a blind box for finding someone new to play with. Unlike the
ladder, offers and chats are anonymous until both sides press **Release**.

- Members only (`isClubMember_`, or the club account). On first use the page
  shows the steps, the rules and a warning that abuse can lead to suspension of
  membership; the member ticks "I agree" (remembered on the device).
  `joinMatchmaker` then writes `mmMembers/{uid}` (`verifiedUntil` a day ahead),
  which the rules check, on every visit.
- Offers (`mmCreateOffer`): 1 to 5 start times on the hour, 7am to 10pm
  Toronto time, within 73 hours; own level and wanted range (1.0 to 4.0 in
  halves); singles, doubles or either; looking for anyone, female or male (then
  the offer shows the poster's gender and responders must confirm they match);
  a note up to 200 characters. Each offer gets a random nickname such as
  "Blue Lob 27". At most 2 open offers each. An offer leaves the list after its
  last time, or when its owner marks it matched or closes it (`mmCloseOffer`).
- Chats (`mmStartChat`, up to 20 new a day): messages go straight to Firestore
  in one batch (the message, `mmAccess.lastSentAt` and the thread's
  `lastMessageAt`/`lastFrom`), which the rules keep to 500 characters, 3
  seconds apart, until the offer's last time. Emails, links and phone numbers
  are blocked (the same pattern in `Matchmaker.gs`, `firestore.rules` and
  `matchmaker/src/offers.js`; a test checks they match) until both release.
- Release (`mmRelease`) needs a display name. When both sides have released,
  the thread's `revealed` holds both names and emails and both get an email
  with a CourtReserve link. Either side can close a chat (`mmCloseChat`) or
  report it (`mmReport`, emailed to `config.membershipEmail` with both emails
  and the messages, 5 a day). The club account suspends or restores members in
  Club controls (`mmSuspend`), which also closes their open offers.
- Privacy: names, emails and even Firebase user IDs (the Photo Contest shows
  them beside names) are only in backend-only collections: `mmOwners/{offerId}`,
  `mmPeople/{threadId}` and `mmSuspended/{id}`. Members read `mmOffers`, their
  own `mmMyOffers` and `mmAccess` (role `A` posted the offer, `B` responded),
  and the `mmThreads` (with `messages`) they take part in.
- `matchmakerTick` runs every 5 minutes: it emails about unanswered messages
  (once the chat has been quiet for 5 minutes, at most hourly per chat and
  side) and deletes offers and chats 7 days after their last time. Run
  `installMatchmakerTrigger` once from the Apps Script editor.
- No match: the steps, the empty offer list and a card below the tabs tell
  members to get involved in the club's social events, coaching programs and
  round robins (linked to the website's What to Do page).

## Grand Slam Guess (pilot)

`/grand-slam/` lets members predict the women's and men's singles finals of
each Grand Slam. Members only (`joinGrandSlam` checks the members group and
writes `gsMembers/{uid}`, `verifiedUntil` a day ahead, which the rules check).

- The club account runs it from **Club controls**: off-season, save the four
  Slams' final dates (`gsSlams/{year}-{ao|rg|wim|uso}`); when the top 16 or top
  8 are known, add the players (one per line, 8 to 16 per draw), a prize and
  the closing time (Toronto), then **Release the round**. Releasing can email
  the members list once (`gsAnnounce`, from `cityviewtennis@gmail.com`; the
  Google Group must accept posts from it).
- While a round is open, the page and the Club Hub show an orange **Ongoing**
  sign. Members pick both finalists, the champion and the score (women 2:0 or
  2:1, men 3:0, 3:1 or 3:2) for one or both draws, and can change them until
  the closing time, which the rules enforce. Guesses
  (`gsGuesses/{slamId}_{uid}`) are private: each member reads only their own,
  and only the club account lists them.
- After the finals the club account enters the results and publishes: the page
  scores every guess (`grand-slam/src/slams.js`) and writes the leaderboard into
  the Slam. Per draw: 1 point for each right finalist, 1 for the champion, and
  for the exact score 1 point if both finalists are right, ? if one is. Up to 8
  points a Slam; a prize tie goes to the earliest final entry. The season table
  adds up the year's Slams. Leaderboard rows carry a hash of the user ID
  (`pid`), never the ID itself.
- The club account's page keeps `gsStatus/current` (public) in step with the
  round on now, for the Hub badge.

## Task Tracker

`/tasks/` is being built in steps. Step 1 is the **Team** screen:

- The owner (`OWNER_EMAIL`, default `cityviewtennis@gmail.com`) adds or
  removes **admins**, at most 8 including the owner and `ADMIN_EMAILS`.
  Admins are shared with the Issue Tracker, where only admins can assign issues.
- Any admin adds or removes **frequent helpers**: volunteers and student
  helpers offered first when assigning tasks and issues (the Issue Tracker's
  assignee suggestions list them before recent assignees).
- The list is the `Team` tab of the Task Tracker spreadsheet (Email, Role
  `ADMIN` or `HELPER`, Name, Added By, Added At). The owner may edit it by hand;
  the backend caches it for up to 10 minutes, and changes made in the app apply
  at once. If the tab is unreadable, only the owner and `ADMIN_EMAILS` remain
  admins.

### Tasks

Tasks are stored in a tab per year (`2027`) of the Task Tracker sheet, created
with the first task of the year. Admins see a **New task** form and **All
tasks**, newest first, with subtasks under their main task.

- Numbers: `TT-yyyy-00001-00` for a main task, `-01`, `-02` ? for its
  subtasks (one level, up to 99). Subtasks are added with **Add subtask** or
  by picking a main task under "Belongs to"; the main task's assignee may also
  add subtasks (from "My tasks" in step 3).
- Fields: title, Task details, linked issues (only Open or Assigned issues,
  shown as the number and the first 30 characters; links already on a task are
  kept even after the issue moves on), an optional assignee (a frequent helper
  or any email), estimated start date with an optional time, estimated
  complete date, and up to 3 photos or files saved to
  `Task Tracker/<year>/Photos` or `Files`.
- Status: blank (pending), `STARTED`, `COMPLETED` or `CANCELLED`. Admins can
  edit or cancel open tasks; cancelling a main task also cancels its
  unfinished subtasks.
- Columns: Task No., Task ID, Status, Title, Task Details, Linked Issues,
  Assignee Email, Est. Start Date, Est. Start Time, Est. Complete Date,
  Created By, Created At, Updated At, Started At, Completed At, Cancelled At,
  Internal Notes, Public Notes, Attachments (JSON).

### Assignees

- The assignee is emailed when a task is created with them or reassigned to
  them (not when admins assign themselves). The email asks them to sign in
  with that address.
- **My tasks** lists the signed-in person's tasks, plus every subtask of a
  main task assigned to them. The main task's assignee can add subtasks; a
  blank assignee means they take it on themselves.
- **Start** sets the status to `STARTED`. **Mark complete** needs internal
  notes (kept in the Task Tracker) and takes optional public notes. A main task
  can be completed only after its subtasks are completed or cancelled.
- Public notes are copied, with the task number, to the **Task Notes** tab of
  the Issue Tracker sheet (Issue No., Task No., Public Notes, Completed By,
  Completed At) for each linked issue, and shown on that issue's card to its
  reporter. The issue's status doesn't change.

### Notes

Anyone who can see a task can add notes to it, also after it is completed or
cancelled. Notes are listed under the task, oldest first, with the author's
display name and time. They are stored in a **Notes** tab of the Task Tracker
sheet (Record No., Note, Author Email, Author Name, Created At) and can't be
edited or deleted in the app (`apps-script/Notes.gs`, `shared/notes.js`, shared
with Board Projects).

### Schedule (Gantt chart)

The **Schedule** card draws the tasks the viewer can see from their estimated
start and complete dates (no backend call of its own). A main task with
subtasks gets a dark summary bar spanning its own dates and its subtasks';
subtasks are indented below it. Bars are coloured by status, open tasks past
their estimated complete date are outlined in red, and a red line marks today.
Completed and cancelled tasks are hidden unless "Show completed and cancelled
tasks" is ticked. The task column stays fixed while the timeline scrolls
sideways, the scale adapts to the date range, and tapping a bar jumps to the
task in the list. The date logic is in `tasks/src/gantt.js`.

## Board Projects

`/board/` is for board members only. The page itself is public (GitHub Pages
can't hide it), but the backend returns nothing to anyone else: they see
"Board members only", and the hub shows the Board tab only to members. Admins of the other apps get no access unless they are on
the board.

- **Members**: the owner (`OWNER_EMAIL`, the club's IT account) can always
  open the board and is the only one who manages the **Board** tab (Email,
  Name, Added By, Added At) in the app. It isn't listed as a member or offered
  as an item owner. Adding a member sends no email. Gmail addresses match with
  or without dots.
- **Items**: projects (`BP-2027-00001-00`) and their tasks (`-01`, `-02`, ...),
  stored in a tab per year of the Board Projects sheet. Every member can create
  and edit everything, including reopening finished items. Fields: title,
  details, owner (a board member), start and due dates, status (Not started,
  In progress, On hold, Done, Cancelled), progress % (Done means 100), what it
  starts after, up to 5 `https://` links, and up to 3 attachments when created
  (saved to `<Drive folder>/Board/<year>/Photos` or `Files`, with photo previews).
- **Emails**: an item's owner is emailed when it is assigned to them, unless
  they assign it themselves.
- **Dependencies** are finish-to-start and can't form a loop. The Gantt chart
  draws an arrow from each dependency; a red dashed arrow and a warning on the
  card mean the item is planned to start on or before its dependency's due date.
- **Notes** work as in the Task Tracker, in the Board Projects sheet's
  **Notes** tab.

## Ask the club

A public assistant that answers questions about the club from its website:
a dialog opened from the **Ask** button in the splash page header (one
answer, then "Ask a follow-up question" opens `/ask/`), and the full chat at `/ask/`. No sign-in.

- **Answers** come from Gemini (`gemini-3.8-flash`) through Firebase AI Logic
  with the Agent Platform Gemini API (formerly Vertex AI) in the `global`
  location (Montréal refused many requests), billed to the
  Blaze plan's Cloud
  billing account. They are requested from the browser
  (`ask/src/assistant.js`); there is no Apps Script part. The instructions
  (`ask/src/prompt.js`) allow answers only from the
  club pages plus the board's clarifications (which win), in short plain
  English, ending with a "Sources:" line that the page turns into links.
  Questions the pages don't cover get info@cityviewtennis.ca and the phone
  number. Answers are rendered as text and only `https://` links, never HTML.
  Court-condition questions point to the webcam on the Bookings page. If Gemini
  briefly refuses before answering (billing eligibility checks or overloaded
  servers), the page retries once.
- **Examples**: four example questions are picked at random from
  `SUGGESTION_POOL` in `ask/src/prompt.js` on each page load.
- **Weekly summary** (`apps-script/Ask.gs`): after showing an answer, the
  published site sends the question to the backend's `logQuestion` action
  without waiting for a reply, so answers aren't slowed down. It is the only
  action that needs no sign-in, so it's capped at 500 questions a day. Each
  question is a row in the **Ask Log** tab of the Work Log spreadsheet (Asked At,
  Question, Answered, Sources); nothing identifies the person. "Answered" means
  the answer cited a club page. Every Monday around 8am, `sendAskSummary`
  emails the owner (`OWNER_EMAIL`) the past week's most asked questions and
  the ones not answered (grouped when they differ only in case, spacing or
  punctuation). Run `installAskSummaryTrigger` once from the Apps Script
  editor to schedule it; it asks for permission to manage triggers. The local
  dev server doesn't log.
- **Club pages**: FAQ, Bookings, Reservation Policies, What to Do (membership fees), Code of Conduct and
  Contact Us, saved as text in `ask/src/club-pages.json` by
  `npm run update-pages` (WordPress REST API). The deploy workflow refreshes
  them before each build and keeps the committed copy if the site is down.
  Membership is password-protected on the website, so fees come from What to Do instead. To
  change the clarifications, edit `CLARIFICATIONS` in `ask/src/prompt.js`.
- **Abuse and cost limits**:
  - Firebase App Check with reCAPTCHA Enterprise (`VITE_RECAPTCHA_SITE_KEY`, a
    public key, also a GitHub repository variable). With enforcement on for
    Firebase AI Logic, requests without a valid token are refused.
  - The Firebase AI Logic per-user rate limit (Google Cloud console > Firebase
    AI Logic API > Quotas, "Generate content requests" per minute per user);
    lower it from the default 100 to about 5.
  - 20 questions a day per browser (`DAILY_QUESTIONS`), questions up to 300
    characters, low thinking and at most 2,000 output tokens (thinking
    included), and only the last 6 exchanges sent back with each follow-up.
  - A budget alert on the billing account (it only emails; it doesn't stop
    charges).
- **Local development**: reCAPTCHA may not run on `localhost` (for example in
  an editor's built-in browser), so the dev server uses
  `VITE_APPCHECK_DEBUG_TOKEN` from `.env.local`. Register that value in the
  Firebase console under App Check > Apps > (web app) > Manage debug tokens.
  Keep it private and never set it on GitHub.

## Hub layout and counts

The splash page (`index.html`, `hub/main.js`) has a sticky header with
**Report an issue** and **Ask** shortcuts, then area tabs: **Play & fun**
(Scorekeeper, Photo Contest, Matchmaker, Grand Slam Guess), **Operations** (Issue Tracker, Task Tracker,
Work Log) and **Board** (Board Projects, board members only). Each app is a
compact tile. The Grand Slam Guess tile shows an **Ongoing** badge while a round
is on, from the public `gsStatus/current` document (a plain Firestore REST read,
not Apps Script). First-time visitors
start on Play & fun; a `#play`, `#operations` or `#board` link opens that tab,
and the page remembers the last tab chosen on the device.

Reloading the page never calls Apps Script or loads the Ask widget:

- **Ask the club** opens in a dialog from the header, and its AI code loads
  only then.
- **Counts** load when someone taps the Operations or Board tab (or **Check
  what's waiting**), one `dashboard` call with `area: 'operations'` or
  `'board'` (`apps-script/Dashboard.gs`; no area returns everything). They are
  kept for 5 minutes in the browser tab (`sessionStorage`), so switching tabs
  or reloading reuses them. A tab restored on reload shows saved counts or the
  **Check what's waiting** button, not a new call.
- **Board tab**: the page remembers on the device (`localStorage`) that the
  signed-in user is a board member, learned from an Operations or Board call,
  or from signing in on the Hub. Signing out forgets it. Board Projects still
  checks membership on the server.

Signed-out visitors see a sign-in box in the Operations tab: **Google** or
**Microsoft** sign in right there (`shared/sign-in.js`, shared with the apps);
**Email** opens the Issue Tracker's email sign-in form (`/issues/#email`).
The counts appear on the app tiles:

- **Pending issues** (Open or Assigned): club-wide for admins, otherwise the
  ones you reported or that are assigned to you. Always shown.
- **Open tasks** (not completed or cancelled): club-wide for admins, otherwise
  the ones assigned to you. Shown only when there are some.
- **Unpaid work logs**, your own, with total hours. Shown only when there are
  some.
- **Open board items** you lead, in the Board tab, when there are some.

When every count in an area loads as zero, the box says you're all caught up.
A sheet that can't be read gives no count rather than failing the rest, and
then the box says some counts couldn't be loaded instead of "all caught up"
(`hub/dashboard.js`).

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

### Sign-in methods

Firebase **Authentication ? Sign-in method** has Google, Microsoft and
Email/Password turned on (`shared/account.js`). Microsoft uses an app
registration in the Azure portal (Microsoft Entra ID, any organization plus
personal accounts) with the redirect URI
`https://cvtc-apps.firebaseapp.com/__/auth/handler`. Its client secret expires
after at most 24 months; create a new one and paste it into Firebase before
then. Firebase links accounts that use the same email: if a Microsoft sign-in
hits an email that already signs in another way, the app asks the user to sign
in that way once and then links Microsoft to the same account.
