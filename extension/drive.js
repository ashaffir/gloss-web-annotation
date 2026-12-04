const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const ID_PATTERN = /^[\w-]+$/;
const AUTH_KEY = 'googleAuth';
const SCOPED_GRANTS_KEY = 'scopedDriveAccounts';
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
let tokenRequest = null;
let signInRequest = null;
let authGeneration = 0;

export class DriveError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function revokeToken(token) {
  const res = await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
  });
  if (!res.ok) throw new DriveError('Could not remove the previous Google access. Sign in again to retry.', 'auth');
}

function callbackFields(callback) {
  const fields = new URLSearchParams(callback.search);
  for (const [key, value] of new URLSearchParams(callback.hash.slice(1))) {
    if (fields.has(key) && fields.get(key) !== value) throw new Error('Conflicting sign-in response');
    fields.set(key, value);
  }
  return fields;
}

async function authorize(interactive, picker = null, loginHint = '') {
  const generation = authGeneration;
  const { [AUTH_KEY]: cached } = await chrome.storage.session.get(AUTH_KEY);
  if (!picker && cached?.scope === DRIVE_FILE_SCOPE && cached.token && cached.expiresAt > Date.now() + 60000) return cached.token;
  if (!interactive && !cached) throw new DriveError('Sign in with Google first', 'auth');
  if (cached?.token && cached.scope !== DRIVE_FILE_SCOPE) {
    await revokeToken(cached.token);
    await chrome.storage.session.remove(AUTH_KEY);
    if (!interactive) throw new DriveError('Reconnect Google to use limited file access.', 'auth');
  }

  const redirectUri = chrome.identity.getRedirectURL();
  const state = crypto.randomUUID();
  const { oauth2 } = chrome.runtime.getManifest();
  if (oauth2.scopes.length !== 1 || oauth2.scopes[0] !== DRIVE_FILE_SCOPE) {
    throw new DriveError('Gloss requires file-only Google Drive permission.', 'scope');
  }
  const params = new URLSearchParams({
    client_id: oauth2.client_id,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: DRIVE_FILE_SCOPE,
    state,
    include_granted_scopes: 'false',
    prompt: picker ? 'consent' : interactive ? 'select_account' : 'none',
  });
  if (loginHint) params.set('login_hint', loginHint);
  if (picker) {
    params.set('trigger_onepick', 'true');
    params.set('allow_multiple', String(!picker.folders));
    params.set('allow_folder_selection', String(!!picker.folders));
    params.set('mimetypes', picker.folders ? 'application/vnd.google-apps.folder' : picker.mimetypes || 'application/json');
    if (picker.fileIds?.length) {
      picker.fileIds.forEach(assertId);
      params.set('file_ids', picker.fileIds.join(','));
    }
  }
  try {
    const result = await chrome.identity.launchWebAuthFlow({
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
      interactive,
    });
    const callback = new URL(result);
    const expected = new URL(redirectUri);
    const fields = callbackFields(callback);
    if (callback.origin !== expected.origin || callback.pathname !== expected.pathname || fields.get('state') !== state) {
      throw new Error('Invalid sign-in response');
    }
    if (fields.has('error')) throw new Error(fields.get('error'));
    const token = fields.get('access_token');
    const lifetime = Number(fields.get('expires_in'));
    if (!token || !Number.isFinite(lifetime) || lifetime <= 0) throw new Error('Invalid access token');
    let scope = fields.get('scope');
    if (!scope) {
      const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?${new URLSearchParams({ access_token: token })}`);
      if (!info.ok) throw new Error('Could not verify Google permission');
      scope = (await info.json()).scope;
    }
    if (scope !== DRIVE_FILE_SCOPE) {
      await revokeToken(token);
      throw new Error('Google returned broader permission than requested');
    }
    if (generation !== authGeneration) throw new Error('Sign-in was cancelled');
    await chrome.storage.session.set({ [AUTH_KEY]: { token, scope, expiresAt: Date.now() + lifetime * 1000 } });
    if (picker) {
      const ids = (fields.get('picked_file_ids') || '').split(',').filter(Boolean);
      ids.forEach(assertId);
      return ids;
    }
    return token;
  } catch (err) {
    throw new DriveError(`Not signed in: ${err.message}`, 'auth');
  }
}

async function getToken(interactive) {
  if (tokenRequest) {
    try {
      return await tokenRequest;
    } catch (err) {
      if (!interactive) throw err;
    }
  }
  const pending = authorize(interactive);
  tokenRequest = pending;
  try {
    return await pending;
  } finally {
    if (tokenRequest === pending) tokenRequest = null;
  }
}

async function request(url, options = {}, { interactive = false, retried = false } = {}) {
  const token = await getToken(interactive);
  const res = await fetch(url, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 && !retried) {
    await chrome.storage.session.set({ [AUTH_KEY]: { expiresAt: 0 } });
    return request(url, options, { interactive, retried: true });
  }
  if (!res.ok) {
    const text = await res.text();
    throw new DriveError(`Drive ${res.status}: ${text.slice(0, 300)}`, res.status === 404 ? 'not-found' : 'drive', res.status);
  }
  return res;
}

function assertId(id) {
  if (!ID_PATTERN.test(id)) throw new DriveError(`Invalid id: ${id}`, 'bad-id');
}

export async function signIn() {
  if (signInRequest) return signInRequest;
  const generation = authGeneration;
  const pending = (async () => {
    const token = await getToken(true);
    let user = await getUser();
    const { [SCOPED_GRANTS_KEY]: accounts = [] } = await chrome.storage.local.get(SCOPED_GRANTS_KEY);
    if (generation !== authGeneration) throw new DriveError('Sign-in was cancelled', 'auth');
    if (!accounts.includes(user.email)) {
      const email = user.email;
      await revokeToken(token);
      await chrome.storage.session.remove(AUTH_KEY);
      if (generation !== authGeneration) throw new DriveError('Sign-in was cancelled', 'auth');
      await authorize(true, null, email);
      user = await getUser();
      if (user.email !== email || generation !== authGeneration) throw new DriveError('Reconnect using the same Google account.', 'auth');
      await chrome.storage.local.set({ [SCOPED_GRANTS_KEY]: [...accounts, email] });
    }
    return user;
  })();
  signInRequest = pending;
  try { return await pending; } finally { if (signInRequest === pending) signInRequest = null; }
}

export async function pickFiles(options = {}) {
  const user = await signIn();
  const ids = await authorize(true, options, user.email);
  if ((await getUser()).email !== user.email) {
    await signOut();
    throw new DriveError('Choose files using the Google account signed into Gloss.', 'auth');
  }
  return ids;
}

export async function signOut() {
  authGeneration++;
  tokenRequest = null;
  signInRequest = null;
  await chrome.storage.session.remove(AUTH_KEY);
  await chrome.identity.clearAllCachedAuthTokens();
}

export async function getUser() {
  const res = await request(`${API}/about?fields=user(displayName,emailAddress)`);
  const { user } = await res.json();
  return { email: user.emailAddress, name: user.displayName };
}

export async function getFolder(folderId) {
  assertId(folderId);
  const res = await request(`${API}/files/${folderId}?fields=id,name,mimeType,properties,ownedByMe,capabilities(canEdit)&supportsAllDrives=true`);
  const folder = await res.json();
  if (folder.mimeType !== 'application/vnd.google-apps.folder') {
    throw new DriveError('Not a folder', 'not-folder');
  }
  return folder;
}

export async function getFile(fileId) {
  assertId(fileId);
  const res = await request(`${API}/files/${fileId}?fields=id,name,mimeType,parents,properties,ownedByMe,capabilities(canEdit,canTrash)&supportsAllDrives=true`);
  return res.json();
}

export async function createWorkspace(name) {
  const res = await request(`${API}/files?fields=id,name`, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: ['root'],
      properties: { glossWorkspace: '1', glossFormat: '2' } }),
  });
  return res.json();
}

export async function authorProperty(email) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()));
  return 'glossAuthor_' + [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function updateFolderProperties(folderId, properties) {
  return updateFileProperties(folderId, properties);
}

export async function updateFileProperties(folderId, properties) {
  assertId(folderId);
  await request(`${API}/files/${folderId}?supportsAllDrives=true&fields=id`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ properties }),
  });
}

export async function findPrivateFolder(workspaceId) {
  assertId(workspaceId);
  const params = new URLSearchParams({
    q: `mimeType = 'application/vnd.google-apps.folder' and trashed = false and 'me' in owners and properties has { key='glossPrivateWorkspace' and value='${workspaceId}' }`,
    fields: 'files(id,shared)', pageSize: '100',
  });
  const res = await request(`${API}/files?${params}`);
  return (await res.json()).files?.find((file) => !file.shared) || null;
}

export async function createPrivateFolder(workspaceId) {
  assertId(workspaceId);
  const res = await request(`${API}/files?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name: 'Gloss private notes', mimeType: 'application/vnd.google-apps.folder',
      parents: ['root'], properties: { glossPrivateWorkspace: workspaceId } }),
  });
  return res.json();
}

