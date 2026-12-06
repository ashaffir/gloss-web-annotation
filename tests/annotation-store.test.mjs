import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnnotationStore } from '../extension/annotation-store.js';
import { dataUrlToBlob, screenshotFileIds, screenshotSources } from '../extension/images.js';
import { upgradePlan, upgradeSharedWorkspace } from '../extension/shared-upgrade.js';

const owner = { email: 'owner@example.com', name: 'Owner' };
const teammate = { email: 'teammate@example.com', name: 'Teammate' };
const page = { url: 'https://example.com/trust', title: 'Trust', urlHash: 'trust_hash' };
const annotation = { id: 'urn:uuid:11111111-1111-4111-8111-111111111111', created: '2026-12-03T12:00:00Z', creator: owner,
  body: { type: 'TextualBody', value: 'Review the policy', format: 'text/plain' },
  target: { source: page.url, selector: [{ type: 'TextQuoteSelector', exact: 'Controlled access' }] } };

function setup() {
  const folders = new Map([['workspace', { owner: owner.email, createdByApp: true, shared: true, properties: { glossWorkspace: '1', glossFormat: '2' } }]]);
  const files = new Map();
  const grants = new Map([[owner.email, new Set(['workspace'])], [teammate.email, new Set(['workspace'])]]);
  let next = 0;
  let failure = () => false;
  const canRead = (id, user) => {
    const resource = folders.get(id) || files.get(id);
    if (!resource || resource.trashed) return false;
    const physical = resource.owner === user.email || (resource.folder ? folders.get(resource.folder)?.shared : resource.shared);
    return physical && ((resource.createdByApp !== false && resource.owner === user.email) || grants.get(user.email)?.has(id));
  };
  const metadata = (id, user) => {
    if (!canRead(id, user)) throw Object.assign(new Error('File not authorized'), { status: 404 });
    const resource = folders.get(id) || files.get(id);
    return { id, name: resource.name || id, properties: resource.properties || {}, parents: resource.folder ? [resource.folder] : [],
      ownedByMe: resource.owner === user.email, capabilities: { canEdit: true, canTrash: resource.owner === user.email } };
  };
  const driveFor = (user) => ({
    getFolder: async id => metadata(id, user),
    getFile: async id => metadata(id, user),
    authorProperty: async email => `glossAuthor_${email.toLowerCase()}`,
    updateFolderProperties: async (id, properties) => Object.assign(folders.get(id).properties, properties),
    updateFileProperties: async (id, properties) => Object.assign(files.get(id).properties, properties),
    findPrivateFolder: async (workspace) => {
      const match = [...folders].find(([, folder]) => folder.workspace === workspace && folder.owner === user.email && !folder.shared);
      return match ? { id: match[0] } : null;
    },
    createPrivateFolder: async (workspace) => {
      const id = `private_${++next}`;
      folders.set(id, { workspace, owner: user.email, createdByApp: true, shared: false, properties: {} });
      return { id };
    },
    listAnnotationFiles: async (folder, props = {}) => {
      assert.ok(canRead(folder, user), 'private folder cannot be listed by another user');
      return [...files].filter(([id, file]) => file.folder === folder && file.json && canRead(id, user) &&
        Object.entries(props).every(([key, value]) => file.properties[key] === value))
        .map(([id]) => metadata(id, user));
    },
    readJson: async (id) => {
      assert.ok(canRead(id, user));
      return structuredClone(files.get(id).data);
    },
    createJson: async (folder, name, properties, data) => {
      if (failure({ folder, data, operation: 'create' })) throw new Error('Write failed');
      const id = `json_${++next}`;
      files.set(id, { folder, name, properties, owner: user.email, createdByApp: true, json: true, data: structuredClone(data) });
      return { id };
    },
    updateJson: async (id, data) => {
      const file = files.get(id);
      if (failure({ folder: file.folder, data, operation: 'update' })) throw new Error('Write failed');
      file.data = structuredClone(data);
      return { id };
    },
    createBinary: async (folder, name, properties, blob) => {
      const id = `image_${++next}`;
      files.set(id, { folder, name, properties, owner: user.email, createdByApp: true, blob });
      return { id };
    },
    readBlob: async (id) => {
      assert.ok(canRead(id, user));
      return files.get(id).blob;
    },
    trashFile: async (id) => { files.get(id).trashed = true; },
  });
  const ownDrive = driveFor(owner);
  const own = () => new AnnotationStore(ownDrive, 'workspace', owner);
  const peer = () => new AnnotationStore(driveFor(teammate), 'workspace', teammate);
  return { folders, files, ownDrive, own, peer, grant: (user, id) => grants.get(user.email).add(id), fail: (predicate) => { failure = predicate; } };
}

