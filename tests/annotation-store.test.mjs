import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnnotationStore } from '../extension/annotation-store.js';
import { screenshotFileIds } from '../extension/images.js';

const owner = { email: 'owner@example.com', name: 'Owner' };
const teammate = { email: 'teammate@example.com', name: 'Teammate' };
const page = { url: 'https://example.com/trust', title: 'Trust', urlHash: 'trust_hash' };
const annotation = { id: 'urn:uuid:11111111-1111-4111-8111-111111111111', created: '2026-12-03T12:00:00Z', creator: owner,
  body: { type: 'TextualBody', value: 'Review the policy', format: 'text/plain' },
  target: { source: page.url, selector: [{ type: 'TextQuoteSelector', exact: 'Controlled access' }] } };

function setup() {
  const folders = new Map([['workspace', { shared: true }]]);
  const files = new Map();
  let next = 0;
  let failure = () => false;
  const canRead = (folder, user) => folders.get(folder)?.shared || folders.get(folder)?.owner === user.email;
  const driveFor = (user) => ({
    findPrivateFolder: async (workspace) => {
      const match = [...folders].find(([, folder]) => folder.workspace === workspace && folder.owner === user.email && !folder.shared);
      return match ? { id: match[0] } : null;
    },
    createPrivateFolder: async (workspace) => {
      const id = `private_${++next}`;
      folders.set(id, { workspace, owner: user.email, shared: false });
      return { id };
    },
    listAnnotationFiles: async (folder, props = {}) => {
      assert.ok(canRead(folder, user), 'private folder cannot be listed by another user');
      return [...files].filter(([, file]) => file.folder === folder && file.json && !file.trashed &&
        Object.entries(props).every(([key, value]) => file.properties[key] === value))
        .map(([id, file]) => ({ id, properties: file.properties }));
    },
    readJson: async (id) => {
      assert.ok(canRead(files.get(id).folder, user));
      return structuredClone(files.get(id).data);
    },
    createJson: async (folder, name, properties, data) => {
      if (failure({ folder, data, operation: 'create' })) throw new Error('Write failed');
      const id = `json_${++next}`;
      files.set(id, { folder, name, properties, json: true, data: structuredClone(data) });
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
      files.set(id, { folder, name, properties, blob });
      return { id };
    },
    readBlob: async (id) => {
      assert.ok(canRead(files.get(id).folder, user));
      return files.get(id).blob;
    },
    trashFile: async (id) => { files.get(id).trashed = true; },
  });
  const ownDrive = driveFor(owner);
  const own = () => new AnnotationStore(ownDrive, 'workspace', owner);
  const peer = () => new AnnotationStore(driveFor(teammate), 'workspace', teammate);
  return { folders, files, ownDrive, own, peer, fail: (predicate) => { failure = predicate; } };
}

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
  const sharedImage = screenshotFileIds(shared)[0];
  assert.equal(shared.shared, true);
  assert.deepEqual(shared.creator, owner);
  assert.deepEqual(shared.target, annotation.target);
  assert.deepEqual(shared.body[0], annotation.body);
  assert.notEqual(sharedImage, image);
  assert.equal(ctx.files.get(sharedImage).folder, 'workspace');
  assert.equal(await ctx.files.get(sharedImage).blob.text(), 'jpeg bytes');
  assert.equal(ctx.files.get(image).trashed, true);
  assert.equal((await ctx.peer().visiblePages())[0].annotations[0].id, note.id);
  const privateNote = await ctx.own().setShared(page, note.id, false);
  const privateImage = screenshotFileIds(privateNote)[0];
  assert.equal(privateNote.shared, false);
  assert.notEqual(privateImage, sharedImage);
  assert.equal(ctx.folders.get(ctx.files.get(privateImage).folder).shared, false);
  assert.equal(ctx.files.get(sharedImage).trashed, true);
  assert.deepEqual(await ctx.peer().visiblePages(), []);
  assert.equal((await ctx.own().visiblePages())[0].annotations[0].shared, false);
});

test('legacy notes stay shared, and one author cannot change or delete another author’s note', async () => {
  const ctx = setup();
  await ctx.ownDrive.createJson('workspace', 'old.json', { userEmail: owner.email, urlHash: page.urlHash },
    { ...page, user: owner, annotations: [annotation] });
  assert.equal((await ctx.peer().visiblePages())[0].annotations[0].shared, true);
  await assert.rejects(ctx.peer().setShared(page, annotation.id, false), { code: 'forbidden' });
  await assert.rejects(ctx.peer().remove(page, annotation.id), { code: 'forbidden' });
  assert.equal((await ctx.peer().visiblePages())[0].annotations.length, 1);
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
  await ctx.ownDrive.createJson('workspace', 'old.json', { userEmail: owner.email, urlHash: page.urlHash },
    { ...page, user: owner, annotations: [other] });
  const { note, image } = await addWithImage(ctx);
  ctx.fail(({ folder, data }) => folder.startsWith('private_') && !data.annotations.some((a) => a.id === note.id));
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
  ctx.fail(({ folder, data }) => !data.annotations.some((a) => a.id === note.id) &&
    (folder === 'workspace' || folder.startsWith('private_')));
  await assert.rejects(ctx.own().setShared(page, note.id, true), { code: 'sharing-incomplete' });
  const visible = (await ctx.own().visiblePages())[0].annotations[0];
  assert.equal(visible.shared, true);
  assert.ok(!ctx.files.get(screenshotFileIds(visible)[0]).trashed);
});
