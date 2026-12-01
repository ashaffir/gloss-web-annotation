const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const ID_PATTERN = /^[\w-]+$/;

export class DriveError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

async function getToken(interactive) {
  try {
    const result = await chrome.identity.getAuthToken({ interactive });
    const token = typeof result === 'string' ? result : result?.token;
    if (!token) throw new Error('No token');
    return token;
  } catch (err) {
    throw new DriveError(`Not signed in: ${err.message}`, 'auth');
  }
}

async function request(url, options = {}, { interactive = false, retried = false } = {}) {
  const token = await getToken(interactive);
  const res = await fetch(url, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 && !retried) {
    await chrome.identity.removeCachedAuthToken({ token });
    return request(url, options, { interactive, retried: true });
  }
  if (!res.ok) {
    const text = await res.text();
    throw new DriveError(`Drive ${res.status}: ${text.slice(0, 300)}`, res.status === 404 ? 'not-found' : 'drive');
  }
  return res;
}

function assertId(id) {
  if (!ID_PATTERN.test(id)) throw new DriveError(`Invalid id: ${id}`, 'bad-id');
}

export async function signIn() {
  await getToken(true);
  return getUser();
}

export async function signOut() {
  await chrome.identity.clearAllCachedAuthTokens();
}

export async function getUser() {
  const res = await request(`${API}/about?fields=user(displayName,emailAddress)`);
  const { user } = await res.json();
  return { email: user.emailAddress, name: user.displayName };
}

export async function getFolder(folderId) {
  assertId(folderId);
  const res = await request(`${API}/files/${folderId}?fields=id,name,mimeType&supportsAllDrives=true`);
  const folder = await res.json();
  if (folder.mimeType !== 'application/vnd.google-apps.folder') {
    throw new DriveError('Not a folder', 'not-folder');
  }
  return folder;
}

export async function listAnnotationFiles(folderId, props) {
  assertId(folderId);
  const clauses = [`'${folderId}' in parents`, 'trashed = false'];
  for (const [key, value] of Object.entries(props)) {
    const safe = String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`properties has { key='${key}' and value='${safe}' }`);
  }
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'nextPageToken,files(id,modifiedTime,properties)',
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

export async function updateJson(fileId, data) {
  assertId(fileId);
  const res = await request(`${UPLOAD}/files/${fileId}?uploadType=media&supportsAllDrives=true&fields=id,modifiedTime`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(data),
  });
  return res.json();
}
