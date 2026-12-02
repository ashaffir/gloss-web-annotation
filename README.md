# Gloss (prototype) — v0.3.0

Gloss is a Chrome extension for highlighting and commenting on web pages together. Annotations are shared through a Google Drive folder, so no server is needed.

## Configured development project

- Google Cloud project: [Gloss](https://console.cloud.google.com/auth/clients?project=thematic-nature-516506-m0) (`thematic-nature-516506-m0`).
- Google Drive API is enabled, and the Web application OAuth client "Gloss Browser Sign-in" is configured in `extension/manifest.json` with redirect URI `https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/`.
- OAuth audience is External / Testing. Initial test user: `alfred.shaffir@gmail.com`.
- To allow additional users, add their Google accounts under Google Auth Platform → Audience → Test users and share the workspace folder with them.

## Setup

### 1. Load the extension

Chrome or Brave: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `extension/`.

The extension ID is fixed by `key` in `manifest.json`: `hddbjjpbllaodagicelkgffdehjnpfcj` (check it matches on the extensions page). It is the same on every machine, so one OAuth client works for all users. The matching private key `extension-key.pem` (project root, outside `extension/`) is only needed to pack or publish the extension — keep it private and don't share or commit it.

### 2. Google Cloud setup (once, by the workspace admin)

1. Open https://console.cloud.google.com → project picker → **New project** → create it.
2. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
3. **Google Auth Platform** (OAuth consent screen) → **Get started**:
   - **App name** and **support email**.
   - **Audience**:
     - **Internal** — only for Google Workspace; every user in your domain can sign in, no test-user list.
     - **External** — any Google account; the app stays in **Testing** mode and only listed test users can sign in.
   - Contact email → **Create**.
4. **Data Access** → **Add or remove scopes** → add `https://www.googleapis.com/auth/drive` → **Update** → **Save**.
5. External only: **Audience → Test users → Add users** → add each annotator's Google email (max 100).
6. **Clients → Create client**:
   - **Application type:** Web application
   - **Authorized redirect URI:** `https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/`
   - **Create**, then copy the **Client ID**.
   - The extension uses `chrome.identity.launchWebAuthFlow` and keeps access tokens in browser-session storage. No client secret is needed in the extension.
7. Put the client ID in `extension/manifest.json` → `oauth2.client_id`, then click reload on the extension in `chrome://extensions`.

External/Testing caveats: users see a "Google hasn't verified this app" warning on first sign-in. Click **Continue**, then **Continue** on the Drive access consent screen. Google expires testing-mode authorizations after 7 days, so users may need to sign in again. Publishing the app for everyone requires Google's verification because `drive` is a restricted scope.

### 3. Create the workspace

A workspace is one Google Drive folder. Create a folder (in My Drive or a Shared Drive) — this is where all annotation files are stored.

### 4. Each user

1. Load the extension (step 1) — the `manifest.json` must contain the client ID, so distribute the configured `extension/` folder.
2. Click the Gloss icon in the toolbar → **Sign in with Google** → approve.
3. Paste the workspace folder link → **Connect**.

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
   - **Private** — only accounts in your Google Workspace domain can install it.
4. After Google's review (usually a few days), send the store link. Users click **Add to Chrome**; updates install automatically.

The store may assign a different extension ID than `hddbjjpbllaodagicelkgffdehjnpfcj`. If it does, update the OAuth client's **Authorized redirect URI** to `https://<store-extension-id>.chromiumapp.org/`.

### Option 3 — Force-install via Google Workspace admin

With Workspace and managed Chrome, an admin can push the Web Store version to everyone: **Admin console → Devices → Chrome → Apps & extensions → Users & browsers** → add it by ID and set it to **Force install**. No action needed from users.

Start with option 1 for a few people; move to option 2 once the team relies on it.

After installing, each person follows "Each user" (Setup step 4) and needs the workspace access described below.

## Adding users to the workspace

1. **Drive:** share the workspace folder with the user as **Editor** (Viewers can read annotations but can't save their own).
2. **Google Cloud:** External audience only — add their email under **Audience → Test users**. Internal: nothing to do for users in your domain.
3. **User:** follows "Each user" above.

To remove a user, unshare the folder (and remove them from Test users).

## How annotations are shared

- Saving a note writes it to **your own file** in the workspace folder — one file per page per user — so users never overwrite each other.
- When anyone opens a page, the extension finds every user's file for that page in the folder, merges them, and highlights everything, each user in their own color.
- Open pages check for new annotations every 30 seconds; the popup's **Refresh** button checks immediately.
- There are no private notes: everyone with access to the folder sees all annotations.

## Usage

- Select text on a page → **Annotate** → write a note (optional) → **Save** (or ⌘/Ctrl+Enter).
- Click a highlight to see the notes on it (author, date). You can delete your own.
- Toolbar popup → **Open my annotations** opens a dashboard listing everything you annotated, grouped by page, with search and "Show on page" links that scroll to the highlighted text.
- Other users' annotations appear on page load and are polled every 30s. The popup's **Refresh** button forces an update.

## Storage

One JSON file per (page, user) in the shared folder: `<sha256(normalized URL)>__<email>.json`, with Drive `properties` `urlHash` and `userEmail` for lookup. Annotations follow the W3C Web Annotation model (`TextQuoteSelector` + `TextPositionSelector`).

URL normalization drops the `#fragment`, tracking parameters (`utm_*`, `fbclid`, `gclid`, …) and trailing slashes, and sorts query parameters.

## Tests

Run the authentication tests from the project root with Node.js:

```sh
node --test tests/drive.test.mjs
```

## Notes / limits

- Uses the full `drive` scope. `drive.file` is not enough, because with it a user can't read files that other users created.
- No real-time updates; changes are picked up by polling.
- Permissions follow Drive sharing: anyone with edit access to the folder can modify any file in it.
- Highlights whose text is no longer on the page are listed in the popup as "couldn’t be placed".
