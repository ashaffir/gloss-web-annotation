import { paintAvatar } from './color.js';

const $ = (id) => document.getElementById(id);

const send = (msg) => chrome.runtime.sendMessage(msg);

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
  const signedIn = !res?.error;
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

async function renderFolder() {
  const { folderId, folderName } = await send({ type: 'get-folder' });
  if (!folderId) return;
  $('folder').value = folderId;
  $('folder-status').className = 'muted';
  $('folder-status').textContent = `Connected to “${folderName || folderId}”`;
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
  await sendToTab({ type: 'refresh' });
  await renderPage();
});

$('signout').addEventListener('click', async () => {
  await send({ type: 'signout' });
  await renderAccount();
});

$('save-folder').addEventListener('click', async () => {
  $('folder-status').className = 'muted';
  $('folder-status').textContent = 'Connecting…';
  const res = await send({ type: 'set-folder', folder: $('folder').value });
  if (res?.error) {
    $('folder-status').className = 'error';
    $('folder-status').textContent =
      res.code === 'not-folder' ? 'That link isn’t a folder.' : res.code === 'not-found' ? 'Folder not found, or it isn’t shared with you.' : res.error;
    return;
  }
  $('folder-status').textContent = `Connected to “${res.folderName}”`;
  await sendToTab({ type: 'refresh' });
  await renderPage();
});

$('dashboard').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
});

$('refresh').addEventListener('click', async () => {
  await sendToTab({ type: 'refresh' });
  await renderPage();
});

renderAccount();
renderToggle();
renderFolder();
renderPage();
