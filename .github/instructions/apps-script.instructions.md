---
applyTo: "**/apps-script/**"
---

# Apps Script backend

- Code runs on Google's V8 Apps Script runtime: no npm packages, no `import` or
  `require`, no `fetch` (use `UrlFetchApp`). All `.gs` files share one global
  scope, so every top-level name must be unique across files. Files load in
  name order, so top-level code must not use constants from another file; refer
  to them only inside functions.
- `Shared.gs` holds `doPost`, sign-in checks and helpers used by every app. Each
  app has its own file (for example `WorkLog.gs`) with a `<app>Actions_()`
  function returning its action handlers; register it in `actions_()` in
  `Shared.gs`. A handler receives `(request, { user, config })` and returns the
  extra response fields.
- Private helpers end with `_` (for example `textCell_`); they are hidden from the
  editor's Run menu and from `google.script.run`.
- `doPost` is the only web entry point and returns JSON with `ok: true` or
  `ok: false` plus `error`. Throw `UserError` for messages that are safe to show
  users (validation, limits); any other error returns a generic message, and its
  details go to `console.error` (visible in the Executions log).
- Verify the Firebase ID token on every request before reading or writing data.
- Configuration comes from Script properties (`SPREADSHEET_ID`,
  `DRIVE_FOLDER_ID`, `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, optional
  `ISSUES_SPREADSHEET_ID`, `TASKS_SPREADSHEET_ID`, `OWNER_EMAIL`,
  `ADMIN_EMAILS` and `MEMBERSHIP_EMAIL`), read in `loadConfig_`; never hard-code IDs or keys.
- Admin checks and assignee matching use `verifiedEmail_` (Firebase
  `emailVerified`), never an unverified email.
- Write user text to the sheet through `textCell_` (or `sheetValues_` for whole
  rows) to prevent formula injection.
- Wrap reads and writes that must be consistent in `LockService.getScriptLock()`;
  send email (`sendEmail_`) after releasing the lock.
- Send every email through `sendEmail_` with a plain-text `body`; it adds the
  club sender name and the branded HTML version (`emailHtml_` in `Email.gs`).
- Record numbers come from `recordNumber_` and uploads from `saveAttachments_`
  in `Shared.gs`.
- Work Log status values: blank (or legacy `ACTIVE`) means unpaid; `PAID`, `SPAM`
  and `DELETED` are set by staff. Read and write cells through the named column
  maps (`LOG`, `ISSUE`) rather than numeric positions. Once a sheet holds real
  rows, add new columns at the end only; moving columns requires an empty sheet.
- Issue statuses: OPEN → ASSIGNED (admin) → RESOLVED (assignee) → COMPLETE
  (admin); admins can close at any time, which moves the row to `<year> Closed`.
- Web-app requests cannot show an authorization prompt. When code starts using
  a new Google service or scope, tell the user to run a function such as
  `testAttachmentUpload` in the editor once to authorize, then redeploy.
- Redeploy with the `deploy-apps-script` skill (clasp), which updates the
  existing production deployment so the `/exec` URL stays the same; never create
  a new deployment.

## Tests
- Tests load every `.gs` file into one `node:vm` context through
  `load-apps-script.js`, with mocked Apps Script services: `Code.test.js` covers
  `doPost`, auth and configuration; `WorkLog.test.js` covers log rules, sheets
  and Drive. Extend the mocks when code uses a new service method.
- In `WorkLog.test.js` the mock clock defaults to `2027-01-03T17:00Z` (noon in
  Toronto); change it with `setTime`.