const notesIn = data => data?.pages?.flatMap((page) => page.annotations) || data?.annotations || [];
const sharedFile = ctx => [...ctx.files].find(([, file]) => file.properties?.glossKind === 'shared-author' && !file.trashed)?.[0];

async function addWithImage(ctx) {
  const store = ctx.own();
  const folder = await store.privateFolder(true);
  const image = await ctx.ownDrive.createBinary(folder, 'screen.jpg', {}, new Blob(['jpeg bytes'], { type: 'image/jpeg' }));
  const note = { ...annotation, body: [annotation.body,
    { type: 'Image', id: `https://drive.google.com/file/d/${image.id}/view`, format: 'image/jpeg', width: 10, height: 5 }] };
  return { note: await store.add(page, note), image: image.id };
}

test('new notes and screenshots are private, and another workspace member cannot load them', async () => {
  const ctx = setup();
  const { note, image } = await addWithImage(ctx);
  assert.equal(note.shared, false);
  assert.notEqual(ctx.files.get(image).folder, 'workspace');
  assert.equal(ctx.folders.get(ctx.files.get(image).folder).shared, false);
  assert.equal((await ctx.own().visiblePages())[0].annotations[0].shared, false);
  assert.deepEqual(await ctx.peer().visiblePages(), []);
});

test('sharing and making private preserve content, use separate screenshot copies, and change what teammates can load', async () => {
  const ctx = setup();
  const { note, image } = await addWithImage(ctx);
  const shared = await ctx.own().setShared(page, note.id, true);
  const sharedImage = screenshotSources(shared)[0];
  assert.equal(shared.shared, true);
  assert.deepEqual(shared.creator, owner);
  assert.deepEqual(shared.target, annotation.target);
  assert.deepEqual(shared.body[0], annotation.body);
  assert.notEqual(sharedImage, image);
  assert.match(sharedImage, /^data:image\/jpeg;base64,/);
  assert.equal(await dataUrlToBlob(sharedImage).text(), 'jpeg bytes');
  assert.equal(ctx.files.get(image).trashed, true);
  assert.deepEqual(await ctx.peer().visiblePages(), []);
  assert.deepEqual((await ctx.peer().accessInfo()).missingFileIds, [sharedFile(ctx)]);
  ctx.grant(teammate, sharedFile(ctx));
  assert.equal((await ctx.peer().visiblePages())[0].annotations[0].id, note.id);
  const privateNote = await ctx.own().setShared(page, note.id, false);
  const privateImage = screenshotFileIds(privateNote)[0];
  assert.equal(privateNote.shared, false);
  assert.notEqual(privateImage, sharedImage);
  assert.equal(ctx.folders.get(ctx.files.get(privateImage).folder).shared, false);
  assert.deepEqual(await ctx.peer().visiblePages(), []);
  assert.equal((await ctx.own().visiblePages())[0].annotations[0].shared, false);
});

test('legacy notes stay shared, and one author cannot change or delete another author’s note', async () => {
  const ctx = setup();
  delete ctx.folders.get('workspace').properties.glossFormat;
  const file = await ctx.ownDrive.createJson('workspace', 'old.json', { userEmail: owner.email, urlHash: page.urlHash },
    { ...page, user: owner, annotations: [annotation] });
  ctx.grant(teammate, file.id);
  assert.equal((await ctx.peer().visiblePages())[0].annotations[0].shared, true);
  await assert.rejects(ctx.peer().setShared(page, annotation.id, false), { code: 'forbidden' });
  await assert.rejects(ctx.peer().remove(page, annotation.id), { code: 'forbidden' });
  assert.equal((await ctx.peer().visiblePages())[0].annotations.length, 1);
});

test('legacy workspaces query shared files for the requested page only', async () => {
  const ctx = setup();
  delete ctx.folders.get('workspace').properties.glossFormat;
  const queries = [];
  const store = ctx.own();
  const list = store.drive.listAnnotationFiles;
  store.drive = { ...store.drive, listAnnotationFiles: async (folder, props) => { queries.push({ folder, props }); return list(folder, props); } };
  await store.visiblePages({ urlHash: page.urlHash });
  assert.equal(queries.find((q) => q.folder === 'workspace').props.urlHash, page.urlHash);
});

