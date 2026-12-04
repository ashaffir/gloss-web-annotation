# Agent instructions: Google Cloud & sign-in

These instructions are for the agent that handles Gloss's communication with Google: the Google Cloud project, OAuth sign-in, test users and the Drive API.

For those tasks, use the project-only [`gloss-google-cloud` skill](.agents/skills/gloss-google-cloud/SKILL.md). The skill contains the setup, test-user management, and troubleshooting workflows; this file is the source of truth for project facts and rules.

## Fixed facts (don't change without the owner's approval)

| Item | Value |
|---|---|
| Google account that owns the project | `alfred.shaffir@gmail.com` (personal account, **no Google Workspace**) |
| Cloud project | Gloss, ID `thematic-nature-516506-m0` |
| OAuth audience | **External**, publishing status **Testing**. Internal is impossible (needs a Workspace organization). Don't publish to production. |
| OAuth client | Web application "Gloss Browser Sign-in"; its client ID is `oauth2.client_id` in `extension/manifest.json` |
| Authorized redirect URI | `https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/` |
| Extension ID | `hddbjjpbllaodagicelkgffdehjnpfcj`, fixed by `key` in `extension/manifest.json` |
| Scope | `https://www.googleapis.com/auth/drive.file` (non-sensitive). Only app-created or Google Picker-authorized files are accessible. The owner approved this reduction on 2026-12-04. |
| APIs | Google Drive API and Google Picker API must be enabled |
| Sign-in code | `extension/drive.js` (`chrome.identity.launchWebAuthFlow`, implicit token, session storage). No client secret in the extension. |

## Rules

- Don't change the audience, the publishing status or the OAuth scope, and don't start Google's verification, without the owner's explicit approval.
- Never commit secrets. `extension-key.pem` stays out of git (`*.pem` is in `.gitignore`). OAuth client IDs aren't secret; client secrets are, and the extension doesn't use one.
- Don't put the owner's or users' email addresses in commits, except the owner address already documented here.
- After changing anything in `extension/drive.js`, run `node --test tests/*.test.mjs` from the project root.
- Any code change bumps `version` in `extension/manifest.json` and the version in the `README.md` title.
- Update `README.md` in the same change whenever Gloss features, user experience, permissions, installation, or usage change. Describe the current behavior and affected user steps; a version-title bump alone is not sufficient. Update distributed user instructions when their steps are affected.

## Huddlekit annotation migration

For migrating Huddlekit feedback into Gloss, use the project-only [`gloss-huddlekit-migration` skill](.agents/skills/gloss-huddlekit-migration/SKILL.md). It covers collecting the requested export, preserving authorship and screenshots, importing into the correct workspace without duplicates, and verifying the result in Gloss.
