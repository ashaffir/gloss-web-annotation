import { paintAvatar } from './color.js';
import { noteText, screenshotFileIds } from './images.js';

const $ = (id) => document.getElementById(id);
let pages = [];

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
  const button = el('button', { className: 'shot', type: 'button', title: 'View screenshot' });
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
  return el(
    'li',
    { className: 'note' },
    quote && el('p', { className: 'quote' }, el('mark', { textContent: quote })),
    note && el('div', { className: 'body', textContent: note }),
    fileId && thumbnail(fileId),
    el(
      'div',
      { className: 'meta' },
      el('time', { dateTime: a.created || '', textContent: prettyDate(a.created), title: a.created ? new Date(a.created).toLocaleString() : '' }),
      el('a', { href: deepLink(page.url, quote), target: '_blank', rel: 'noopener', textContent: 'Show on page' }),
    ),
  );
}

function emptyState(big, small) {
  return el('div', { className: 'empty' }, el('p', { className: 'big', textContent: big }), small && el('p', { textContent: small }));
}

function render() {
  const term = $('filter').value.trim().toLowerCase();
  const matches = (page, a) =>
    !term || [page.title, page.url, quoteOf(a), noteText(a)].some((v) => (v || '').toLowerCase().includes(term));

  const container = $('pages');
  container.replaceChildren();
  const total = pages.reduce((n, p) => n + p.annotations.length, 0);

  if (!total) {
    $('summary').textContent = '';
    container.append(emptyState('Nothing here yet.', 'Select text on any web page and choose Annotate. Your notes will collect here.'));
    return;
  }

  let shown = 0;
  let shownPages = 0;
  for (const page of pages) {
    const items = page.annotations.filter((a) => matches(page, a));
    if (!items.length) continue;
    shown += items.length;
    shownPages += 1;
    items.sort((x, y) => (y.created || '').localeCompare(x.created || ''));
    container.append(
      el(
        'section',
        { className: 'page' },
        el('h2', { className: 'page-title' }, el('a', { href: page.url, target: '_blank', rel: 'noopener', textContent: page.title || prettyUrl(page.url) })),
        page.title && el('div', { className: 'page-url', textContent: prettyUrl(page.url), title: page.url }),
        el('ul', { className: 'notes' }, ...items.map((a) => noteItem(page, a))),
      ),
    );
  }

  if (term && !shown) {
    $('summary').textContent = '';
    container.append(emptyState(`No notes match “${$('filter').value.trim()}”.`, 'Try a word from the highlight, your note, or the page title.'));
    return;
  }
  $('summary').textContent = term
    ? `${plural(shown, 'note')} on ${plural(shownPages, 'page')} match`
    : `${plural(total, 'note')} on ${plural(pages.length, 'page')}`;
}

async function load() {
  const res = await chrome.runtime.sendMessage({ type: 'my-annotations' });
  if (res?.error) {
    $('summary').textContent = '';
    $('pages').replaceChildren(
      res.code === 'auth'
        ? emptyState('You’re not signed in.', 'Open Gloss from the toolbar and choose Sign in with Google.')
        : res.code === 'no-folder'
          ? emptyState('No workspace connected.', 'Open Gloss from the toolbar and paste your workspace folder link.')
          : emptyState('Your notes couldn’t be loaded.', res.error),
    );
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