const WORKSPACE_QUERY =
  "mimeType = 'application/vnd.google-apps.folder' and trashed = false and properties has { key='glossWorkspace' and value='1' }";

export async function listWorkspaceFolders() {
  const params = new URLSearchParams({
    q: WORKSPACE_QUERY,
    fields: 'files(id,name,ownedByMe,owners(displayName,emailAddress),sharingUser(displayName,emailAddress))',
    pageSize: '100',
    corpora: 'allDrives',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });
  const res = await request(`${API}/files?${params}`);
  return (await res.json()).files || [];
}

export async function tagWorkspaceFolder(folderId) {
  assertId(folderId);
  await request(`${API}/files/${folderId}?supportsAllDrives=true&fields=id`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ properties: { glossWorkspace: '1' } }),
  });
}

export async function shareFolder(folderId, emailAddress, emailMessage) {
  assertId(folderId);
  const params = new URLSearchParams({
    supportsAllDrives: 'true',
    sendNotificationEmail: 'true',
    emailMessage,
    fields: 'id',
  });
  const res = await request(`${API}/files/${folderId}/permissions?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ type: 'user', role: 'writer', emailAddress }),
  });
  return res.json();
}

export async function listAnnotationFiles(folderId, props = {}) {
  assertId(folderId);
  const clauses = [`'${folderId}' in parents`, 'trashed = false', "mimeType = 'application/json'"];
  for (const [key, value] of Object.entries(props)) {
    const safe = String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`properties has { key='${key}' and value='${safe}' }`);
  }
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'nextPageToken,files(id,modifiedTime,properties,parents,ownedByMe,capabilities(canEdit,canTrash))',
    pageSize: '1000',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const files = [];
  let pageToken;
  do {
    if (pageToken) params.set('pageToken', pageToken);
    const res = await request(`${API}/files?${params}`);
    const page = await res.json();
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

export async function readJson(fileId) {
  assertId(fileId);
  const res = await request(`${API}/files/${fileId}?alt=media&supportsAllDrives=true`);
  return res.json();
}

export async function createJson(folderId, name, properties, data) {
  assertId(folderId);
  const boundary = `wa-${crypto.randomUUID()}`;
  const metadata = { name, parents: [folderId], mimeType: 'application/json', properties };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(data)}\r\n` +
    `--${boundary}--`;
  const res = await request(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,modifiedTime`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return res.json();
}

export async function createBinary(folderId, name, properties, blob) {
  assertId(folderId);
  const boundary = `wa-${crypto.randomUUID()}`;
  const metadata = { name, parents: [folderId], mimeType: blob.type, properties };
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${blob.type}\r\n\r\n`,
    blob,
    `\r\n--${boundary}--`,
  ]);
  const res = await request(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return res.json();
}

export async function readBlob(fileId) {
  assertId(fileId);
  const res = await request(`${API}/files/${fileId}?alt=media&supportsAllDrives=true`);
  return res.blob();
}

export async function trashFile(fileId) {
  assertId(fileId);
  await request(`${API}/files/${fileId}?supportsAllDrives=true&fields=id`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ trashed: true }),
  });
}

export async function updateJson(fileId, data) {
  assertId(fileId);
  const res = await request(`${UPLOAD}/files/${fileId}?uploadType=media&supportsAllDrives=true&fields=id,modifiedTime`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(data),
  });
  return res.json();
}
