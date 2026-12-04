import { paintAvatar } from './color.js';
import { noteText, screenshotSources } from './images.js';
import { authorOf, authorsFor, filterAnnotationPages, quoteOf } from './annotation-index.js';

const $ = (id) => document.getElementById(id);
$('version').textContent = `v${chrome.runtime.getManifest().version}`;
let pages = [];
let selectedUrl = null;
let currentUser = null;
let workspaceId = null;
let loadError = null;
let loadRun = 0;

const CAMERA_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';

function encodeFragmentPart(text) {
  return encodeURIComponent(text).replace(/-/g, '%2D');
}

// Scroll-to-text link (Chrome text fragments). Long quotes use textStart,textEnd so they can span blocks.
export function deepLink(url, quote) {
  const words = quote.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return url;
  const directive =
    words.length > 8
      ? `${encodeFragmentPart(words.slice(0, 4).join(' '))},${encodeFragmentPart(words.slice(-4).join(' '))}`
      : encodeFragmentPart(words.join(' '));
  return `${url.split('#')[0]}#:~:text=${directive}`;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function prettyUrl(url) {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return url;
  }
}

function prettyDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, attrs);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function favicon(url, className = 'fav') {
  const img = el('img', { className, alt: '', loading: 'lazy' });
  img.src = `${chrome.runtime.getURL('/_favicon/')}?${new URLSearchParams({ pageUrl: url, size: '32' })}`;
  img.addEventListener('error', () =>
    img.replaceWith(el('span', { className: `${className} fav-letter`, textContent: hostOf(url).charAt(0).toUpperCase() })),
  );
  return img;
}

const screenshots = new Map();
function loadScreenshot(fileId) {
  if (fileId.startsWith('data:')) return Promise.resolve(fileId);
  if (!screenshots.has(fileId)) {
    const pending = chrome.runtime.sendMessage({ type: 'screenshot', fileId }).then((res) => {
      if (!res?.dataUrl) throw new Error(res?.error || 'Screenshot unavailable');
      return res.dataUrl;
    });
    screenshots.set(fileId, pending);
    pending.catch(() => screenshots.delete(fileId));
  }
  return screenshots.get(fileId);
}

function thumbnail(fileId) {
  const button = el('button', { className: 'shot', type: 'button', title: 'Enlarge screenshot' });
  const img = el('img', { alt: 'Screenshot' });
  button.append(img);
  loadScreenshot(fileId)
    .then((src) => (img.src = src))
    .catch(() => button.replaceWith(el('div', { className: 'shot-missing', textContent: 'Screenshot unavailable' })));
  button.addEventListener('click', async () => {
    $('lightbox-img').src = await loadScreenshot(fileId);
    $('lightbox').showModal();
  });
  return button;
}

