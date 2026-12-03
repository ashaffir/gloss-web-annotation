---
name: gloss-huddlekit-migration
description: "Migrate Huddlekit website annotations into Gloss, preserving comment text, a specified author, page anchors, screenshots, and source provenance. Use an existing export or collect the requested Huddlekit feedback first."
---

# Huddlekit to Gloss

Import the requested annotations into this project's Gloss workspace and verify them in the installed extension. Follow [the project instructions](../../../AGENTS.md). A request to inspect migration options does not authorize an import; creating this skill does not authorize a new migration.

## Establish the source and destination

- Use the user's chosen export and destination. In this project, existing exports may be in `valydity_annotations/annotations.json`, with matching screenshot files and `migrations.json` receipts. Inspect what exists instead of assuming a project, annotation count, or workspace ID.
- Read the relevant current implementation in `extension/background.js`, `extension/drive.js`, `extension/content.js`, `extension/anchoring.js`, and `extension/images.js`. [references/gloss-import.md](references/gloss-import.md) explains the storage contract and the verified extension-console fallback; load it when preparing an import.
- Identify the intended author from the user's instruction or established session context. Huddlekit can display authors as `Unknown`; preserve that source value in provenance. Assign a named Gloss author only when the user supplies or confirms that attribution.
- Inspect Gloss's signed-in account and connected workspace. Resolve the folder through the actual session and verify its Drive metadata and the target author's access. Do not reuse account addresses, folder IDs, or OAuth clients from an earlier example.

Gloss author attribution and Google Drive file ownership are separate. An authorized workspace member can import a file indexed to the specified author's email while remaining the Drive file owner. Record the actual importer, and describe the result as imported authorship; do not claim to have signed in as that author or transferred ownership.

## Collect feedback when an export is missing

Prefer a connected Huddlekit tool or documented API when it provides the requested content completely. Otherwise use its authenticated UI through the current computer-use tools. Inspect the projects, rounds, archive, and status filters needed for the requested scope. API limits must not silently truncate an "all annotations" request.

Open each full comment rather than relying on a shortened board card. Preserve its number or immutable ID, exact text, displayed author, page path and URL, status, replies, technical details, and original screenshot when available. Keep screenshot capture times distinct from comment creation times. Download screenshots with stable names that match the export records.

Write the export to the requested folder. A readable text index, JSON records, and matching screenshots worked for this procedure. Verify counts, unique source identities, nonempty text, and matching image files. Retain original wording, including incomplete words; do not repair the reviewer's copy.

## Prepare the Gloss annotation

1. Select only the requested records. When asked to choose one, prefer a page and target that remain accessible and identifiable. Check migration receipts and existing author files before uploading another screenshot or creating another note.
2. Normalize the target URL and compute its hash exactly as the current Gloss code does. Assign a stable `urn:uuid:` ID per source project, round, and comment so retries do not duplicate notes.
3. Map the original target to verified page text. Gloss anchors highlights with `TextQuoteSelector`; a Huddlekit CSS selector alone will not render a highlight. Use the source screenshot to identify the intended element and verify the exact quote on the page. Preserve the original CSS selector and other technical details in provenance.
4. If the target is gone or inaccessible, continue collecting the source evidence and surface the anchoring problem. Do not invent text or silently attach the note to a different element.
5. Set `creator` and the file-level `user` to the requested author. Keep the original comment in a `TextualBody`. Use the import time for a newly created annotation when the original creation time is unavailable; preserve the screenshot's displayed capture time separately.
6. Convert an exported WebP screenshot to JPEG when needed, retaining its dimensions. Upload it into the same workspace and construct the `Image` body from the returned file ID. Preserve source service, project, round, comment identity, status, displayed author, and actual importer in provenance.

## Save without losing existing notes

Use the Google Drive skill for connected file operations. Gloss requires public Drive `properties` containing `urlHash` and `userEmail`, as well as JSON content. A file uploaded with the right name but without those properties will not be discovered by Gloss.

Prefer a connector that supports the complete contract. When the current Drive connector lacks custom-property writes, use the installed extension's existing `drive.js` helpers through a documented computer-use interface, following [the import reference](references/gloss-import.md). Do not extract browser tokens or credentials to work around tool limitations.

Before writing, verify the expected signed-in importer and workspace. Query the existing file using both hash and author email; inspect uncertain saves before retrying. Merge new annotations with existing notes, preserving their contents and IDs. Skip an already imported matching ID; stop on conflicting contents or multiple matching files rather than overwriting them.

For sign-in failures, use the project-only `gloss-google-cloud` skill. Attribution imports do not require signing in as the original author. Adding OAuth test users, sending workspace invitations, changing permissions, and transferring ownership are separate actions that need their own requested scope.

If computer tools repeatedly report that the user changed the application, stage the remaining work and request a brief idle window. Resume the existing task tab when available instead of repeatedly switching the user's active tabs.

## Verify and record the result

- Read back the saved JSON and confirm the requested IDs, author, exact text, target, and screenshot references. Verify the file's workspace and the author's access.
- Open the page in the installed Gloss extension. Check its note count, open the target highlight, confirm the displayed author and text, and open the original screenshot. Readback alone does not prove the highlight or image works.
- Update a local migration receipt with source identities, Gloss annotation/file IDs, author display name, target URL, screenshot ID, and verification results. Keep new users' email addresses and credentials out of repository instructions and skill resources; use temporary files for payloads containing account addresses.
- Report the migrated selection and actual verification briefly. If any required step remains blocked, say exactly what is incomplete.

This is a data migration. Change application code only when the task requires it, then follow the project's version and test rules.
