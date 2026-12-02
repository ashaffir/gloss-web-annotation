import * as drive from './drive.js';
import {
  CAPTURE_MAX_BYTES,
  blobToDataUrl,
  cropBox,
  dataUrlToBlob,
  imageBody,
  screenshotFileIds,
} from './images.js';
import { MAX_INVITES, inviteMessage, parseEmails, sharedByLabel, validateInstallUrl } from './workspace.js';

const ANNOTATION_ID = /^urn:uuid:([0-9a-f-]{36})$/;
const IMAGE_CACHE_LIMIT = 40;
const fileCache = new Map();
const imageCache = new Map();
const writeQueues = new Map();
let currentUser = null;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse, (err) => {
    console.warn('🔴 [gloss]', msg.type, err);
    sendResponse({ error: err.message, code: err.code || 'unknown' });
  });
  return true;
});

const TOGGLE_COMMAND = 'toggle-highlights';

async function updateBadge(hidden) {
  await chrome.action.setBadgeBackgroundColor({ color: '#646a80' });
  await chrome.action.setBadgeText({ text: hidden ? 'OFF' : '' });
}

chrome.storage.local.get('highlightsHidden').then(({ highlightsHidden }) => updateBadge(highlightsHidden));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'highlightsHidden' in changes) updateBadge(changes.highlightsHidden.newValue);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== TOGGLE_COMMAND) return;
  const { highlightsHidden } = await chrome.storage.local.get('highlightsHidden');
  await chrome.storage.local.set({ highlightsHidden: !highlightsHidden });
  console.log(highlightsHidden ? '🟢 [gloss] highlights shown' : '⚪ [gloss] highlights hidden');
});

function codedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function handle(msg, sender) {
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
    case 'workspaces':
      return listWorkspaces();
    case 'invite':
      return invite(msg.emails, msg.installUrl);
    case 'get-folder':
      return chrome.storage.sync.get(['folderId', 'folderName']);
    case 'load':
      return load(msg.urlHash);
    case 'my-annotations':
      return myAnnotations();
    case 'add':
      return serialized(msg.urlHash, () => addAnnotation(msg));
    case 'delete':
      return serialized(msg.urlHash, () => deleteAnnotation(msg));
    case 'capture':
      return capture(msg, sender);
    case 'screenshot':
      return screenshot(msg.fileId);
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
  await tagWorkspace(folder.id);
  return { folderId: folder.id, folderName: folder.name };
}

// Tagging lets teammates find the folder under "Workspaces shared with you"; it needs edit access, so failure is not fatal.
async function tagWorkspace(id) {
  try {
    await drive.tagWorkspaceFolder(id);
  } catch (err) {
    console.warn('🟠 [gloss] workspace folder not tagged:', err.message);
  }
}

async function listWorkspaces() {
  const [folders, { folderId: current }] = await Promise.all([drive.listWorkspaceFolders(), chrome.storage.sync.get('folderId')]);
  return {
    current: current || null,
    workspaces: folders.map((f) => ({ id: f.id, name: f.name, sharedBy: sharedByLabel(f) })),
  };
}

function inviteError(err) {
  if (err.status === 403) return 'You don’t have permission to share this folder.';
  if (err.status === 400) return 'Google couldn’t share with this address.';
  if (err.code === 'auth') return 'Sign in first.';
  return 'Couldn’t send the invite. Try again.';
}

async function invite(emailsText, installUrlInput) {
  const installUrl = validateInstallUrl(installUrlInput);
  if (installUrl === null) throw codedError('The install link must be an https:// address.', 'bad-link');
  const { valid, invalid } = parseEmails(emailsText);
  if (!valid.length && !invalid.length) throw codedError('Enter at least one email address.', 'no-emails');
  if (valid.length > MAX_INVITES) throw codedError(`Invite up to ${MAX_INVITES} people at a time.`, 'too-many');

  const [folder, user, { folderName }] = await Promise.all([folderId(), me(), chrome.storage.sync.get('folderName')]);
  await chrome.storage.sync.set({ installUrl });
  await tagWorkspace(folder);
  const message = inviteMessage(user, folderName || 'Gloss workspace', installUrl);

  const results = invalid.map((email) => ({ email, ok: false, error: 'Not a valid email address.' }));
  for (const email of valid) {
    if (email === user.email.toLowerCase()) {
      results.push({ email, ok: false, error: 'That’s you.' });
      continue;
    }
    try {
      await drive.shareFolder(folder, email, message);
      results.push({ email, ok: true });
      console.log('📨 [gloss] invited', email);
    } catch (err) {
      console.warn('🔴 [gloss] invite failed:', email, err.status);
      results.push({ email, ok: false, error: inviteError(err) });
    }
  }
  return { results };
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

async function addAnnotation(msg) {
  let annotation = msg.annotation;
  let screenshotId = null;
  if (msg.screenshot) {
    const uuid = ANNOTATION_ID.exec(annotation?.id || '')?.[1];
    if (!uuid) throw codedError('Invalid annotation id', 'bad-request');
    const blob = dataUrlToBlob(msg.screenshot);
    if (blob.type !== 'image/jpeg') throw codedError('Screenshots must be JPEG', 'bad-request');
    const bitmap = await createImageBitmap(blob);
    const folder = await folderId();
    const file = await drive.createBinary(folder, `screenshot__${uuid}.jpg`, { glossKind: 'screenshot', annotationId: annotation.id }, blob);
    screenshotId = file.id;
    annotation = { ...annotation, body: [annotation.body, imageBody(file.id, bitmap.width, bitmap.height)] };
    bitmap.close();
    console.log('📸 [gloss] screenshot uploaded', file.id);
  }
  try {
    await mutate(msg, (list) => [...list, annotation]);
  } catch (err) {
    if (screenshotId) await drive.trashFile(screenshotId).catch(() => {});
    throw err;
  }
  return { ok: true, annotation };
}

async function deleteAnnotation(msg) {
  let removed = [];
  const result = await mutate(msg, (list) => {
    removed = list.filter((a) => a.id === msg.id);
    return list.filter((a) => a.id !== msg.id);
  });
  for (const fileId of removed.flatMap(screenshotFileIds)) {
    imageCache.delete(fileId);
    await drive.trashFile(fileId).catch((err) => console.warn('🟠 [gloss] screenshot not removed:', fileId, err.message));
  }
  return result;
}

async function capture(msg, sender) {
  const tab = sender.tab;
  if (!tab?.active) throw codedError('Screenshots work only in the active tab', 'capture');
  const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const bitmap = await createImageBitmap(dataUrlToBlob(shot, CAPTURE_MAX_BYTES));
  try {
    const box = cropBox(msg.rect, msg.viewport, bitmap);
    if (!box) throw codedError('The captured area is empty', 'capture');
    const canvas = new OffscreenCanvas(box.dw, box.dh);
    canvas.getContext('2d').drawImage(bitmap, box.sx, box.sy, box.sw, box.sh, 0, 0, box.dw, box.dh);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
    return { dataUrl: await blobToDataUrl(blob), width: box.dw, height: box.dh };
  } finally {
    bitmap.close();
  }
}

async function screenshot(fileId) {
  if (!imageCache.has(fileId)) {
    const pending = drive.readBlob(fileId).then(blobToDataUrl);
    imageCache.set(fileId, pending);
    pending.catch(() => imageCache.delete(fileId));
    if (imageCache.size > IMAGE_CACHE_LIMIT) imageCache.delete(imageCache.keys().next().value);
  }
  return { dataUrl: await imageCache.get(fileId) };
}