function noteItem(page, a) {
  const quote = quoteOf(a);
  const note = noteText(a);
  const [fileId] = screenshotSources(a);
  const author = authorOf(a);
  const mine = currentUser && author.email === currentUser.email.toLowerCase();
  const shared = a.shared !== false;
  const visibility = el('span', { className: 'visibility', textContent: shared ? 'Shared' : 'Private' });
  const shareButton = mine && el('button', {
    type: 'button', className: 'share-action', textContent: shared ? 'Make private' : 'Share with workspace',
    title: shared ? 'Remove this note from the workspace’s current shared annotations' : 'Let everyone in this workspace read this note and its screenshot',
  });
  const shareError = el('div', { className: 'share-error', role: 'status', hidden: true });
  const avatar = el('span', { className: 'avatar', ariaHidden: 'true' });
  paintAvatar(avatar, author);
  const more = el('button', { className: 'more', type: 'button', textContent: 'Show more', hidden: true });
  const item = el(
    'li',
    { className: 'note' },
    el(
      'div',
      { className: 'note-main' },
      el('div', { className: 'note-author', title: author.email || author.name }, avatar, el('span', { textContent: author.name })),
      quote && el('p', { className: 'quote clamp-2', title: quote }, el('mark', { textContent: quote })),
      note && el('div', { className: 'body clamp-3', textContent: note }),
      el(
        'div',
        { className: 'meta' },
        el('time', { dateTime: a.created || '', textContent: prettyDate(a.created), title: a.created ? new Date(a.created).toLocaleString() : '' }),
        el('a', { href: deepLink(page.url, quote), target: '_blank', rel: 'noopener noreferrer', textContent: quote ? 'Show on page' : 'Open page' }),
        more,
        visibility,
        shareButton,
      ),
      shareError,
    ),
    fileId ? thumbnail(fileId) : el('span'),
  );
  item.dataset.annotationId = a.id;
  item.dataset.shared = String(shared);
  if (shareButton) shareButton.addEventListener('click', async () => {
    const requestWorkspace = workspaceId;
    shareButton.disabled = true;
    shareButton.textContent = shared ? 'Making private…' : 'Sharing…';
    shareError.hidden = true;
    try {
      const urlHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(page.url)))]
        .map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const res = await chrome.runtime.sendMessage({ type: 'set-sharing', workspaceId: requestWorkspace, id: a.id, shared: !shared,
        url: page.url, title: page.title, urlHash });
      if (!res || res.error) throw new Error(res?.error || 'Sharing could not be updated.');
      if (workspaceId !== requestWorkspace) return;
      for (const currentPage of pages) {
        if (currentPage.url === page.url) currentPage.annotations = currentPage.annotations.map((annotation) => annotation.id === a.id ? res.annotation : annotation);
      }
      render();
    } catch (err) {
      shareError.textContent = err.message;
      shareError.hidden = false;
      shareButton.disabled = false;
      shareButton.textContent = shared ? 'Make private' : 'Share with workspace';
    }
  });
  const toggle = () => {
    item.classList.toggle('expanded');
    more.textContent = item.classList.contains('expanded') ? 'Show less' : 'Show more';
  };
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    toggle();
  });
  item.querySelector('.note-main').addEventListener('click', (event) => {
    if (item.classList.contains('clampable') && !event.target.closest('a, button')) toggle();
  });
  return item;
}

// Measured after the list is attached (reading scrollHeight forces layout), so "Show more" appears only on notes that are cut off.
function markClampable(container) {
  for (const item of container.querySelectorAll('.note')) {
    const cut = [...item.querySelectorAll('.clamp-2, .clamp-3')].some((n) => n.scrollHeight > n.clientHeight + 1);
    item.classList.toggle('clampable', cut);
    item.querySelector('.more').hidden = !cut;
  }
}

function emptyState(big, small) {
  return el('div', { className: 'empty' }, el('p', { className: 'big', textContent: big }), small && el('p', { textContent: small }));
}

function pageItem({ page, items }) {
  const shots = items.filter((a) => screenshotSources(a).length).length;
  let shotCount = null;
  if (shots) {
    shotCount = el('span', { className: 'pi-count', title: plural(shots, 'screenshot') });
    shotCount.innerHTML = CAMERA_ICON;
    shotCount.append(String(shots));
  }
  const button = el(
    'button',
    { className: 'page-item', type: 'button', title: page.url },
    favicon(page.url),
    el(
      'div',
      {},
      el('div', { className: 'pi-title', textContent: page.title || prettyUrl(page.url) }),
      el(
        'div',
        { className: 'pi-meta' },
        el('span', { className: 'pi-domain', textContent: prettyUrl(page.url) }),
        el('span', { className: 'pi-count', textContent: plural(items.length, 'note') }),
        shotCount,
      ),
    ),
  );
  button.setAttribute('aria-current', String(page.url === selectedUrl));
  button.addEventListener('click', () => {
    selectedUrl = page.url;
    $('main').classList.add('show-detail');
    render();
    $('detail').scrollTop = 0;
  });
  return el('li', {}, button);
}

