export const MAX_INVITES = 20;
const EMAIL = /^[^\s@,;<>"'()[\]\\]+@[^\s@,;<>"'()[\]\\]+\.[^\s@,;<>"'()[\]\\]{2,}$/;

export function parseEmails(text) {
  const tokens = String(text || '')
    .split(/[\s,;]+/)
    .map((t) => t.trim().replace(/^<|>$/g, '').toLowerCase())
    .filter(Boolean);
  const valid = [];
  const invalid = [];
  for (const token of new Set(tokens)) (token.length <= 254 && EMAIL.test(token) ? valid : invalid).push(token);
  return { valid, invalid };
}

export function validateInstallUrl(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && trimmed.length <= 500 ? url.href : null;
}

export function inviteMessage(inviter, workspaceName, installUrl, folderId = '') {
  const who = inviter?.name || inviter?.email || 'A teammate';
  return [
    `${who} invited you to the Gloss workspace "${workspaceName}".`,
    'Gloss lets you highlight and comment on web pages together.',
    '',
    installUrl ? `1. Get Gloss: ${installUrl}` : `1. Ask ${who} for the Gloss browser extension and install it.`,
    '2. Click the Gloss icon in your browser toolbar and sign in with Google.',
    `3. Open Workspace access in Gloss, then choose "${workspaceName}" in Google Drive.`,
    ...(folderId ? [`Workspace folder: https://drive.google.com/drive/folders/${folderId}`] : []),
    '4. Authorize the workspace’s gloss-shared__…json files to see teammates’ annotations.',
  ].join('\n');
}

export function sharedByLabel(folder) {
  if (folder?.ownedByMe) return 'Yours';
  const person = folder?.sharingUser || folder?.owners?.[0];
  return person ? `Shared by ${person.displayName || person.emailAddress}` : 'Shared drive';
}
