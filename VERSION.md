# Version

Current: **0.10.2**

Rule: every code change bumps the version. Small change → bump the decimal (0.10.1 → 0.10.2). Big change/feature → bump the minor/integer (0.10.x → 0.11.0). Keep these in sync in the same change:
- `VERSION.md` (this file, plus a changelog entry)
- `version` in `extension/manifest.json`
- the version in the `README.md` title

## Changelog

### 0.10.2 — 2026-12-06
- Sign-in asks for `drive.file` consent once. The automatic revoke-and-reconnect on first sign-in is gone.
- Revoking an old cached token is best effort, so a failed revoke (for example, of an expired token) no longer blocks sign-in.
- Workspaces that haven't been upgraded query shared files for the current page only.
- Content script uses the same 6 MB embedded-screenshot limit as `images.js`.

### 0.10.1 — 2026-12-04
- Gloss uses only the `drive.file` scope. Workspace folders and shared author files are authorized through the Google Picker.
- New Workspace access page: choose or create a workspace, authorize shared files, upgrade older workspaces.
- Shows the installed version in the popup and dashboard.

### 0.9.0 — 2026-12-03
- Workspace dashboard with all authors' annotations, an author filter and search.
- Notes are private by default and can be shared with the workspace.

### 0.7.0 — 2026-12-02
- Invite people to a workspace and join workspaces shared with you.

### 0.6.0 — 2026-12-02
- Show/hide highlights toggle (popup switch and Alt+Shift+H).

### 0.5.0 — 2026-12-02
- Two-pane dashboard and highlighter palette.

### 0.4.0 — 2026-12-02
- Screenshots in annotations, uploaded to Drive.
