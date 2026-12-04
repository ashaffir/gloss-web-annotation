import { paintAvatar } from './color.js';

const $ = (id) => document.getElementById(id);
$('version').textContent = `v${chrome.runtime.getManifest().version}`;

const send = (msg) => chrome.runtime.sendMessage(msg);

function openAccess(folder = '') {
  chrome.tabs.create({ url: chrome.runtime.getURL(`access.html${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`) });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToTab(msg) {
  const tab = await activeTab();
  if (!tab?.id) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    return null;
  }
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

async function renderAccount() {
  const res = await send({ type: 'whoami' });
  signedIn = !res?.error;
  $('avatar').hidden = !signedIn;
  $('signin').hidden = signedIn;
  $('signout').hidden = !signedIn;
  if (signedIn) {
    paintAvatar($('avatar'), res.user);
    $('account-name').textContent = res.user.name || res.user.email;
    $('account-email').textContent = res.user.email;
  } else {
    $('account-name').textContent = 'Sign in to read and write notes';
    $('account-email').textContent = '';
  }
}

let signedIn = false;
let choosing = false;

function setFolderStatus(text, isError = false) {
  $('folder-status').className = isError ? 'error' : 'muted';
  $('folder-status').textContent = text;
}

function showWorkspacePanel(panel) {
  for (const id of ['ws-signed-out', 'ws-current', 'ws-invite', 'ws-choose']) $(id).hidden = id !== panel;
}

async function renderWorkspaceList(currentId) {
  const res = await send({ type: 'workspaces' });
  const list = $('ws-list');
  if (res?.error) {
    list.replaceChildren();
    $('ws-list-empty').hidden = true;
    return setFolderStatus('Couldn’t load workspaces. Paste a folder link instead.', true);
  }
  const others = res.workspaces.filter((w) => w.id !== currentId);
  list.replaceChildren(
    ...others.map((w) => {
      const join = document.createElement('button');
      join.textContent = 'Join';
      join.addEventListener('click', () => connect(w.id));
      const name = document.createElement('div');
      name.textContent = w.name;
      const by = document.createElement('div');
      by.className = 'ws-by';
      by.textContent = w.sharedBy;
      const text = document.createElement('div');
      text.className = 'ws-text';
      text.append(name, by);
      const li = document.createElement('li');
      li.append(text, join);
      return li;
    }),
  );
  $('ws-list-empty').hidden = others.length > 0;
}

async function renderWorkspace() {
  setFolderStatus('');
  if (!signedIn) return showWorkspacePanel('ws-signed-out');
  const { folderId, folderName } = await send({ type: 'get-folder' });
  if (folderId && !choosing) {
    $('ws-name').textContent = folderName || folderId;
    return showWorkspacePanel('ws-current');
  }
  showWorkspacePanel('ws-choose');
  $('ws-cancel').hidden = !folderId;
  $('folder').value = '';
  await renderWorkspaceList(folderId);
}

async function connect(folder) {
  setFolderStatus('Connecting…');
  const res = await send({ type: 'set-folder', folder });
  if (res?.error) {
    if (res.code === 'folder-access') {
      openAccess(folder);
      return setFolderStatus('Choose the folder in the Workspace access tab.');
    }
    return setFolderStatus(
      res.code === 'not-folder' ? 'That link isn’t a folder.' : res.code === 'not-found' ? 'Folder not found, or it isn’t shared with you.' : 'Couldn’t connect. Try again.',
      true,
    );
  }
  choosing = false;
  await renderWorkspace();
  setFolderStatus(`Connected to “${res.folderName}”`);
  await sendToTab({ type: 'refresh' });
  await renderPage();
  if (res.access?.needsUpgrade || res.access?.missingFileIds?.length) openAccess();
}

async function renderPage() {
  const status = await sendToTab({ type: 'status' });
  const page = $('page');
  $('orphans').replaceChildren();
  page.className = 'muted';
  if (!status) return (page.textContent = 'Gloss can’t run on this page.');
  if (status.error === 'no-folder') return (page.textContent = 'Connect a workspace folder to see notes here.');
  if (status.error === 'auth') return (page.textContent = 'Sign in to see notes on this page.');
  if (status.error) {
    page.className = 'error';
    return (page.textContent = status.error);
  }
  const { highlightsHidden } = await chrome.storage.local.get('highlightsHidden');
  if (highlightsHidden) return (page.textContent = `Highlights are hidden${status.total ? ` (${plural(status.total, 'note')} on this page)` : ''}.`);
  if (!status.total) return (page.textContent = 'No notes yet. Select text on the page to add one.');

  page.className = '';
  const strong = document.createElement('strong');
  strong.textContent = plural(status.total, 'note');
  page.replaceChildren(strong, ' on this page');
  if (status.orphans.length) {
    page.append(`, ${status.orphans.length} couldn’t be placed:`);
    for (const quote of status.orphans) {
      const li = document.createElement('li');
      li.textContent = `“${quote}”`;
      $('orphans').appendChild(li);
    }
  }
}

async function renderToggle() {
  const { highlightsHidden } = await chrome.storage.local.get('highlightsHidden');
  $('show-highlights').checked = !highlightsHidden;
  requestAnimationFrame(() => $('show-highlights').classList.add('ready'));
  const [command] = (await chrome.commands.getAll()).filter((c) => c.name === 'toggle-highlights');
  $('shortcut').textContent = command?.shortcut ? `Shortcut: ${command.shortcut}` : 'Set a shortcut in chrome://extensions/shortcuts';
}

$('show-highlights').addEventListener('change', async (event) => {
  await chrome.storage.local.set({ highlightsHidden: !event.target.checked });
  await renderPage();
});

$('signin').addEventListener('click', async () => {
  const res = await send({ type: 'signin' });
  if (res?.error) $('account-name').textContent = 'Sign-in didn’t complete. Try again.';
  else await renderAccount();
  await renderWorkspace();
  await sendToTab({ type: 'refresh' });
  await renderPage();
});

$('signout').addEventListener('click', async () => {
  await send({ type: 'signout' });
  await renderAccount();
  await renderWorkspace();
});

$('save-folder').addEventListener('click', () => connect($('folder').value));
$('ws-access').addEventListener('click', () => openAccess());
$('choose-drive').addEventListener('click', () => openAccess($('folder').value));

$('ws-switch').addEventListener('click', async () => {
  choosing = true;
  await renderWorkspace();
});

$('ws-cancel').addEventListener('click', async () => {
  choosing = false;
  await renderWorkspace();
});

$('invite-open').addEventListener('click', async () => {
  const { installUrl, folderName } = await chrome.storage.sync.get(['installUrl', 'folderName']);
  $('invite-ws-name').textContent = folderName || 'this workspace';
  $('invite-link').value = installUrl || '';
  $('invite-results').replaceChildren();
  $('invite-status').hidden = true;
  showWorkspacePanel('ws-invite');
  $('invite-emails').focus();
});

$('invite-cancel').addEventListener('click', () => {
  $('invite-emails').value = '';
  renderWorkspace();
});

$('invite-send').addEventListener('click', async () => {
  const button = $('invite-send');
  button.disabled = true;
  $('invite-status').hidden = false;
  $('invite-status').className = 'muted note-small';
  $('invite-status').textContent = 'Sending invites…';
  $('invite-results').replaceChildren();
  const res = await send({ type: 'invite', emails: $('invite-emails').value, installUrl: $('invite-link').value });
  button.disabled = false;
  if (res?.error) {
    $('invite-status').className = 'error note-small';
    $('invite-status').textContent = ['bad-link', 'no-emails', 'too-many'].includes(res.code) ? res.error : 'Couldn’t send invites. Try again.';
    return;
  }
  const sent = res.results.filter((r) => r.ok).length;
  $('invite-status').textContent = sent ? `Invited ${sent === 1 ? '1 person' : `${sent} people`}.` : 'No invites were sent.';
  $('invite-results').replaceChildren(
    ...res.results.map((r) => {
      const li = document.createElement('li');
      li.className = r.ok ? 'ok' : 'fail';
      li.textContent = r.ok ? `✓ ${r.email}` : `✕ ${r.email}: ${r.error}`;
      return li;
    }),
  );
  $('invite-emails').value = res.results.filter((r) => !r.ok).map((r) => r.email).join(', ');
});

$('dashboard').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
});

$('refresh').addEventListener('click', async () => {
  await sendToTab({ type: 'refresh' });
  await renderPage();
});

renderAccount().then(renderWorkspace);
renderToggle();
renderPage();
