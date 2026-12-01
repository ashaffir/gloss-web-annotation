import * as drive from './drive.js';

const fileCache = new Map();
const writeQueues = new Map();
let currentUser = null;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg).then(sendResponse, (err) => {
    console.warn('🔴 [gloss]', msg.type, err);
    sendResponse({ error: err.message, code: err.code || 'unknown' });
  });
  return true;
});

async function handle(msg) {
  switch (msg.type) {
    case 'signin':
      currentUser = await drive.signIn();
      return { user: currentUser };
    case 'signout':
      await drive.signOut();
      currentUser = null;
      return { ok: true };
    case 'whoami':
      return { user: await me() };
    case 'set-folder':
      return setFolder(msg.folder);
    case 'get-folder':
      return chrome.storage.sync.get(['folderId', 'folderName']);
    case 'load':
      return load(msg.urlHash);
    case 'my-annotations':
      return myAnnotations();
    case 'add':
      return serialized(msg.urlHash, () => mutate(msg, (list) => [...list, msg.annotation]));
    case 'delete':
      return serialized(msg.urlHash, () => mutate(msg, (list) => list.filter((a) => a.id !== msg.id)));
    default:
      throw new Error(`Unknown message: ${msg.type}`);
  }
}

async function me() {
  if (!currentUser) currentUser = await drive.getUser();
  return currentUser;
}

function parseFolderId(input) {
  const trimmed = String(input || '').trim();
  const match = trimmed.match(/\/folders\/([\w-]+)/) || trimmed.match(/[?&]id=([\w-]+)/);
  return match ? match[1] : trimmed;
}

async function setFolder(input) {
  const folder = await drive.getFolder(parseFolderId(input));
  await chrome.storage.sync.set({ folderId: folder.id, folderName: folder.name });
  fileCache.clear();
  console.log('🟢 [gloss] shared folder set:', folder.name);
  return { folderId: folder.id, folderName: folder.name };
}

async function folderId() {
  const { folderId } = await chrome.storage.sync.get('folderId');
  if (!folderId) {
    const err = new Error('No shared folder configured');
    err.code = 'no-folder';
    throw err;
  }
  return folderId;
}

async function readCached(file) {
  const hit = fileCache.get(file.id);
  if (hit && hit.modifiedTime === file.modifiedTime) return hit.data;
  const data = await drive.readJson(file.id);
  fileCache.set(file.id, { modifiedTime: file.modifiedTime, data });
  return data;
}

async function load(urlHash) {
  const [folder, user] = await Promise.all([folderId(), me()]);
  const files = await drive.listAnnotationFiles(folder, { urlHash });
  const contents = await Promise.all(files.map(readCached));
  const annotations = contents.flatMap((c) => (Array.isArray(c?.annotations) ? c.annotations : []));
  return { user, annotations };
}

function serialized(key, fn) {
  const previous = writeQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  writeQueues.set(key, next);
  return next.finally(() => {
    if (writeQueues.get(key) === next) writeQueues.delete(key);
  });
}

async function myAnnotations() {
  const [folder, user] = await Promise.all([folderId(), me()]);
  const files = await drive.listAnnotationFiles(folder, { userEmail: user.email });
  const contents = await Promise.all(files.map(readCached));
  const pages = contents
    .filter((c) => c?.url && Array.isArray(c.annotations) && c.annotations.length)
    .map((c) => ({ url: c.url, title: c.title || '', annotations: c.annotations }));
  return { user, pages };
}

async function mutate({ urlHash, url, title }, change) {
  const [folder, user] = await Promise.all([folderId(), me()]);
  const [file] = await drive.listAnnotationFiles(folder, { urlHash, userEmail: user.email });
  const current = file ? await drive.readJson(file.id) : null;
  const data = {
    version: 1,
    url,
    title: title || current?.title || '',
    urlHash,
    user,
    annotations: change(current?.annotations || []),
  };
  const saved = file
    ? await drive.updateJson(file.id, data)
    : await drive.createJson(folder, `${urlHash}__${user.email}.json`, { urlHash, userEmail: user.email }, data);
  fileCache.set(saved.id, { modifiedTime: saved.modifiedTime, data });
  console.log('🟢 [gloss] saved', data.annotations.length, 'annotations for', url);
  return { ok: true };
}
