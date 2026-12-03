# Gloss (prototype) — v0.9.0

Gloss is a Chrome extension for highlighting and commenting on web pages together. Annotations are shared through a Google Drive folder, so no server is needed.

## Configured development project

- Google Cloud project: [Gloss](https://console.cloud.google.com/auth/clients?project=thematic-nature-516506-m0) (`thematic-nature-516506-m0`).
- Google Drive API is enabled, and the Web application OAuth client "Gloss Browser Sign-in" is configured in `extension/manifest.json` with redirect URI `https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/`.
- The project belongs to a personal Google account (no Google Workspace), so the OAuth audience is **External / Testing**; Internal isn't available. Initial test user: `alfred.shaffir@gmail.com`.
- To allow an additional user, add their Google account on the [Audience page](https://console.cloud.google.com/auth/audience?project=thematic-nature-516506-m0) → **Test users** → **+ Add users** → **Save** (max 100), then invite them from Gloss (see [Adding users to the workspace](#adding-users-to-the-workspace)).
- Google-side project facts and rules: [`AGENTS.md`](AGENTS.md). Project-only setup, test-user management, and sign-in troubleshooting: [`gloss-google-cloud` skill](.agents/skills/gloss-google-cloud/SKILL.md), invoked as `$gloss-google-cloud`.

## Setup

### 1. Load the extension

Chrome or Brave: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `extension/`.

The extension ID is fixed by `key` in `manifest.json`: `hddbjjpbllaodagicelkgffdehjnpfcj` (check it matches on the extensions page). It is the same on every machine, so one OAuth client works for all users. The matching private key `extension-key.pem` (project root, outside `extension/`) is only needed to pack or publish the extension — keep it private and don't share or commit it.

#### Extension key backup

- `extension-key.pem` is excluded from git (`.gitignore` has `*.pem`). Loading the extension unpacked only needs the public `key` in `manifest.json`, which is committed.
- Keep a private backup of the `.pem` (password manager or a private Drive folder) and copy it to any other machine that packs or publishes the extension. Don't regenerate it.
- If the `.pem` is ever lost, a new key means a new extension ID: update `key` in `manifest.json`, update the OAuth client's redirect URI to the new `https://<new-id>.chromiumapp.org/`, and everyone reinstalls.

### 2. Google Cloud setup (once, by the workspace admin)

1. Open https://console.cloud.google.com → project picker → **New project** → create it.
2. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
3. **Google Auth Platform** (OAuth consent screen) → **Get started**:
   - **App name** and **support email**.
   - **Audience**:
     - **Internal** — every user in your domain can sign in, no test-user list. Only available if the project belongs to a Google Workspace organization; personal Gmail accounts can't choose it.
     - **External** — any Google account; the app stays in **Testing** mode and only listed test users can sign in. (This project uses External.)
   - Contact email → **Create**.
4. **Data Access** → **Add or remove scopes** → add `https://www.googleapis.com/auth/drive` → **Update** → **Save**.
5. External only: **Audience** (left sidebar of Google Auth Platform) → scroll to **Test users** → **+ Add users** → add each annotator's Google email → **Save** (max 100).
6. **Clients → Create client**:
   - **Application type:** Web application
   - **Authorized redirect URI:** `https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/`
   - **Create**, then copy the **Client ID**.
   - The extension uses `chrome.identity.launchWebAuthFlow` and keeps access tokens in browser-session storage. No client secret is needed in the extension.
7. Put the client ID in `extension/manifest.json` → `oauth2.client_id`, then click reload on the extension in `chrome://extensions`.

External/Testing caveats: users see a "Google hasn't verified this app" warning on first sign-in. Click **Continue**, then **Continue** on the Drive access consent screen. Google expires testing-mode authorizations after 7 days, so users may need to sign in again. Publishing the app for everyone requires Google's verification because `drive` is a restricted scope.

### 3. Create the workspace

A workspace is one Google Drive folder. Create a folder (in My Drive or a Shared Drive) for shared annotations. Then, in Gloss, paste its link → **Connect**. Connecting tags the folder as a Gloss workspace so invited teammates see it under **Workspaces shared with you**. Private notes are kept in a separate, unshared folder in each author's My Drive.

### 4. Each user

1. Load the extension (step 1) — the `manifest.json` must contain the client ID, so distribute the configured `extension/` folder.
2. Click the Gloss icon in the toolbar → **Sign in with Google** → approve.
3. Under **Workspaces shared with you**, click **Join** next to your team's workspace. (Or paste a Drive folder link → **Connect**.)

Sign-in lasts for the current browser session. After restarting the browser or reloading the extension, click **Sign in with Google** again; the workspace folder connection is retained.

## Installing Gloss for your team

Before distributing, make sure `extension/manifest.json` contains your OAuth client ID (Setup step 2.7).

### Option 1 — Share the folder (fastest, good for a pilot)

1. Zip `extension/` and share it (e.g. in a team Drive folder).
2. Each person unzips it → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the folder.
3. The fixed `key` gives everyone the same extension ID, so the one OAuth client works for all.

Downsides: no auto-updates (re-share the files; users click reload on `chrome://extensions`), and Chrome may warn about developer-mode extensions.

### Option 2 — Chrome Web Store, unlisted or private (recommended)

1. Register as a Chrome Web Store developer (one-time $5 fee).
2. Zip `extension/` and upload it in the Developer Dashboard.
3. Choose visibility:
   - **Unlisted** — only people with the link can find it; anyone with the link can install it.
   - **Private** — only accounts in your Google Workspace domain can install it (needs Google Workspace; with a personal account use Unlisted).
4. After Google's review (usually a few days), send the store link. Users click **Add to Chrome**; updates install automatically.

The store may assign a different extension ID than `hddbjjpbllaodagicelkgffdehjnpfcj`. If it does, update the OAuth client's **Authorized redirect URI** to `https://<store-extension-id>.chromiumapp.org/`.

### Option 3 — Force-install via Google Workspace admin

Requires Google Workspace (not available with a personal account). With Workspace and managed Chrome, an admin can push the Web Store version to everyone: **Admin console → Devices → Chrome → Apps & extensions → Users & browsers** → add it by ID and set it to **Force install**. No action needed from users.

Start with option 1 for a few people; move to option 2 once the team relies on it.

After installing, each person follows "Each user" (Setup step 4) and needs the workspace access described below.

## Adding users to the workspace

1. **Invite from Gloss:** toolbar popup → **Invite people** → enter email addresses (comma-separated, up to 20) → **Send invites**. Gloss shares the workspace folder with them as **Editor**, and Google emails each person a sharing notice with setup steps. Optionally add a link where they can get Gloss (e.g. the Web Store page or a shared zip); it's remembered for next time. You need permission to share the folder (its owner, or an editor if the owner allows editors to share).
2. **Google Cloud (External / Testing apps only):** the project owner adds their Google account on the [Audience page](https://console.cloud.google.com/auth/audience?project=thematic-nature-516506-m0) → **Test users** → **+ Add users** → **Save**. Gloss can't do this step — Google has no API for it. Internal (Workspace) apps skip it.
3. **The new user:** installs Gloss, signs in, and clicks **Join** next to the workspace under **Workspaces shared with you**.

Gloss recognizes a workspace folder by a `glossWorkspace` Drive property it sets when someone with edit access connects to the folder or sends invites. You can still share the folder manually in Drive; it shows up under **Workspaces shared with you** once it's tagged.

To remove a user, unshare the folder in Drive (and remove them from Test users).

## How annotations are shared

- New notes are **private by default**, including their screenshots. Gloss stores them in an unshared **Gloss private notes** folder in your My Drive, associated with the connected workspace.
- Dashboard → your annotation → **Share with workspace** copies the note and screenshot into the shared workspace. Teammates then see it on the page and in their dashboard.
- **Make private** removes the current shared note and screenshot copies and keeps a private copy for you. Previously downloaded copies and Google Drive revision history may still exist; making a note private cannot withdraw information someone already received.
- Only the author can change an annotation's sharing in Gloss. Existing annotations from earlier versions remain shared.
- Each author keeps separate per-page files, so saving your notes does not overwrite teammates' notes.
- When anyone opens a page, the extension finds every user's file for that page in the folder, merges them, and highlights everything, each user in their own color.
- Highlight colors come from a fixed highlighter palette (yellow, green, pink, orange, mint) drawn as a marker stroke over the lower part of the text, so they don't look like the browser's blue text selection. Each person keeps the same color everywhere; with more than five people some share a color. The author's name is always shown when you click a highlight.
- Open pages check for new annotations every 30 seconds; the popup's **Refresh** button checks immediately.
- Everyone with workspace access sees shared annotations. Each author also sees their own private annotations.

## Usage

- Select text on a page → **Annotate** → write a note (optional) → **Save privately** (or ⌘/Ctrl+Enter). Share it later from your dashboard.
- Add a screenshot while writing a note:
  - **Capture selection** — captures the highlighted text with a little margin around it.
  - **Capture area** — the page dims; drag a rectangle over any part of the page (Esc cancels).
  - The screenshot appears in the note editor; **Remove** discards it. It's uploaded privately when you click **Save privately**.
- Click a highlight to see the notes on it (author, date, screenshot). Click a screenshot to enlarge it. You can delete your own notes; deleting a note also moves its screenshot to the Drive trash.
- Hide all highlights without signing out: switch off **Show highlights on pages** in the toolbar popup, or press **Alt+Shift+H** (change it in `chrome://extensions/shortcuts`). Pages then look as if Gloss weren't installed, the Annotate button doesn't appear, and the toolbar icon shows an **OFF** badge. The setting applies to all tabs and is remembered.
- Toolbar popup → **Open annotations** opens the workspace dashboard, showing everyone's shared notes and your private notes:
  - **Author:** choose a teammate or your own name to filter the workspace. Each author has a note count.
  - **Left:** every annotated page, newest first, with its site icon, title, path, number of notes and screenshots. Search filters by quote, note, author, title or URL.
  - **Right:** the selected page's notes with each author's name and color, the quote (two lines), comment (three lines; **Show more** expands long ones), a screenshot thumbnail (click to enlarge), the date and **Show on page**, which opens the page scrolled to the quote. Notes without a text quote remain visible, with an **Open page** link and their screenshots.
  - **Refresh** reloads the workspace's latest annotations and preserves your author filter when possible.
  - Each annotation shows **Shared** or **Private**. Your own annotations have **Share with workspace** or **Make private** controls; teammates' annotations show their status without these controls.
  - On narrow windows the panes stack: pick a page, then **All pages** goes back.
- Other users' annotations appear on page load and are polled every 30s. The popup's **Refresh** button forces an update.

## Storage

One JSON file per (page, user) in each storage folder: `<sha256(normalized URL)>__<email>.json`, with Drive `properties` `urlHash` and `userEmail` for lookup. Shared files use the workspace folder; private files use the author's unshared My Drive folder tagged with `glossPrivateWorkspace` for that workspace. Annotations follow the W3C Web Annotation model (`TextQuoteSelector` + `TextPositionSelector`).

Screenshots are separate JPEG files in the same folder, named `screenshot__<annotation uuid>.jpg`, with Drive `properties` `glossKind=screenshot` and `annotationId`. The annotation links to its screenshot through a second W3C body: `{ "type": "Image", "id": "https://drive.google.com/file/d/<fileId>/view", "format": "image/jpeg" }`. Screenshots are capped at 1600px wide.

URL normalization drops the `#fragment`, tracking parameters (`utm_*`, `fbclid`, `gclid`, …) and trailing slashes, and sorts query parameters.

## Tests

Run from the project root with Node.js:

```sh
node --test tests/*.test.mjs
```

- `tests/drive.test.mjs` — sign-in, Drive requests, screenshot upload/trash, file-id validation.
- `tests/images.test.mjs` — screenshot data validation, crop math, note/screenshot parsing.
- `tests/palette.test.mjs` — stable per-user colors, no blue/purple colors.
- `tests/workspace.test.mjs` — invite email parsing, install-link validation, invite message, workspace labels.
- `tests/annotation-index.test.mjs` — merging authors by page, author and search filters, duplicate annotations, and notes without text anchors.
- `tests/annotation-store.test.mjs` — private storage, sharing and withdrawal, screenshot copies, author checks, and rollback after failed writes.

## Notes / limits

- Uses the full `drive` scope. `drive.file` is not enough, because with it a user can't read files that other users created.
- No real-time updates; changes are picked up by polling.
- Permissions follow Drive sharing: anyone with edit access to the folder can modify any file in it.
- Screenshots capture only the visible part of the tab, and need the `<all_urls>` site permission (Chrome's install warning is unchanged because the content scripts already run on all sites).
- Screenshots count against the uploader's Drive storage (or the Shared Drive's), about 50–400 KB each. Sharing a note also shares its screenshot, so check the captured area before sharing.
- Teammates on an older Gloss version still see notes that have screenshots, but not the screenshot itself.
- Highlights whose text is no longer on the page are listed in the popup as "couldn’t be placed".
