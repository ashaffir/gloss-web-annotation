# Agent instructions: Google Cloud & sign-in

These instructions are for the agent that handles Gloss's communication with Google: the Google Cloud project, OAuth sign-in, test users and the Drive API.

## Fixed facts (don't change without the owner's approval)

| Item | Value |
|---|---|
| Google account that owns the project | `alfred.shaffir@gmail.com` (personal account, **no Google Workspace**) |
| Cloud project | Gloss, ID `thematic-nature-516506-m0` |
| OAuth audience | **External**, publishing status **Testing**. Internal is impossible (needs a Workspace organization). Don't publish to production. |
| OAuth client | Web application "Gloss Browser Sign-in"; its client ID is `oauth2.client_id` in `extension/manifest.json` |
| Authorized redirect URI | `https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/` |
| Extension ID | `hddbjjpbllaodagicelkgffdehjnpfcj`, fixed by `key` in `extension/manifest.json` |
| Scope | `https://www.googleapis.com/auth/drive` (restricted). Needed so each user can read files teammates created in the shared folder. |
| APIs | Google Drive API must be enabled |
| Sign-in code | `extension/drive.js` (`chrome.identity.launchWebAuthFlow`, implicit token, session storage). No client secret in the extension. |

## Adding a user (the most common task)

1. Open https://console.cloud.google.com/auth/audience?project=thematic-nature-516506-m0 signed in as the project owner.
2. Scroll to **Test users** → **+ Add users** → enter the person's Google account email → **Save**.
3. Limit: 100 test users. The team is expected to stay at a few users.
4. Tell the owner it's done. Sharing the workspace folder is done inside Gloss (popup → **Invite people**), not here.

To remove a user: delete them from **Test users** on the same page.

## Diagnosing sign-in failures

| What the user sees | Likely cause | Fix |
|---|---|---|
| "Access blocked: … has not completed the Google verification process" / `access_denied` | Their account isn't a test user | Add them (above) |
| `redirect_uri_mismatch` | Redirect URI on the OAuth client doesn't match the extension ID | Set it to `https://<extension-id>.chromiumapp.org/` exactly, trailing slash included |
| `invalid_client` / client not found | Wrong `oauth2.client_id` in the manifest, or the client was deleted | Copy the client ID from https://console.cloud.google.com/auth/clients?project=thematic-nature-516506-m0 |
| "Google hasn't verified this app" warning | Expected in Testing mode | User clicks **Continue** |
| Drive calls fail with 403 `accessNotConfigured` | Drive API disabled | Enable **Google Drive API** in APIs & Services → Library |
| Signed out after a browser restart | Expected: tokens live in session storage | Sign in again from the popup |

If the extension ID ever changes (e.g. Chrome Web Store assigns a new one), update the OAuth client's redirect URI to the new ID.

## Rules

- Don't change the audience, the publishing status or the OAuth scope, and don't start Google's verification, without the owner's explicit approval.
- Never commit secrets. `extension-key.pem` stays out of git (`*.pem` is in `.gitignore`). OAuth client IDs aren't secret; client secrets are, and the extension doesn't use one.
- Don't put the owner's or users' email addresses in commits, except the owner address already documented here.
- After changing anything in `extension/drive.js`, run `node --test "tests/*.test.mjs"` from the project root.
- Any code change bumps `version` in `extension/manifest.json` and the version in the `README.md` title.
