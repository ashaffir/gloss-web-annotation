import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../extension/drive.js', import.meta.url), 'utf8');
const redirectUri = 'https://hddbjjpbllaodagicelkgffdehjnpfcj.chromiumapp.org/';

async function setup() {
  const storage = {};
  const flows = [];
  const requests = [];
  const user = { emailAddress: 'reader@example.com', displayName: 'Reader' };
  globalThis.chrome = {
    runtime: { getManifest: () => ({ oauth2: { client_id: 'test-client', scopes: ['https://www.googleapis.com/auth/drive'] } }) },
    storage: { session: {
      get: async key => ({ [key]: storage[key] }),
      set: async data => Object.assign(storage, data),
      remove: async key => { delete storage[key]; },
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
  return { drive, storage, flows, requests };
}

function callback(options, token = 'token', changes = {}) {
  const state = new URL(options.url).searchParams.get('state');
  const fields = new URLSearchParams({ state, access_token: token, expires_in: '3600', ...changes });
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
  assert.equal(params.get('scope'), 'https://www.googleapis.com/auth/drive');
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
  storage.googleAuth = { token: 'expired', expiresAt: 0 };
  await drive.getUser();
  assert.equal(flows[0].interactive, false);
  assert.equal(new URL(flows[0].url).searchParams.get('prompt'), 'none');
});

test('a rejected token is replaced and the API request is retried once', async () => {
  const { drive, storage, flows } = await setup();
  storage.googleAuth = { token: 'rejected', expiresAt: Date.now() + 3600000 };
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
