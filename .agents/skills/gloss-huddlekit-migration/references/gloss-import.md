# Gloss storage and extension-console import

Use the current repository implementation as the source of truth. These details describe the contract used by the completed Huddlekit migration; check for implementation changes before another import.

## Storage contract

`extension/background.js` loads all files with a matching public `urlHash` property. Its **Open my annotations** flow also filters on public `userEmail`. Each author's page file has:

```text
name: <urlHash>__<authorEmail>.json
mimeType: application/json
parents: [workspaceFolderId]
properties: {urlHash, userEmail: authorEmail}
```

Use `properties`, not `appProperties`: the latter are private to the creating OAuth application. File names and JSON fields alone do not satisfy the lookup.

The JSON payload has this shape; variable names represent verified inputs:

```javascript
const data = {
  version: 1,
  url: normalizedPageUrl,
  title: pageTitle,
  urlHash,
  user: { email: authorEmail, name: authorName },
  annotations: [{
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    id: annotationId,
    type: 'Annotation',
    created: importTimestamp,
    creator: { email: authorEmail, name: authorName },
    body: [
      { type: 'TextualBody', value: originalCommentText, format: 'text/plain' },
      {
        type: 'Image',
        id: `https://drive.google.com/file/d/${screenshotFileId}/view`,
        format: 'image/jpeg',
        width: screenshotWidth,
        height: screenshotHeight,
      },
    ],
    target: {
      source: normalizedPageUrl,
      selector: [{ type: 'TextQuoteSelector', exact: targetQuote, prefix, suffix }],
    },
    provenance: sourceAndImporterDetails,
  }],
};
```

Omit the `Image` body when the source has no screenshot. Keep its ID in exactly the shown form: Gloss parses it to fetch the image through Drive and renders it on canvas. Check `extension/images.js` for the current accepted image formats and fields.

For URL normalization, use the current `normalizeUrl` and tracking-parameter rules in `extension/content.js`: remove the fragment, remove recognized tracking parameters, sort remaining query parameters, and trim trailing slashes except on `/`. Hash the normalized URL's UTF-8 bytes with SHA-256 and use lowercase hexadecimal.

Huddlekit paths may include encoded hash anchors. Preserve the original location in provenance, but use Gloss's normalized page URL for file indexing. Do not assume application pages use the marketing-site hostname; verify the actual target URL.

`extension/anchoring.js` requires an exact text quote. Add a `TextPositionSelector` only if its offsets come from Gloss's actual text index. Preserve unsupported source selectors in provenance. A stable source-derived UUID, or a previously recorded UUID in the receipt, makes retries idempotent.

## Verify the screenshot upload

Convert a local WebP with `sips -s format jpeg SOURCE --out DESTINATION` when that tool is available, or use an existing image library. Inspect the resulting dimensions. Upload through a connector or the extension's `createBinary`, using the verified workspace folder.

Read the returned image metadata to confirm MIME type, parent, and inherited author access. Keep the original export intact. On a retry, reuse an existing verified screenshot referenced by the imported annotation rather than creating an unused duplicate.

## Use the installed extension when the connector lacks properties

The current Drive connector can upload raw files and replace their content, but does not expose arbitrary custom-property writes. Check the tools available in the new session; this limitation may change.

When needed, open the installed Gloss `popup.html` in a dedicated browser tab, using the extension ID from the current project instructions. Confirm the popup displays the expected signed-in importer and workspace. Use the user's requested browser; for a Mac application identifier ambiguity, select the installed application by its known full path.

Open that tab's DevTools Console using the documented computer-use controls. Perform UI actions only through those controls. Respect any browser security warning or tool approval boundary; do not bypass it. The extension helper uses its existing authentication internally, so there is no reason to read or print tokens.

Prepare `migrationInput` as `{workspaceId, importerEmail, data}` from the verified session and selected payload. Import `drive.js` with `await import(chrome.runtime.getURL('drive.js'))`. The following helper can be entered through the Console UI and then invoked with the prepared input and imported module. It preserves existing notes and checks the save by readback.

```javascript
async function importGlossAnnotations(input, drive) {
  const { workspaceId, importerEmail, data } = input;
  const configured = await chrome.storage.sync.get('folderId');
  const importer = await drive.getUser();
  if (configured.folderId !== workspaceId || importer.email !== importerEmail) {
    throw new Error('Unexpected workspace or signed-in importer');
  }
  if (!data.user?.email || !Array.isArray(data.annotations) || !data.annotations.length) {
    throw new Error('Missing author or annotations');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data.url));
  const expectedHash = [...new Uint8Array(digest)]
    .map(value => value.toString(16).padStart(2, '0')).join('');
  if (data.urlHash !== expectedHash) throw new Error('URL hash does not match the page');
  const incoming = data.annotations;
  const identities = new Set(incoming.map(a => a.id));
  if (identities.size !== incoming.length || incoming.some(a =>
    !/^urn:uuid:[0-9a-f-]{36}$/.test(a.id || '') ||
    a.creator?.email !== data.user.email || a.target?.source !== data.url
  )) throw new Error('Invalid or inconsistent incoming annotations');

  const text = a => (Array.isArray(a.body) ? a.body : [a.body])
    .find(body => body?.type === 'TextualBody')?.value;
  const sameNote = (a, b) => a.creator?.email === b.creator?.email &&
    a.creator?.name === b.creator?.name && text(a) === text(b) &&
    JSON.stringify(a.body) === JSON.stringify(b.body) &&
    JSON.stringify(a.target) === JSON.stringify(b.target);
  const files = await drive.listAnnotationFiles(workspaceId, {
    urlHash: data.urlHash, userEmail: data.user.email,
  });
  if (files.length > 1) throw new Error('Multiple matching annotation files');
  const existing = files.length ? await drive.readJson(files[0].id) : null;
  if (existing && (existing.user?.email !== data.user.email ||
    existing.urlHash !== data.urlHash || existing.url !== data.url ||
    !Array.isArray(existing.annotations))) {
    throw new Error('Existing annotation file does not match the destination');
  }
  const previous = existing?.annotations || [];
  for (const note of incoming) {
    const old = previous.find(a => a.id === note.id);
    if (old && !sameNote(old, note)) throw new Error('Conflicting imported annotation');
  }
  const additions = incoming.filter(note => !previous.some(a => a.id === note.id));
  let saved = files[0];
  if (additions.length) {
    const merged = { ...existing, ...data, annotations: [...previous, ...additions] };
    saved = files.length
      ? await drive.updateJson(files[0].id, merged)
      : await drive.createJson(workspaceId, `${data.urlHash}__${data.user.email}.json`,
        { urlHash: data.urlHash, userEmail: data.user.email }, merged);
  }
  const verified = await drive.readJson(saved.id);
  if (verified.user?.email !== data.user.email || verified.urlHash !== data.urlHash ||
    incoming.some(note => !verified.annotations?.some(a => a.id === note.id && sameNote(a, note)))) {
    throw new Error('Saved annotation readback does not match the import');
  }
  return { fileId: saved.id, imported: additions.length,
    skipped: incoming.length - additions.length, verified: true };
}
```

Do not execute the helper in a website's page context: it needs the installed extension's context. Do not turn this fallback into an external script that retrieves browser credentials. If a save returns an uncertain result, query the same hash and author and read existing IDs before retrying.

## Verification in Gloss

Navigate a task tab to the verified target page. Open Gloss's popup and check the page's note count. Bring the exact quote into view with the browser's Find command if needed, close Find, and click the highlight. Confirm the displayed author and original text, then open the screenshot.

The importing account's **Open my annotations** dashboard filters to that signed-in account, so absence there does not mean a different author's import failed. Verify the shared page highlight and file-level `userEmail` instead. Do not sign in as another person just to validate attributed data.

Keep a receipt containing the source project/round/comment identity, Gloss UUID and file ID, author display name, page URL, screenshot ID, and actual verification results. If the original author was unknown, retain that distinction in the annotation's provenance.