test('failed sharing writes leave the private original intact and clean up copied screenshots', async () => {
  const ctx = setup();
  const { note, image } = await addWithImage(ctx);
  ctx.fail(({ folder }) => folder === 'workspace');
  await assert.rejects(ctx.own().setShared(page, note.id, true), /Write failed/);
  assert.deepEqual(await ctx.peer().visiblePages(), []);
  assert.equal((await ctx.own().visiblePages())[0].annotations[0].shared, false);
  assert.ok(!ctx.files.get(image).trashed);
  assert.ok([...ctx.files.values()].filter((file) => file.folder === 'workspace' && file.blob).every((file) => file.trashed));
});

test('a failed removal rolls back the destination and preserves unrelated shared annotations', async () => {
  const ctx = setup();
  const other = { ...annotation, id: 'other', body: { type: 'TextualBody', value: 'Existing shared note' } };
  const file = await ctx.ownDrive.createJson('workspace', 'shared.json', { userEmail: owner.email, glossKind: 'shared-author' },
    { version: 2, user: owner, pages: [{ ...page, annotations: [other] }] });
  ctx.grant(teammate, file.id);
  const { note, image } = await addWithImage(ctx);
  ctx.fail(({ folder, data }) => folder.startsWith('private_') && !notesIn(data).some((a) => a.id === note.id));
  await assert.rejects(ctx.own().setShared(page, note.id, true), /Write failed/);
  const visible = (await ctx.peer().visiblePages())[0].annotations;
  assert.deepEqual(visible.map((a) => a.id), ['other']);
  assert.deepEqual(visible[0].body, other.body);
  assert.ok(!ctx.files.get(image).trashed);
  assert.equal((await ctx.own().visiblePages())[0].annotations.find((a) => a.id === note.id).shared, false);
});

test('repeating a sharing request is idempotent and private deletion leaves shared notes intact', async () => {
  const ctx = setup();
  const { note } = await addWithImage(ctx);
  await ctx.own().setShared(page, note.id, true);
  ctx.grant(teammate, sharedFile(ctx));
  const before = ctx.files.size;
  await ctx.own().setShared(page, note.id, true);
  assert.equal(ctx.files.size, before);
  const other = { ...annotation, id: 'private-other' };
  const privateNote = await ctx.own().add(page, other);
  await ctx.own().remove(page, privateNote.id);
  assert.deepEqual((await ctx.peer().visiblePages())[0].annotations.map((a) => a.id), [note.id]);
  assert.deepEqual(await ctx.own().visiblePages({ urlHash: 'another_page' }), []);
});

test('new annotations use the authenticated author and cannot request automatic sharing', async () => {
  const ctx = setup();
  const saved = await ctx.own().add(page, { ...annotation, creator: teammate, shared: true });
  assert.deepEqual(saved.creator, owner);
  assert.equal(saved.shared, false);
  assert.deepEqual(await ctx.peer().visiblePages(), []);
});

test('an incomplete rollback reports the shared state honestly and keeps referenced images available', async () => {
  const ctx = setup();
  const { note } = await addWithImage(ctx);
  ctx.fail(({ folder, data }) => !notesIn(data).some((a) => a.id === note.id) &&
    (folder === 'workspace' || folder.startsWith('private_')));
  await assert.rejects(ctx.own().setShared(page, note.id, true), { code: 'sharing-incomplete' });
  const visible = (await ctx.own().visiblePages())[0].annotations[0];
  assert.equal(visible.shared, true);
  assert.match(screenshotSources(visible)[0], /^data:image\/jpeg;base64,/);
  assert.ok(!ctx.files.get(sharedFile(ctx)).trashed);
});

test('one teammate file grant covers future pages and screenshots, without authorizing unrelated files', async () => {
  const ctx = setup();
  const { note } = await addWithImage(ctx);
  await ctx.own().setShared(page, note.id, true);
  const id = sharedFile(ctx);
  ctx.grant(teammate, id);
  const otherPage = { url: 'https://example.com/privacy', title: 'Privacy', urlHash: 'privacy_hash' };
  const other = { ...note, id: 'another-note', target: { source: otherPage.url }, body: note.body[0] };
  await ctx.own().add(otherPage, other);
  await ctx.own().setShared(otherPage, other.id, true);
  assert.equal(sharedFile(ctx), id);
  const visible = await ctx.peer().visiblePages();
  assert.equal(visible.length, 2);
  assert.equal(visible.flatMap((page) => page.annotations).length, 2);
  assert.match(screenshotSources(visible.find((p) => p.url === page.url).annotations[0])[0], /^data:/);
  assert.equal((await ctx.peer().accessInfo()).missingFileIds.length, 0);
  const unrelated = await ctx.ownDrive.createJson('workspace', 'unrelated.json', {}, { confidential: true });
  assert.ok(!visible.some((page) => page.url === unrelated.id));
  await assert.rejects(ctx.peer().drive.getFile(unrelated.id), { status: 404 });
});

