# Task: verify drive.file sign-in and Google Picker in real Chrome (Gloss v0.10.2)

These checks can't run headless. Run them in desktop Chrome with Gloss loaded unpacked from `extension/` (extension ID `hddbjjpbllaodagicelkgffdehjnpfcj`), signed in as a Google test user of project `thematic-nature-516506-m0`. Follow `AGENTS.md`: don't change the OAuth audience, publishing status or scope, and don't commit.

If you change any code (beyond temporary debug logging that you remove), bump the version as described in `VERSION.md`. Use a decimal bump for a small fix (0.10.2 → 0.10.3) and a minor bump for a big change (→ 0.11.0). Update all three places in the same change: `VERSION.md` (current version plus a changelog entry), `version` in `extension/manifest.json`, and the `README.md` title. Then run `node --test tests/*.test.mjs` and update `README.md` if user-facing behavior changed.

Open the service-worker console from `chrome://extensions` → Gloss → "service worker". Record every `🔴`/`🟠` log line and every Google error page.

## A. The Picker inside the OAuth flow (highest risk)

`extension/drive.js` `authorize()` opens the Google Picker through the OAuth URL, using `trigger_onepick=true`, `prompt=consent`, `file_ids`, `allow_folder_selection`, `mimetypes`, and reads `picked_file_ids` from the redirect. Google documents these parameters only for **desktop/mobile clients with the authorization-code flow**. Gloss uses a **Web application** client with `response_type=token`. Find out whether that combination works.

1. Popup → Sign in with Google. Expect **one** consent screen that lists only "See, edit, create and delete only the specific Google Drive files you use with this app". Expect no second prompt.
2. Popup → Choose in Google Drive (opens Workspace access) → **Choose in Google Drive**.
   - Expect the Google Picker inside the auth window, showing folders only.
   - Pick a folder → Insert. Expect "Connected to <name>".
   - In the console, confirm the redirect carried `picked_file_ids`. Add a temporary `console.log(result)` after `launchWebAuthFlow` in `authorize()` if you need to, and remove it afterwards.
3. Workspace access → **Create workspace** with a new name. Expect a new folder in My Drive with properties `glossWorkspace=1`, `glossFormat=2`.
4. Add a note on any page and share it from the dashboard ("Share with workspace"). Expect a `gloss-shared__<email>.json` file in the workspace folder.
5. As a **second** test user, in another Chrome profile: install, sign in, Workspace access → choose the same folder → **Authorize shared notes**. Expect the Picker to show the first user's `gloss-shared__…json`. After Insert, expect the dashboard to show the first user's shared note and screenshot.
6. Cancel the Picker once (close the window). Expect a clean "No workspace folder selected." / cancelled message. The extension should stay usable.

Report one of these outcomes:
- **Works**: steps 1–6 behave as expected.
- **Fails**: give the exact Google error (for example `invalid_request`, "Picker not supported", or no Picker shown, just consent) and say which parameters were in the URL. Don't redesign anything. Report back so the owner can decide, for example on switching to the standard Google Picker JS API (the Picker API is already enabled in the project).

## B. Recovery from a stale or unrevokable cached token

v0.10.2 makes revoking a cached old-scope token best effort. Before, a failed revoke (Google returns 400 for expired tokens) blocked sign-in until Chrome restarted.

1. Sign in normally.
2. In the service-worker console run:
   `await chrome.storage.session.set({ googleAuth: { token: 'ya29.invalid', expiresAt: 0 } })`
3. Open the popup. If it shows signed out, click Sign in.
4. Expect: one `🟠 [gloss] old token not revoked` line, then a normal sign-in with **one** consent or account prompt. Notes load.
5. Run `(await chrome.storage.session.get('googleAuth')).googleAuth.scope`. Expect `https://www.googleapis.com/auth/drive.file`.

## C. Old full-Drive grant (owner account only)

Earlier builds requested full `drive`. Open https://myaccount.google.com/connections as the owner and find the Gloss project. If it lists full Drive access, tell the owner. Removing it is the owner's decision; don't do it yourself.

## Report

For each of A1–A6, B1–B5 and C, give pass/fail, the exact error text and any console lines. Then delete this task file only if the owner asks.
