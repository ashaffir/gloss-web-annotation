import { groupAnnotationPages } from './annotation-index.js';
import { AnnotationStore } from './annotation-store.js';
import { screenshotFileIds } from './images.js';

const fail = (message, code = 'workspace-upgrade') => Object.assign(new Error(message), { code });

export async function upgradePlan(drive, workspace) {
  const folder = await drive.getFolder(workspace);
  if (!folder.ownedByMe) throw fail('The workspace owner must upgrade its existing shared notes.', 'forbidden');
  const files = await drive.listAnnotationFiles(workspace);
  const legacy = files.filter((file) => file.properties?.urlHash &&
    (folder.properties?.glossFormat !== '2' || file.properties.glossKind !== 'legacy-archive'));
  const contents = await Promise.all(legacy.map((file) => drive.readJson(file.id)));
  const ids = [...legacy.map((file) => file.id), ...contents.flatMap((content) => (content.annotations || []).flatMap(screenshotFileIds)),
    ...Object.entries(folder.properties || {}).filter(([key]) => key.startsWith('glossAuthor_')).map(([, id]) => id)];
  return { fileIds: [...new Set(ids)], legacyNotes: contents.reduce((count, content) => count + (content.annotations?.length || 0), 0) };
}

export async function upgradeSharedWorkspace(drive, workspace, user, changed = () => {}) {
  const folder = await drive.getFolder(workspace);
  if (!folder.ownedByMe) throw fail('Only the workspace owner can upgrade shared storage.', 'forbidden');
  const files = await drive.listAnnotationFiles(workspace);
  const legacy = files.filter((file) => file.properties?.urlHash &&
    (folder.properties?.glossFormat !== '2' || file.properties.glossKind !== 'legacy-archive'));
  const snapshots = await Promise.all(legacy.map(async (file) => ({ file, data: await drive.readJson(file.id) })));
  const current = files.filter((file) => file.properties?.glossKind === 'shared-author');
  const existing = await Promise.all(current.map(async (file) => ({ file, data: await drive.readJson(file.id) })));
  for (const { data } of snapshots) {
    let validUrl = false;
    try { validUrl = ['http:', 'https:'].includes(new URL(data.url).protocol); } catch {}
    if (!validUrl || !Array.isArray(data.annotations) || data.annotations.some((a) => !a?.id || !(a.creator?.email || data.user?.email))) {
      throw fail('An older annotation file is invalid. Its contents were left unchanged.');
    }
  }
  const pages = groupAnnotationPages([...snapshots.map(({ data }) => ({ ...data, shared: true })),
    ...existing.map(({ data }) => ({ ...data, shared: true }))]);
  const authors = new Map();
  const store = new AnnotationStore(drive, workspace, user);
  await drive.updateFolderProperties(workspace, { glossUpgradeState: 'copying' });
  const saved = [];
  try {
    for (const page of pages) {
      for (const annotation of page.annotations) {
        const creator = annotation.creator;
        if (!creator?.email) throw fail('A shared note has no author. The original files were left unchanged.');
        const email = creator.email.toLowerCase();
        if (!authors.has(email)) authors.set(email, { user: { email: creator.email, name: creator.name || creator.email }, pages: new Map() });
        const author = authors.get(email);
        if (!author.pages.has(page.url)) {
          const urlHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(page.url)))].map((b) => b.toString(16).padStart(2, '0')).join('');
          author.pages.set(page.url, { url: page.url, title: page.title, urlHash, annotations: [] });
        }
        const { shared, ...copy } = await store.copyImages(annotation, workspace, [], true, workspace);
        author.pages.get(page.url).annotations.push({ ...copy, modified: copy.modified || new Date().toISOString() });
      }
    }
    for (const author of authors.values()) {
      const data = { version: 2, workspaceId: workspace, user: author.user, pages: [...author.pages.values()] };
      const previous = existing.find(({ data: old }) => old.user?.email?.toLowerCase() === author.user.email.toLowerCase());
      const file = previous ? await drive.updateJson(previous.file.id, data)
        : await drive.createJson(workspace, `gloss-shared__${author.user.email}.json`, { glossKind: 'shared-author', userEmail: author.user.email }, data);
      changed(file);
      if (JSON.stringify(await drive.readJson(file.id)) !== JSON.stringify(data)) throw fail('Shared-note verification failed. The original files were left unchanged.');
      saved.push({ file, author: author.user.name, count: data.pages.reduce((n, page) => n + page.annotations.length, 0) });
      await drive.updateFolderProperties(workspace, { [await drive.authorProperty(author.user.email)]: file.id });
    }
    for (const { file, data } of snapshots) {
      if (JSON.stringify(await drive.readJson(file.id)) !== JSON.stringify(data)) throw fail('An older note changed during the upgrade. Retry; the original files remain intact.');
    }
    for (const { file } of snapshots) await drive.updateFileProperties(file.id, { glossKind: 'legacy-archive' });
    await drive.updateFolderProperties(workspace, { glossFormat: '2', glossUpgradeState: null });
  } catch (err) {
    await drive.updateFolderProperties(workspace, { glossUpgradeState: null }).catch(() => {});
    throw err;
  }
  return { authors: saved, notes: saved.reduce((count, author) => count + author.count, 0), legacyFilesPreserved: legacy.length };
}
