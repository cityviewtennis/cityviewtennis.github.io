# City View Tennis Club web apps

Small internal apps for City View Tennis Club volunteers, workers and board
members, served by GitHub Pages at `https://go.cityviewtennis.ca`. Live apps:
Work Log, Issue Tracker, Task Tracker, Board Projects (board members only) and
the public "Ask the club" assistant (Firebase AI Logic, `apps/ask/`), all
reached from the splash page, called the Club Hub. Photo Contest, Scorekeeper
Matchmaker and Grand Slam Guess are in pilot. Planned: Tickets & Raffle,
Expense Claims (`/expenses`, reached by URL only, no Hub tile) and Campers
(`/campers`, camp T-shirt sizes).

## Layout
- `apps/`: one Vite project (one `package.json`) that builds every page.
  - `index.html`: splash page with area tabs (Play & fun, Operations, Board)
    and a tile per app; it must not call Apps Script on load (see README "Hub
    layout and counts"); `public/`: icons and logos.
  - `work-log/`, `issues/`, `tasks/`: one folder per app page (`index.html`, `src/`).
  - `shared/`: code used by every app (Firebase setup, sign-in and profile UI in
    `account.js`, file picker in `attachments.js`, backend requests, Toronto
    time and DOM helpers, styles).
  - `apps-script/`: the single Apps Script backend for all apps. `Shared.gs`
    handles requests and sign-in; each app has its own `.gs` file.
  - Add a new app as `apps/<app>/index.html`, list it in `vite.config.js`, and
    add a tile for it in the right tab of the splash page.
- Repo root: the legacy club site (`assets/`, `images/`, people pages,
  `index-old.html`, `CNAME`), published as is.
- `.github/workflows/deploy.yml`: tests and builds `apps/`, then publishes the
  legacy root files plus `apps/dist` to GitHub Pages.

## Architecture
- Frontend: plain JavaScript with Vite and the Firebase JS SDK. No UI framework.
- Sign-in: Firebase Auth (Google popup and email/password).
- Backend: an Apps Script web app (Execute as: me, access: Anyone). The frontend
  POSTs JSON with `Content-Type: text/plain` to avoid a CORS preflight, sending
  the Firebase ID token; the backend verifies it.
- Data: one private Google Sheet per app with one tab per year; uploads go to a
  private Drive folder as `<App>/<year>/Photos` (images) or `<App>/<year>/Files`,
  named with the record number (`WL-2027-00012`, `ISS-2027-00012`).
- Admins: the owner (`OWNER_EMAIL`, default `cityviewtennis@gmail.com`), plus
  the admins the owner adds on the Task Tracker Team screen (the `Team` tab of
  the Task Tracker sheet), plus optional `ADMIN_EMAILS`. Read admins through
  `config.adminEmails`/`isAdmin_`; it loads the Team tab lazily and caches it.
- All dates and times use the `America/Toronto` time zone.
- Firebase project `cvtc-apps` is on the Blaze plan. Its Cloud Storage bucket
  `gs://cvtc-apps.firebasestorage.app` (created in production mode, so locked
  until rules are written) is reserved for the planned Photo Contest app; the
  other apps keep their uploads in Drive.

## Commands
Node and npm live in WSL (Ubuntu) through nvm; the system Node is too old.
From Windows, run them like this:

```sh
wsl.exe -d Ubuntu -- bash -c 'source ~/.nvm/nvm.sh && cd ~/go/cityviewtennis.github.io/apps && npm test'
```

- `npm test`: `node:test` tests for frontend helpers and the Apps Script backend.
- `npm run build`: production build into `apps/dist`.
- `npm run dev`: dev server on `http://localhost:5234` (strict port); the splash
  page is at `/` and each app at `/<app>/`, matching the live site.
- Local settings are in `apps/.env.local` (git-ignored; see `.env.example`).

## Conventions
- Make small, incremental changes; keep `npm test` and `npm run build` passing.
- Add focused tests for every new backend rule or frontend helper.
- Enforce validation rules on the server; the client mirrors them only for UX.
- UI is mobile-first: cards, club green `#0b5d14`, large touch targets, native
  date/time/file inputs.
- Show users generic error messages; log details with `console.error`.
- Never commit secrets. The `VITE_*` values are public client settings, stored
  as GitHub repository variables, not secrets.

## Git and deployment
- Work on the `webapps` branch. To release: confirm `origin/main` is an ancestor
  of `HEAD`, then `git push origin webapps webapps:main`. Pushing `main` runs the
  Pages deployment.
- Changes under `apps-script/` are not deployed by GitHub Actions; publish them
  with the `deploy-apps-script` skill (clasp).
- Commit messages: short imperative summary line.
