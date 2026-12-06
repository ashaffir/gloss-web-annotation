import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../extension/drive.js', import.meta.url), 'utf8');
const redirectUri = 'https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/';
const scope = 'https://www.googleapis.com/auth/drive.file';

async function setup() {
  const storage = {};
  const local = {};
  const flows = [];
  const requests = [];
  const user = { emailAddress: 'reader@example.com', displayName: 'Reader' };
  globalThis.chrome = {
    runtime: { getManifest: () => ({ oauth2: { client_id: 'test-client', scopes: [scope] } }) },
    storage: { session: {
      get: async key => ({ [key]: storage[key] }),
      set: async data => Object.assign(storage, data),
      remove: async key => { delete storage[key]; },
    }, local: {
      get: async key => ({ [key]: local[key] }),
      set: async data => Object.assign(local, data),
    } },
    identity: {
      getRedirectURL: () => redirectUri,
      launchWebAuthFlow: async options => {
        flows.push(options);
        return callback(options, `token-${flows.length}`);
      },
      clearAllCachedAuthTokens: async () => {},
    },
  };
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return Response.json({ user });
  };
  const drive = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${crypto.randomUUID()}`);
  return { drive, storage, local, flows, requests };
}

function callback(options, token = 'token', changes = {}) {
  const state = new URL(options.url).searchParams.get('state');
  const fields = new URLSearchParams({ state, access_token: token, expires_in: '3600', scope, ...changes });
  return `${redirectUri}#${fields}`;
}

test('signed-out background reads do not open a sign-in window', async () => {
  const { drive, flows, requests } = await setup();
  await assert.rejects(drive.getUser(), { code: 'auth' });
  assert.equal(flows.length, 0);
  assert.equal(requests.length, 0);
});

test('sign-in uses the HTTPS callback and reuses a session token', async () => {
  const { drive, storage, flows, requests } = await setup();
  assert.deepEqual(await drive.signIn(), { email: 'reader@example.com', name: 'Reader' });
  await drive.getUser();
  assert.equal(flows.length, 1);
  const params = new URL(flows[0].url).searchParams;
  assert.equal(params.get('redirect_uri'), redirectUri);
  assert.equal(params.get('response_type'), 'token');
  assert.equal(params.get('prompt'), 'select_account');
  assert.equal(params.get('scope'), scope);
  assert.equal(params.get('include_granted_scopes'), 'false');
  assert.equal(flows[0].interactive, true);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer token-1');
  assert.ok(storage.googleAuth.expiresAt > Date.now());
});

test('simultaneous sign-in requests share one authorization flow', async () => {
  const { drive, flows } = await setup();
  await Promise.all([drive.signIn(), drive.signIn()]);
  assert.equal(flows.length, 1);
});

test('expired session tokens renew without opening interactive consent', async () => {
  const { drive, storage, flows } = await setup();
  storage.googleAuth = { token: 'expired', scope, expiresAt: 0 };
  await drive.getUser();
  assert.equal(flows[0].interactive, false);
  assert.equal(new URL(flows[0].url).searchParams.get('prompt'), 'none');
});

test('a rejected token is replaced and the API request is retried once', async () => {
  const { drive, storage, flows } = await setup();
  storage.googleAuth = { token: 'rejected', scope, expiresAt: Date.now() + 3600000 };
  const headers = [];
  globalThis.fetch = async (_url, options) => {
    headers.push(options.headers.Authorization);
    return headers.length === 1 ? new Response('', { status: 401 }) : Response.json({ user: { emailAddress: 'reader@example.com' } });
  };
  await drive.getUser();
  assert.deepEqual(headers, ['Bearer rejected', 'Bearer token-1']);
  assert.equal(flows.length, 1);
});

for (const failure of ['state', 'origin', 'path', 'expiry', 'denied']) {
  test(`rejects an OAuth response with invalid ${failure}`, async () => {
    const { drive, storage, requests } = await setup();
    chrome.identity.launchWebAuthFlow = async options => {
      if (failure === 'state') return callback(options, 'token', { state: 'wrong' });
      if (failure === 'origin') return callback(options).replace(new URL(redirectUri).origin, 'https://other.example');
      if (failure === 'path') return callback(options).replace('/#', '/wrong#');
      if (failure === 'expiry') return callback(options, 'token', { expires_in: 'invalid' });
      return callback(options, '', { error: 'access_denied' });
    };
    await assert.rejects(drive.signIn(), { code: 'auth' });
    assert.equal(storage.googleAuth, undefined);
    assert.equal(requests.length, 0);
  });
}

