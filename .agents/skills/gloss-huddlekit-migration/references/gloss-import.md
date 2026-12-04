# Gloss storage and extension-console import

Use the current repository implementation as the source of truth. Imports require an upgraded workspace (`glossFormat=2`); use Workspace access to choose the dedicated folder and authorize existing author files. The owner upgrades older workspaces before importing more notes.

## Storage contract

Shared storage has one JSON file per author per workspace:

```text
name: gloss-shared__<authorEmail>.json
mimeType: application/json
parents: [workspaceFolderId]
properties: {glossKind: "shared-author", userEmail: authorEmail}
```

Use public `properties`, not `appProperties`. The folder's registry maps `await drive.authorProperty(authorEmail)` to the file ID. Teammates authorize that file once through Workspace access; subsequent shared pages and screenshots remain in the same file. An admin may create a file attributed to another author without changing Google ownership. The attributed author must authorize it before changing their notes.

The JSON payload is `{version: 2, workspaceId, user: {email, name}, pages: [{url, title, urlHash, annotations}]}`. Annotations retain the W3C shape:

```javascript
const annotation = {
  '@context': 'http://www.w3.org/ns/anno.jsonld',
  id: annotationId,
  type: 'Annotation',
  created: importTimestamp,
  creator: {email: authorEmail, name: authorName},
  body: [
    {type: 'TextualBody', value: originalCommentText, format: 'text/plain'},
    {type: 'Image', id: screenshotDataUrl, format: 'image/jpeg',
      width: screenshotWidth, height: screenshotHeight},
  ],
  target: {source: normalizedPageUrl,
    selector: [{type: 'TextQuoteSelector', exact: targetQuote, prefix, suffix}]},
  provenance: sourceAndImporterDetails,
};
```

Shared images are validated JPEG/PNG base64 data URLs inside this JSON, not separate Drive file links. Omit the image body if there is no screenshot. Convert local WebP to JPEG with an existing image library or `sips`, verify dimensions, then encode the image bytes as a data URL. Respect `extension/images.js` size limits. Keep exports intact. Private notes still use separate per-page JSON and Drive image files; attribution imports requested for a shared workspace use shared storage.

Normalize URLs using `extension/content.js`: remove fragments and recognized tracking parameters, sort remaining parameters, and trim trailing slashes except `/`. SHA-256 the UTF-8 normalized URL to lowercase hex. Keep Huddlekit's original URL and source selectors in provenance. Verify application hostnames independently of marketing sites. `extension/anchoring.js` needs exact text quotes; add position offsets only when measured from Gloss's actual text index.

## Safe import through the installed extension

Use a supported connector when it can preserve this contract. Otherwise use the extension's DevTools Console through authorized computer tools. Import `drive.js` with `await import(chrome.runtime.getURL('drive.js'))` only inside a Gloss page. Never extract or print tokens, use website context, or retrieve browser credentials with an external script.

1. Verify the signed-in importer and destination folder (`getFolder`), including `glossFormat=2`.
2. Compute `authorProperty(authorEmail)`. If registered, read that exact file and validate its parent, kind, author, and workspace. If inaccessible, authorize it with Workspace access; do not create a duplicate. If unregistered, query `listAnnotationFiles(workspaceId, {glossKind: 'shared-author', userEmail: authorEmail})`. Stop if more than one matches.
3. Read the existing payload. Merge incoming pages and annotations by stable source-derived UUID. Preserve every unrelated note. A repeated ID must match the intended author, comment, target, screenshot and provenance; stop on conflicts. Reuse recorded UUIDs on retry.
4. Update the existing author JSON or create one with the contract above. Register a newly created file on the folder with `updateFolderProperties(workspaceId, {[authorProperty]: fileId})`.
5. Read back the entire JSON and compare with the intended payload, including image bytes. Check file metadata, author counts, IDs, URLs, anchors, comments and provenance. If a save is uncertain, inspect the registered file and IDs before retrying.
6. Keep an ignored local receipt with source identities, Gloss UUIDs, author file ID, author display name, page URLs, image checks and actual verification results. Do not commit annotation exports, user emails, tokens or receipts.

## Verification in Gloss

Open the workspace dashboard, refresh and select the attributed author. The dashboard shows everyone's authorized shared annotations plus the signed-in user's private notes. If an author's file is missing, the Workspace access hint identifies the pending grant. Do not sign in as the attributed person merely to verify an import.

Open verified target pages, bring exact quotes into view, click highlights, verify author/comment, and open screenshots. Notes without placeable quotes remain visible in the dashboard; report that limitation precisely. After a storage upgrade, legacy JSON and screenshots remain shared backups, excluded from the active format-2 index. Making a migrated note private cannot retract those backups or Drive history.