function renderDetail(entry) {
  const detail = $('detail');
  if (!entry) {
    detail.replaceChildren(emptyState('Pick a page to see its notes.'));
    return;
  }
  const { page, items } = entry;
  const back = el('button', { className: 'back', type: 'button', textContent: 'All pages' });
  back.addEventListener('click', () => $('main').classList.remove('show-detail'));
  const list = el('ul', { className: 'notes' }, ...items.map((a) => noteItem(page, a)));
  detail.replaceChildren(
    back,
    el(
      'div',
      { className: 'detail-head' },
      favicon(page.url),
      el('h2', { textContent: page.title || prettyUrl(page.url) }),
      el('a', { className: 'open-page', href: page.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open page' }),
      el('div', { className: 'url', textContent: prettyUrl(page.url), title: page.url }),
    ),
    list,
  );
  markClampable(list);
}

function render() {
  const term = $('filter').value.trim();
  const author = $('author-filter').value;
  const total = pages.reduce((n, p) => n + p.annotations.length, 0);

  if (loadError) {
    $('summary').textContent = 'Annotations unavailable';
    $('pages').replaceChildren();
    $('detail').replaceChildren(loadError);
    return;
  }

  if (!total) {
    $('summary').textContent = '0 notes';
    $('pages').replaceChildren();
    $('detail').replaceChildren(emptyState('No annotations yet.', 'Select text on a web page and choose Annotate. Everyone’s workspace notes will collect here.'));
    return;
  }

  const visible = filterAnnotationPages(pages, { author, term });

  if (!visible.some((entry) => entry.page.url === selectedUrl)) selectedUrl = visible[0]?.page.url ?? null;

  const shown = visible.reduce((n, entry) => n + entry.items.length, 0);
  $('summary').textContent = `${plural(shown, 'note')} on ${plural(visible.length, 'page')}`;

  $('pages').replaceChildren(
    ...(visible.length
      ? visible.map(pageItem)
      : [el('li', {}, emptyState('No matching annotations.', 'Choose another author or change your search.'))]),
  );
  renderDetail(visible.find((entry) => entry.page.url === selectedUrl));
}

function renderAuthors() {
  const selected = $('author-filter').value;
  const me = currentUser ? authorOf({ creator: currentUser }).id : '';
  const authors = authorsFor(pages);
  $('author-filter').replaceChildren(
    el('option', { value: '', textContent: 'All authors' }),
    ...authors.map((author) => el('option', {
      value: author.id,
      textContent: `${author.name}${author.id === me ? ' (you)' : ''} · ${author.count}`,
    })),
  );
  $('author-filter').value = authors.some((author) => author.id === selected) ? selected : '';
  $('author-filter').disabled = !authors.length;
}

async function load() {
  const run = ++loadRun;
  $('refresh').disabled = true;
  $('refresh').textContent = 'Loading…';
  try {
    const res = await chrome.runtime.sendMessage({ type: 'workspace-annotations' });
    if (run !== loadRun) return;
    if (!res || res.error) throw Object.assign(new Error(res?.error || 'No response'), { code: res?.code });
    currentUser = res.user;
    workspaceId = res.workspace.id;
    loadError = null;
    paintAvatar($('avatar'), res.user);
    $('avatar').hidden = false;
    $('avatar').title = res.user.name || res.user.email;
    $('user-email').textContent = res.user.email;
    $('workspace-name').textContent = res.workspace.name;
    $('access-hint').hidden = !(res.access?.needsUpgrade || res.access?.missingFileIds?.length);
    $('access-hint').textContent = res.access?.needsUpgrade
      ? 'The workspace owner must upgrade older shared notes. Open Workspace access.'
      : `${res.access?.missingFileIds?.length || 0} shared author file(s) need authorization. Open Workspace access to see those annotations.`;
    pages = res.pages;
  } catch (err) {
    if (run !== loadRun) return;
    pages = [];
    $('access-hint').hidden = false;
    $('access-hint').textContent = 'Open Workspace access to check your connection and file permissions.';
    loadError = err.code === 'auth'
      ? emptyState('You’re not signed in.', 'Open Gloss from the toolbar, choose Sign in with Google, then click Refresh here.')
      : err.code === 'no-folder'
        ? emptyState('No workspace connected.', 'Open Gloss from the toolbar and connect your workspace folder, then click Refresh here.')
        : ['not-found', 'folder-access'].includes(err.code)
          ? emptyState('Choose your workspace in Google Drive.', 'Open Workspace access to authorize the connected folder.')
        : emptyState('Workspace annotations couldn’t be loaded.', 'Check your connection, then click Refresh.');
    console.warn('🔴 [gloss] dashboard load failed:', err.message);
  } finally {
    if (run === loadRun) {
      $('refresh').disabled = false;
      $('refresh').textContent = 'Refresh';
      renderAuthors();
      render();
    }
  }
}

$('filter').addEventListener('input', render);
$('author-filter').addEventListener('change', () => {
  selectedUrl = null;
  render();
  $('detail').scrollTop = 0;
});
$('refresh').addEventListener('click', load);
$('lightbox').addEventListener('click', () => $('lightbox').close());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync' || !changes.folderId) return;
  pages = [];
  selectedUrl = null;
  loadError = null;
  renderAuthors();
  render();
  load();
});
load();