test('sign-out removes the session and stops background authorization', async () => {
  const { drive, storage, flows } = await setup();
  await drive.signIn();
  await drive.signOut();
  assert.equal(storage.googleAuth, undefined);
  await assert.rejects(drive.getUser(), { code: 'auth' });
  assert.equal(flows.length, 1);
});

test('sign-out during authorization cannot restore the session', async () => {
  const { drive, storage } = await setup();
  let complete;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  chrome.identity.launchWebAuthFlow = options => new Promise(resolve => {
    complete = () => resolve(callback(options));
    started();
  });
  const signingIn = drive.signIn();
  const rejected = assert.rejects(signingIn, { code: 'auth' });
  await ready;
  await drive.signOut();
  complete();
  await rejected;
  assert.equal(storage.googleAuth, undefined);
});

async function signedIn() {
  const ctx = await setup();
  ctx.storage.googleAuth = { token: 'live', scope, expiresAt: Date.now() + 3600000 };
  return ctx;
}

test('screenshot upload sends metadata and image bytes as one multipart request', async () => {
  const { drive, requests } = await signedIn();
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return Response.json({ id: 'img123' });
  };
  const image = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' });
  const file = await drive.createBinary('folder_1', 'screenshot__x.jpg', { glossKind: 'screenshot' }, image);
  assert.equal(file.id, 'img123');
  const { url, options } = requests[0];
  assert.match(url, /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?uploadType=multipart/);
  assert.match(options.headers['Content-Type'], /^multipart\/related; boundary=/);
  const body = new Uint8Array(await options.body.arrayBuffer());
  const text = Buffer.from(body).toString('latin1');
  assert.ok(text.includes('"parents":["folder_1"]'));
  assert.ok(text.includes('"mimeType":"image/jpeg"'));
  assert.ok(text.includes('"glossKind":"screenshot"'));
  assert.ok(text.includes('\xff\xd8\xff\x00'));
});

test('trashing a screenshot moves it to the Drive trash', async () => {
  const { drive, requests } = await signedIn();
  await drive.trashFile('img_123');
  assert.equal(requests[0].options.method, 'PATCH');
  assert.match(requests[0].url, /\/files\/img_123\?/);
  assert.deepEqual(JSON.parse(requests[0].options.body), { trashed: true });
});

for (const badId of ['../other', 'a/b', "x' or 'y", '']) {
  test(`screenshot calls reject invalid file id ${JSON.stringify(badId)} without a request`, async () => {
    const { drive, requests } = await signedIn();
    await assert.rejects(drive.readBlob(badId), { code: 'bad-id' });
    await assert.rejects(drive.trashFile(badId), { code: 'bad-id' });
    assert.equal(requests.length, 0);
  });
}

test('sharing a workspace adds the person as editor and sends Google’s notification with our message', async () => {
  const { drive, requests } = await signedIn();
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return Response.json({ id: 'perm1' });
  };
  await drive.shareFolder('folder_1', 'new@acme.com', 'Hi & welcome\nStep 1');
  const url = new URL(requests[0].url);
  assert.equal(url.pathname, '/drive/v3/files/folder_1/permissions');
  assert.equal(url.searchParams.get('sendNotificationEmail'), 'true');
  assert.equal(url.searchParams.get('emailMessage'), 'Hi & welcome\nStep 1');
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].options.body), { type: 'user', role: 'writer', emailAddress: 'new@acme.com' });
});

test('workspace folders are tagged and found by the glossWorkspace property', async () => {
  const { drive, requests } = await signedIn();
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return Response.json({ files: [{ id: 'f1', name: 'Research notes' }] });
  };
  await drive.tagWorkspaceFolder('f1');
  assert.deepEqual(JSON.parse(requests[0].options.body), { properties: { glossWorkspace: '1' } });
  const folders = await drive.listWorkspaceFolders();
  assert.deepEqual(folders, [{ id: 'f1', name: 'Research notes' }]);
  const q = new URL(requests[1].url).searchParams;
  assert.match(q.get('q'), /properties has \{ key='glossWorkspace' and value='1' \}/);
  assert.equal(q.get('corpora'), 'allDrives');
});

test('a failed Drive call reports its HTTP status', async () => {
  const { drive } = await signedIn();
  globalThis.fetch = async () => new Response('forbidden', { status: 403 });
  await assert.rejects(drive.shareFolder('folder_1', 'x@acme.com', 'm'), { status: 403, code: 'drive' });
});

