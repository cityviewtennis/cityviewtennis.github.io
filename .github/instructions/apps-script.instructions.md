---
applyTo: "**/apps-script/**"
---

# Apps Script backend

- Code runs on Google's V8 Apps Script runtime: no npm packages, no `import` or
  `require`, no `fetch` (use `UrlFetchApp`). All `.gs` files share one global
  scope, so every top-level name must be unique across files.
- Private helpers end with `_` (for example `textCell_`); they are hidden from the
  editor's Run menu and from `google.script.run`.
- `doPost` is the only web entry point and returns JSON with `ok: true` or
  `ok: false` plus `error`. Throw `UserError` for messages that are safe to show
  users (validation, limits); any other error returns a generic message, and its
  details go to `console.error` (visible in the Executions log).
- Verify the Firebase ID token on every request before reading or writing data.
- Configuration comes from Script properties (`SPREADSHEET_ID`,
  `DRIVE_FOLDER_ID`, `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`); never hard-code
  IDs or keys.
- Write user text to the sheet through `textCell_` to prevent formula injection.
- Wrap reads and writes that must be consistent in `LockService.getScriptLock()`.
- Sheet status values: blank (or legacy `ACTIVE`) means unpaid; `PAID`, `SPAM`
  and `DELETED` are set by staff. Keep the column order in `HEADERS`; add new
  columns at the end only.
- Web-app requests cannot show an authorization prompt. When code starts using
  a new Google service or scope, tell the user to run a function such as
  `testAttachmentUpload` in the editor once to authorize, then redeploy.
- Redeploy with the `deploy-apps-script` skill (clasp), which updates the
  existing production deployment so the `/exec` URL stays the same; never create
  a new deployment.

## Tests
- Tests load `Code.gs` into a `node:vm` context with mocked Apps Script services:
  `Code.test.js` covers `doPost`, auth and configuration; `WorkLog.test.js`
  covers log rules, sheets and Drive. Extend the mocks when code uses a new
  service method.
- In `WorkLog.test.js` the mock clock defaults to `2027-01-03T17:00Z` (noon in
  Toronto); change it with `setTime`.
