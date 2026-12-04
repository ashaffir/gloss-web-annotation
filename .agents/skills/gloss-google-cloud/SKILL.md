---
name: gloss-google-cloud
description: "Manage Gloss's Google Cloud OAuth setup and test-user access, and troubleshoot Google sign-in or Drive API failures. Use for Gloss Google setup, adding or removing Google test users, blocked sign-in, OAuth errors, or disabled Drive API access. Workspace invitations are handled inside Gloss."
---

# Gloss Google Cloud

Carry out the requested Google-side task for Gloss and verify the result. For a question, answer the question without changing anything. Reading project instructions or loading this skill does not itself request infrastructure changes or recurring work.

## Project context

Use the repository containing `.agents/skills/gloss-google-cloud` and read its root `AGENTS.md`. This skill applies only to that project. Use `AGENTS.md` for the approved owner account, project ID, audience, publishing status, extension ID, redirect URI, scope, and change rules. Read `extension/manifest.json` for the current OAuth client ID and `extension/drive.js` when working on authentication. Keep project facts in `AGENTS.md` rather than copying them into this skill.

Use the existing configured project and client. If instructions and live settings disagree, inspect the mismatch before changing anything. Do not create a replacement project or client just because the user asks to check setup.

Proceed with the specific task requested or already in progress. For test-user changes, use the Google account email the user supplied. If the task or email is missing, ask only for that missing information; do not invent a user, invite, configuration change, or schedule.

## Google Cloud access

Use a connected Google Cloud tool when it supports the operation. Google OAuth test-user management requires the Cloud Console UI; there is no supported public API for the test-user list. Use browser/computer tools according to their current documentation.

Check the Console's account menu before making changes and use the approved project owner. Ensure the project selector or URL identifies the project from `AGENTS.md`. Prefer an existing Console tab; keep unrelated browser pages and credentials out of the workflow.

Console paths, with the approved project ID supplied as `?project=PROJECT_ID`:

- Test users: `https://console.cloud.google.com/auth/audience`
- OAuth clients: `https://console.cloud.google.com/auth/clients`
- OAuth scopes: `https://console.cloud.google.com/auth/scopes`
- App branding: `https://console.cloud.google.com/auth/branding`
- Drive API: `https://console.cloud.google.com/apis/library/drive.googleapis.com`
- Picker API: `https://console.cloud.google.com/apis/library/picker.googleapis.com`
- Billing status: `https://console.cloud.google.com/billing/linkedaccount`

Project rules and tool permission requirements still apply. Prepare the concrete change before any required confirmation, and explain the specific rule if confirmation or handoff is necessary.

## Add or remove a Google test user

1. Open the project's Audience page and verify the approved account and External / Testing status.
2. Inspect the test-user list. If the requested account is already in the desired state, report that without another mutation.
3. To add: **Test users → + Add users**, enter the supplied Google account email, and **Save**. Respect the 100-test-user limit; if the list is full, report the limit rather than removing someone else.
4. To remove: use the requested account's removal control in the test-user list and complete the applicable confirmation flow.
5. Verify the account is present or absent in the saved list. If a save appears uncertain, inspect the list before retrying.
6. Briefly confirm the exact completed change. Do not put new users' email addresses in repository files, commits, or persistent skill resources.

Adding a test user permits OAuth testing; it does not share a workspace. Removing a test user does not remove their existing Drive folder permissions. Workspace sharing and invitation emails are handled through Gloss's **Invite people** flow and require a task that requests them. Do not send invitations as part of an allowlist-only request.

## Check or bring up the Google configuration

For a setup request, inspect the existing configuration and fill only the requested gaps:

- Google Drive API and Google Picker API are enabled.
- App branding and contact details belong to the approved owner.
- Audience and publishing status match `AGENTS.md`; the current personal-account project cannot use Internal.
- The Web application client has the approved HTTPS `chromiumapp.org` redirect URI, including its trailing slash.
- `oauth2.client_id` in the manifest matches that client, and the requested scopes match the approved Drive scope.
- Intended users are in the test-user list.
- For a cost question or setup verification, inspect billing status; enabling billing is not part of this workflow.

The extension uses `chrome.identity.launchWebAuthFlow` with `response_type=token`. Do not place a client secret, private extension key, or access token in the extension, skill, repository, or tool output. OAuth client IDs are public configuration.

If a setup repair requires replacing the client, first establish why the existing client cannot serve the approved flow, preserve the approved scope and redirect, and follow the tool's credential-creation confirmation requirements. Leave old clients intact unless their removal is explicitly requested.

## Diagnose sign-in or Drive failures

Inspect the exact error details and the loaded extension's ID and source directory before editing. Use this table to select the relevant check, then verify the cause; an error code alone is not proof.

| Observed result | Check and repair |
|---|---|
| Access blocked because the app has not completed verification | Verify that the selected Google account is in the test-user list. Add it when the requested repair authorizes that account. Keep the app in Testing. |
| `access_denied` | Inspect the accompanying message. Check test-user eligibility; distinguish blocked access from the user declining consent. |
| `redirect_uri_mismatch` | Compare the requested callback, loaded extension ID, and the client's saved redirect URI, including the trailing slash. |
| `invalid_client` | Compare the manifest client ID with the project's active Web application client. |
| `invalid_request` with "Custom URI scheme is not supported on Chrome apps" | Check for a stale loaded extension or `getAuthToken` sign-in flow. Preserve the working `launchWebAuthFlow` HTTPS callback approach, especially in Brave. |
| Google hasn't verified this app | Expected in Testing. Continue through the app warning and consent using the applicable tool permission rules; do not start verification or publish the app. |
| Drive 403 with `accessNotConfigured` | Verify and enable the Google Drive API in the approved project. |
| Drive 403 with a permissions message | Check the selected account, granted scope, and workspace folder sharing; do not broaden the scope as a generic fix. |
| Drive 404 for a folder/file visible in the user’s Drive | File-only access requires explicit selection. Use Workspace access to choose the folder, authorize registered shared author JSON files, or upgrade legacy notes as the owner. Selecting the folder alone does not authorize its children. |
| Signed out after restarting the browser or reloading Gloss | Expected: access tokens use browser-session storage. Sign in again from the popup; the workspace connection is retained. |

After a repair, reload the actual installed Gloss source when needed and verify the affected flow. Successful sign-in means the popup shows the intended account and **Sign out**; reaching the account chooser or consent page alone is not completion. A consent grant remains subject to the browser's final-access confirmation requirement.

## Code checks and completion

Follow `AGENTS.md` for code-change version bumps and checks. Match the manifest version and README title. After changing `extension/drive.js`, run all project tests from the repository root:

```sh
node --test tests/*.test.mjs
```

Use shell expansion for this command: the Node.js version on the development machine does not expand the quoted `"tests/*.test.mjs"` glob. Run development checks only; do not run production builds.

Update the setup documentation when the working flow changes. Report the completed outcome briefly, along with any actual remaining blocker or unverified step. When fixing a bug, confirm the fix without a causal explanation unless the user asks for one. Commit or publish only when requested; never include private keys, client secrets, tokens, or new users' emails.