test('workspace annotation listing includes all authors and paginates without loading screenshot files', async () => {
  const { drive, requests } = await signedIn();
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1
      ? Response.json({ files: [{ id: 'own' }], nextPageToken: 'next' })
      : Response.json({ files: [{ id: 'teammate' }] });
  };
  assert.deepEqual(await drive.listAnnotationFiles('workspace_1'), [{ id: 'own' }, { id: 'teammate' }]);
  const query = new URL(requests[0].url).searchParams.get('q');
  assert.match(query, /'workspace_1' in parents/);
  assert.match(query, /mimeType = 'application\/json'/);
  assert.doesNotMatch(query, /userEmail/);
  assert.equal(new URL(requests[1].url).searchParams.get('pageToken'), 'next');
});

test('private annotation folders are owned by the user, unshared, and created outside the workspace', async () => {
  const { drive, requests } = await signedIn();
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return options.method === 'POST' ? Response.json({ id: 'new_private' })
      : Response.json({ files: [{ id: 'already_shared', shared: true }, { id: 'private', shared: false }] });
  };
  assert.deepEqual(await drive.findPrivateFolder('workspace_1'), { id: 'private', shared: false });
  const query = new URL(requests[0].url).searchParams.get('q');
  assert.match(query, /'me' in owners/);
  assert.match(query, /glossPrivateWorkspace/);
  await drive.createPrivateFolder('workspace_1');
  const data = JSON.parse(requests[1].options.body);
  assert.deepEqual(data.parents, ['root']);
  assert.deepEqual(data.properties, { glossPrivateWorkspace: 'workspace_1' });
  assert.equal(data.mimeType, 'application/vnd.google-apps.folder');
});

test('a cached full-Drive token is revoked and never used for a Drive request', async () => {
  const { drive, storage, requests, flows } = await setup();
  storage.googleAuth = { token: 'legacy-wide-token', expiresAt: Date.now() + 3600000 };
  await assert.rejects(drive.getUser(), { code: 'auth' });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://oauth2.googleapis.com/revoke');
  assert.equal(requests[0].options.body.get('token'), 'legacy-wide-token');
  assert.equal(flows.length, 0);
  assert.equal(storage.googleAuth, undefined);
});

test('a failed revoke of an expired old token still clears it so sign-in can continue', async () => {
  const { drive, storage, requests, flows } = await setup();
  storage.googleAuth = { token: 'legacy-expired-token', expiresAt: 0 };
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return url.includes('/revoke') ? new Response('', { status: 400 }) : Response.json({ user: { emailAddress: 'reader@example.com' } });
  };
  await drive.signIn();
  assert.equal(requests[0].url, 'https://oauth2.googleapis.com/revoke');
  assert.equal(flows.length, 1);
  assert.equal(storage.googleAuth.token, 'token-1');
});

test('first sign-in needs a single drive.file consent without revoking', async () => {
  const { drive, requests, flows } = await setup();
  await drive.signIn();
  assert.equal(flows.length, 1);
  assert.equal(requests.filter((r) => r.url.includes('/revoke')).length, 0);
});

test('a response containing broader permission is revoked rather than cached', async () => {
  const { drive, storage, requests } = await setup();
  chrome.identity.launchWebAuthFlow = async options => callback(options, 'broad-token', { scope: 'https://www.googleapis.com/auth/drive' });
  await assert.rejects(drive.signIn(), { code: 'auth' });
  assert.equal(storage.googleAuth, undefined);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://oauth2.googleapis.com/revoke');
});

test('Google-hosted picker requests explicit file access and returns only selected IDs', async () => {
  const { drive, flows } = await setup();
  chrome.identity.launchWebAuthFlow = async options => {
    flows.push(options);
    const result = callback(options);
    return new URL(options.url).searchParams.has('trigger_onepick')
      ? result.replace('/#', '/?picked_file_ids=file_a,file_b#') : result;
  };
  assert.deepEqual(await drive.pickFiles({ folders: false, fileIds: ['file_a', 'file_b'] }), ['file_a', 'file_b']);
  const params = new URL(flows.at(-1).url).searchParams;
  assert.equal(params.get('trigger_onepick'), 'true');
  assert.equal(params.get('prompt'), 'consent');
  assert.equal(params.get('scope'), scope);
  assert.equal(params.get('file_ids'), 'file_a,file_b');
  assert.equal(params.get('allow_multiple'), 'true');
});

for (const badId of ['../x', "f' or 'y"]) {
  test(`workspace calls reject invalid folder id ${JSON.stringify(badId)}`, async () => {
    const { drive, requests } = await signedIn();
    await assert.rejects(drive.shareFolder(badId, 'x@acme.com', 'm'), { code: 'bad-id' });
    await assert.rejects(drive.tagWorkspaceFolder(badId), { code: 'bad-id' });
    assert.equal(requests.length, 0);
  });
}
