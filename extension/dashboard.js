import { paintAvatar } from './color.js';
import { noteText, screenshotFileIds } from './images.js';

const $ = (id) => document.getElementById(id);
let pages = [];
let selectedUrl = null;

const CAMERA_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';

function quoteOf(annotation) {
  return annotation.target?.selector?.find((s) => s.type === 'TextQuoteSelector')?.exact || '';
}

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

function latest(page) {
  return page.annotations.reduce((max, a) => (a.created > max ? a.created : max), '');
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
  const [fileId] = screenshotFileIds(a);
  const more = el('button', { className: 'more', type: 'button', textContent: 'Show more', hidden: true });
  const item = el(
    'li',
    { className: 'note' },
    el(
      'div',
      { className: 'note-main' },
      quote && el('p', { className: 'quote clamp-2', title: quote }, el('mark', { textContent: quote })),
      note && el('div', { className: 'body clamp-3', textContent: note }),
      el(
        'div',
        { className: 'meta' },
        el('time', { dateTime: a.created || '', textContent: prettyDate(a.created), title: a.created ? new Date(a.created).toLocaleString() : '' }),
        el('a', { href: deepLink(page.url, quote), target: '_blank', rel: 'noopener noreferrer', textContent: 'Show on page' }),
        more,
      ),
    ),
    fileId ? thumbnail(fileId) : el('span'),
  );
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
  const shots = items.filter((a) => screenshotFileIds(a).length).length;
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
        el('span', { className: 'pi-domain', textContent: hostOf(page.url) }),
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
  const term = $('filter').value.trim().toLowerCase();
  const matches = (page, a) =>
    !term || [page.title, page.url, quoteOf(a), noteText(a)].some((v) => (v || '').toLowerCase().includes(term));
  const total = pages.reduce((n, p) => n + p.annotations.length, 0);

  if (!total) {
    $('main').className = 'blank';
    $('main').replaceChildren(emptyState('Nothing here yet.', 'Select text on any web page and choose Annotate. Your notes will collect here.'));
    return;
  }

  const visible = pages
    .map((page) => ({
      page,
      items: page.annotations.filter((a) => matches(page, a)).sort((x, y) => (y.created || '').localeCompare(x.created || '')),
    }))
    .filter((entry) => entry.items.length);

  if (!visible.some((entry) => entry.page.url === selectedUrl)) selectedUrl = visible[0]?.page.url ?? null;

  const shown = visible.reduce((n, entry) => n + entry.items.length, 0);
  $('summary').textContent = term
    ? `${plural(shown, 'note')} on ${plural(visible.length, 'page')} match`
    : `${plural(total, 'note')} on ${plural(pages.length, 'page')}`;

  $('pages').replaceChildren(
    ...(visible.length
      ? visible.map(pageItem)
      : [el('li', {}, emptyState(`No matches for “${$('filter').value.trim()}”.`, 'Try a word from the highlight, your note, or the page title.'))]),
  );
  renderDetail(visible.find((entry) => entry.page.url === selectedUrl));
}

async function load() {
  const res = await chrome.runtime.sendMessage({ type: 'my-annotations' });
  if (res?.error) {
    $('main').className = 'blank';
    $('main').replaceChildren(
      res.code === 'auth'
        ? emptyState('You’re not signed in.', 'Open Gloss from the toolbar and choose Sign in with Google.')
        : res.code === 'no-folder'
          ? emptyState('No workspace connected.', 'Open Gloss from the toolbar and paste your workspace folder link.')
          : emptyState('Your notes couldn’t be loaded.', 'Check your connection, then reload this page.'),
    );
    console.warn('🔴 [gloss] dashboard load failed:', res.error);
    return;
  }
  paintAvatar($('avatar'), res.user);
  $('avatar').hidden = false;
  $('avatar').title = res.user.name || res.user.email;
  $('user-email').textContent = res.user.email;
  pages = res.pages.sort((a, b) => latest(b).localeCompare(latest(a)));
  render();
}

$('filter').addEventListener('input', render);
$('lightbox').addEventListener('click', () => $('lightbox').close());
load();
