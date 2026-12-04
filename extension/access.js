const $ = (id) => document.getElementById(id);
const send = async (msg) => {
  const result = await chrome.runtime.sendMessage(msg);
  if (result?.error) throw Object.assign(new Error(result.error), { code: result.code });
  return result;
};
let busy = false;

function status(text, failed = false) {
  $('status').textContent = text;
  $('status').className = failed ? 'error' : 'muted';
}

async function refresh() {
  let user;
  try { ({ user } = await send({ type: 'whoami' })); } catch {}
  $('account-name').textContent = user ? user.name || user.email : 'Sign in to continue';
  $('signin-panel').hidden = !!user;
  $('signed-in').hidden = !user;
  if (!user) return;
  const { folderId, folderName } = await send({ type: 'get-folder' });
  $('workspace-name').textContent = folderId ? `Connected to ${folderName || 'your workspace'}` : 'Choose your workspace';
  $('shared-panel').hidden = true;
  $('upgrade-panel').hidden = true;
  if (!folderId) return;
  let info;
  try { info = await send({ type: 'workspace-access' }); }
  catch (err) {
    if (['not-found', 'folder-access'].includes(err.code)) {
      $('folder').value ||= folderId;
      status('Choose your connected folder in Google Drive to authorize it.');
      return;
    }
    throw err;
  }
  $('shared-panel').hidden = info.needsUpgrade;
  $('authorize').disabled = !info.missingFileIds.length || busy;
  $('shared-summary').textContent = info.missingFileIds.length
    ? `${info.missingFileIds.length} shared author file(s) need authorization. ${info.accessibleAuthors} already available.`
    : `All ${info.accessibleAuthors} registered author file(s) are available. Refresh here when another teammate first shares a note.`;
  $('upgrade-panel').hidden = !info.needsUpgrade;
  $('owner-upgrade').hidden = !info.canUpgrade;
  $('upgrade-summary').textContent = info.canUpgrade
    ? 'Choose the empty-workspace option only for a folder that has never contained Gloss annotations.'
    : 'Ask the workspace owner to upgrade, then return here to authorize the shared author files.';
}

async function run(message, action) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('button').forEach((button) => { button.disabled = true; });
  status(message);
  try {
    const result = await action();
    busy = false;
    document.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    await refresh();
    if (result) status(result);
  } catch (err) {
    busy = false;
    document.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    await refresh().catch(() => {});
    status(err.message, true);
  }
}

$('folder').value = new URLSearchParams(location.search).get('folder') || '';
$('signin').addEventListener('click', () => run('Connecting to Google…', async () => {
  await send({ type: 'signin' });
}));
$('choose').addEventListener('click', () => run('Choose the workspace folder in Google Drive…', async () => {
  const result = await send({ type: 'pick-workspace', folder: $('folder').value });
  return `Connected to ${result.folderName}.`;
}));
$('create').addEventListener('click', () => run('Creating workspace…', async () => {
  const result = await send({ type: 'create-workspace', name: $('new-name').value });
  return `Created ${result.folderName}. Invite teammates from the Gloss toolbar.`;
}));
$('authorize').addEventListener('click', () => run('Choose the shared author files in Google Drive…', async () => {
  const result = await send({ type: 'authorize-shared' });
  return `Authorized ${result.approved} file(s). Open annotations to see the shared notes.`;
}));
$('upgrade').addEventListener('click', () => run('Select all Gloss notes and screenshots in this workspace…', async () => {
  const result = await send({ type: 'upgrade-workspace' });
  return `Upgraded ${result.notes} annotations for ${result.authors.length} author(s). Original files remain as shared backups.`;
}));
$('initialize').addEventListener('click', () => run('Initializing empty workspace…', async () => {
  await send({ type: 'upgrade-workspace', initialize: true });
  return 'Workspace ready. New notes stay private until you share them from the dashboard.';
}));
refresh().catch((err) => status(err.message, true));