test('upgrading keeps legacy files intact and publishes authors with their exact notes and screenshot bytes', async () => {
  const ctx = setup();
  delete ctx.folders.get('workspace').properties.glossFormat;
  const image = await ctx.ownDrive.createBinary('workspace', 'old.jpg', {}, new Blob(['legacy image'], { type: 'image/jpeg' }));
  const legacy = { ...annotation, creator: teammate, body: [annotation.body,
    { type: 'Image', id: `https://drive.google.com/file/d/${image.id}/view`, format: 'image/jpeg', width: 10, height: 5 }] };
  const data = { ...page, user: teammate, annotations: [legacy] };
  const file = await ctx.ownDrive.createJson('workspace', 'old.json', { urlHash: page.urlHash, userEmail: teammate.email }, data);
  assert.equal((await upgradePlan(ctx.ownDrive, 'workspace')).legacyNotes, 1);
  const result = await upgradeSharedWorkspace(ctx.ownDrive, 'workspace', owner);
  assert.equal(result.notes, 1);
  assert.equal(result.legacyFilesPreserved, 1);
  assert.deepEqual(ctx.files.get(file.id).data, data);
  assert.ok(!ctx.files.get(image.id).trashed);
  assert.equal(ctx.files.get(file.id).properties.glossKind, 'legacy-archive');
  assert.equal(ctx.folders.get('workspace').properties.glossFormat, '2');
  ctx.grant(teammate, sharedFile(ctx));
  const visible = (await ctx.peer().visiblePages())[0].annotations[0];
  assert.deepEqual(visible.creator, teammate);
  assert.deepEqual(visible.target, legacy.target);
  assert.deepEqual(visible.body[0], annotation.body);
  assert.equal(await dataUrlToBlob(screenshotSources(visible)[0]).text(), 'legacy image');
});

test('an author must authorize an admin-created author file before writing, instead of creating a duplicate', async () => {
  const ctx = setup();
  const file = await ctx.ownDrive.createJson('workspace', 'author.json', { glossKind: 'shared-author', userEmail: teammate.email },
    { version: 2, workspaceId: 'workspace', user: teammate, pages: [{ ...page, annotations: [{ ...annotation, creator: teammate }] }] });
  await ctx.ownDrive.updateFolderProperties('workspace', { [await ctx.ownDrive.authorProperty(teammate.email)]: file.id });
  await assert.rejects(ctx.peer().sharedBucket(page), { code: 'shared-access' });
  assert.equal(ctx.files.size, 1);
  ctx.grant(teammate, file.id);
  assert.equal((await ctx.peer().sharedBucket(page)).annotations.length, 1);
});

test('a failed upgrade readback preserves legacy source contents and keeps legacy format active', async () => {
  const ctx = setup();
  delete ctx.folders.get('workspace').properties.glossFormat;
  const data = { ...page, user: owner, annotations: [annotation] };
  const original = await ctx.ownDrive.createJson('workspace', 'legacy.json', { userEmail: owner.email, urlHash: page.urlHash }, data);
  const read = ctx.ownDrive.readJson;
  ctx.ownDrive.readJson = async id => {
    const value = await read(id);
    return ctx.files.get(id).properties.glossKind === 'shared-author' ? { ...value, pages: [] } : value;
  };
  await assert.rejects(upgradeSharedWorkspace(ctx.ownDrive, 'workspace', owner), /verification failed/);
  assert.deepEqual(ctx.files.get(original.id).data, data);
  assert.equal(ctx.files.get(original.id).properties.glossKind, undefined);
  assert.notEqual(ctx.folders.get('workspace').properties.glossFormat, '2');
  assert.equal(ctx.folders.get('workspace').properties.glossUpgradeState, null);
});

test('sharing refuses screenshot files outside the annotation storage folder', async () => {
  const ctx = setup();
  const foreign = await ctx.ownDrive.createBinary('workspace', 'foreign.jpg', {}, new Blob(['foreign'], { type: 'image/jpeg' }));
  const note = await ctx.own().add(page, { ...annotation, body: [annotation.body,
    { type: 'Image', id: `https://drive.google.com/file/d/${foreign.id}/view`, format: 'image/jpeg' }] });
  await assert.rejects(ctx.own().setShared(page, note.id, true), { code: 'bad-image' });
  assert.equal((await ctx.own().visiblePages())[0].annotations[0].shared, false);
  assert.equal(sharedFile(ctx), undefined);
});
