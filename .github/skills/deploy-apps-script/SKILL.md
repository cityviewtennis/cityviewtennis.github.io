---
name: deploy-apps-script
description: Push and deploy the Apps Script backend (shared by all club apps) with clasp. Use when asked to deploy, publish or release the backend, or to make backend changes under apps/apps-script live.
---

# Deploy the Apps Script backend

The backend lives in `apps/apps-script/` and is linked to the Apps Script
project by `.clasp.json`. `.claspignore` limits uploads to the `.gs` files and
`appsscript.json`. GitHub Actions does not deploy it.

- Production deployment ID (the `/exec` URL used by the frontend):
  `AKfycbzsEMOzOBpQ6-bhQoHPa1NYHQzuWFcC7j8Zcjc7f7BBnYxzQ4EBJURFSXtLxsDeQTo1`
- Never run `clasp create-deployment`, `clasp delete-deployment` or
  `clasp update-deployment` with any other ID. A new deployment gets a new URL
  that the frontend does not use. The `@HEAD` deployment is the editor's test
  deployment; leave it alone.

Run every command in WSL, from `apps/apps-script`, after
`source ~/.nvm/nvm.sh`. From Windows, pipe the commands to
`wsl.exe -d Ubuntu -- bash -s` with LF line endings.

## Steps

1. Check sign-in: `clasp show-authorized-user`. If not signed in, stop and ask
   the user to run `clasp login --creds ~/.config/clasp/client_secret.json` in
   their own terminal; it needs a browser.
2. From `apps/`, run `npm test`; stop if anything fails.
3. Make sure the backend changes are committed (`git status --short`), so the
   version description can name the commit.
4. Run `clasp show-file-status`. "Tracked files" must list only
   `appsscript.json` and `.gs` files (`Shared.gs`, `WorkLog.gs`, ...), never
   test or `.js` files.
5. Run `clasp push`. If it asks to overwrite the manifest, stop and show the
   user the `appsscript.json` change; continue with `clasp push --force` only
   after they agree.
6. Create a version: `clasp create-version "<short sha> <commit summary>"`.
   Note the version number it prints.
7. Point production at it:
   `clasp update-deployment AKfycbzsEMOzOBpQ6-bhQoHPa1NYHQzuWFcC7j8Zcjc7f7BBnYxzQ4EBJURFSXtLxsDeQTo1 -V <number> -d "<same description>"`
8. Verify with `clasp list-deployments`: the production ID must show
   `@<number>`.
9. Tell the user what was deployed, and ask them to try the change in the app.
   Failures appear in the Apps Script editor under Executions.

## New Google services or scopes

Web-app requests cannot show an authorization prompt. If the change uses a new
Google service (for example `GmailApp`) or adds scopes to `appsscript.json`,
ask the user to open the editor (`clasp open-script`) and run a function that
uses the service once (such as `testAttachmentUpload`) to authorize it before
step 6.
