import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_INVITES, inviteMessage, parseEmails, sharedByLabel, validateInstallUrl } from '../extension/workspace.js';

test('emails are split on commas, spaces, semicolons and newlines, deduplicated and lowercased', () => {
  const { valid, invalid } = parseEmails('Ann@Acme.com, bob@acme.com;\n<carol@acme.io>  ann@acme.com');
  assert.deepEqual(valid, ['ann@acme.com', 'bob@acme.com', 'carol@acme.io']);
  assert.deepEqual(invalid, []);
});

test('invalid addresses are reported, not sent', () => {
  const { valid, invalid } = parseEmails('good@acme.com, nope, a@b, x@y.z, evil"@acme.com, <script>@x.com');
  assert.deepEqual(valid, ['good@acme.com']);
  assert.deepEqual(invalid, ['nope', 'a@b', 'x@y.z', 'evil"@acme.com', 'script>@x.com']);
  assert.equal(parseEmails('').valid.length, 0);
  assert.equal(parseEmails(`${'a'.repeat(250)}@acme.com`).valid.length, 0);
});

test('invite limit is a sane number', () => {
  assert.ok(MAX_INVITES >= 5 && MAX_INVITES <= 50);
});

test('install link must be https', () => {
  assert.equal(validateInstallUrl(''), '');
  assert.equal(validateInstallUrl('  '), '');
  assert.equal(validateInstallUrl('https://chromewebstore.google.com/detail/gloss/abc'), 'https://chromewebstore.google.com/detail/gloss/abc');
  assert.equal(validateInstallUrl('http://example.com/gloss.zip'), null);
  assert.equal(validateInstallUrl('javascript:alert(1)'), null);
  assert.equal(validateInstallUrl('not a url'), null);
  assert.equal(validateInstallUrl(`https://example.com/${'a'.repeat(600)}`), null);
});

test('invite message names the inviter, workspace and steps', () => {
  const withLink = inviteMessage({ name: 'Dana Levi', email: 'dana@acme.com' }, 'Research notes', 'https://example.com/gloss', 'workspace_id');
  assert.match(withLink, /^Dana Levi invited you to the Gloss workspace "Research notes"\./);
  assert.match(withLink, /1\. Get Gloss: https:\/\/example\.com\/gloss/);
  assert.match(withLink, /choose "Research notes" in Google Drive/);
  assert.match(withLink, /https:\/\/drive.google.com\/drive\/folders\/workspace_id/);
  assert.match(withLink, /Authorize.*gloss-shared__/);
  const noLink = inviteMessage({ email: 'dana@acme.com' }, 'Research notes', '');
  assert.match(noLink, /Ask dana@acme\.com for the Gloss browser extension/);
});

test('workspace list labels who shared each folder', () => {
  assert.equal(sharedByLabel({ ownedByMe: true }), 'Yours');
  assert.equal(sharedByLabel({ sharingUser: { displayName: 'Dana', emailAddress: 'd@x.com' } }), 'Shared by Dana');
  assert.equal(sharedByLabel({ owners: [{ emailAddress: 'o@x.com' }] }), 'Shared by o@x.com');
  assert.equal(sharedByLabel({}), 'Shared drive');
});
