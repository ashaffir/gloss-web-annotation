(() => {
  const A = globalThis.WAAnchoring;
  const REFRESH_MS = 30000;
  const URL_CHECK_MS = 2000;
  const TRACKING_PARAM = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|_ga)$/i;

  const state = {
    url: null,
    urlHash: null,
    user: null,
    error: null,
    annotations: new Map(),
    orphans: new Set(),
  };

  function normalizeUrl(href) {
    const url = new URL(href);
    url.hash = '';
    const params = [...url.searchParams.entries()]
      .filter(([key]) => !TRACKING_PARAM.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    url.search = new URLSearchParams(params).toString();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  }

  async function sha256(value) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  const colorFor = (email) => globalThis.GlossPalette.colorFor(email);

  // Keep in sync with noteText()/screenshotFileIds() in images.js (content scripts can't import modules).
  function bodiesOf(a) {
    const body = a?.body;
    return Array.isArray(body) ? body : body ? [body] : [];
  }

  function noteText(a) {
    return bodiesOf(a).find((b) => b?.type === 'TextualBody')?.value || '';
  }

  function screenshotFileId(a) {
    const image = bodiesOf(a).find((b) => b?.type === 'Image');
    const id = image?.id || '';
    if (id.length <= Math.ceil(6 * 1024 * 1024 * 4 / 3) + 64 && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(id)) return id;
    return /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/.exec(id)?.[1] || null;
  }

  // Images are drawn on <canvas> from an ImageBitmap so the page's CSP (img-src) can't block them.
  function dataUrlToBlob(dataUrl) {
    const [head, data = ''] = dataUrl.split(',');
    const type = /^data:(image\/(?:jpeg|png));base64$/.exec(head)?.[1];
    if (!type) throw new Error('Invalid image data');
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type });
  }

  async function drawImage(canvas, dataUrl) {
    const bitmap = await createImageBitmap(dataUrlToBlob(dataUrl));
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
  }

  const imageRequests = new Map();
  function loadScreenshot(fileId) {
    if (fileId.startsWith('data:')) return Promise.resolve(fileId);
    if (!imageRequests.has(fileId)) {
      const pending = send({ type: 'screenshot', fileId }).then((res) => {
        if (!res?.dataUrl) throw new Error(res?.error || 'Screenshot unavailable');
        return res.dataUrl;
      });
      imageRequests.set(fileId, pending);
      pending.catch(() => imageRequests.delete(fileId));
    }
    return imageRequests.get(fileId);
  }

  async function send(msg) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (err) {
      return { error: err.message, code: 'runtime' };
    }
  }

  // ---------- UI (shadow DOM so page CSS can't interfere) ----------

  const host = document.createElement('div');
  host.setAttribute('data-wa-ui', '');
  host.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        --paper: #ffffff; --mist: #f1f2f7; --line: #dcdfe8; --graphite: #646a80; --ink: #1b1e2e;
        --quill: #4338ca; --marker: #ffe14d; --danger: #c42b4b;
        --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
        --sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      }
      @media (prefers-color-scheme: dark) {
        :host { --paper: #171a2b; --mist: #20243a; --line: #2e334d; --graphite: #9ba1b9; --ink: #eceef6;
                --quill: #8b8cff; --marker: #f5d63d; --danger: #ff7a93; }
        button.primary, button.primary:hover { color: var(--paper); }
      }
      * { box-sizing: border-box; font-family: var(--sans); -webkit-font-smoothing: antialiased; }
      [hidden] { display: none !important; }
      .panel {
        position: absolute; display: none; color: var(--ink); font-size: 14px; line-height: 1.5;
        background: var(--paper); border: 1px solid var(--line); border-radius: 14px;
        box-shadow: 0 1px 2px rgba(27,30,46,.06), 0 12px 32px -8px rgba(27,30,46,.22);
      }
      .panel.open { display: block; animation: pop .14s ease-out; }
      @keyframes pop { from { opacity: 0; transform: translateY(-4px); } }
      @media (prefers-reduced-motion: reduce) { .panel.open { animation: none; } }
      button { font: 500 13px/1 var(--sans); cursor: pointer; border-radius: 999px; padding: 8px 14px;
               border: 1px solid transparent; background: transparent; color: var(--graphite); }
      button:hover { color: var(--ink); }
      button:focus-visible, textarea:focus-visible { outline: 2px solid var(--quill); outline-offset: 2px; }
      button.primary { background: var(--quill); color: #fff; }
      button.primary:hover { filter: brightness(1.08); color: #fff; }
      button:disabled { opacity: .5; cursor: default; }

      #add { background: var(--ink); border-color: var(--ink); border-radius: 999px; padding: 0; }
      #add button { color: var(--paper); padding: 9px 14px 9px 12px; display: flex; align-items: center; gap: 8px; font-weight: 600; }
      #add .swatch { width: 14px; height: 14px; border-radius: 4px; background: var(--marker); transform: rotate(-8deg); }

      #editor { width: 340px; padding: 14px; }
      .quote, .quote * { font-family: var(--serif); }
      .quote { font-style: italic; font-size: 14px; line-height: 1.55; margin: 0 0 12px; max-height: 4.7em; overflow: hidden; }
      .quote span { background: linear-gradient(transparent 12%, var(--marker) 12%, var(--marker) 92%, transparent 92%);
                    -webkit-box-decoration-break: clone; box-decoration-break: clone; padding: 0 2px; color: #1b1e2e; }
      textarea { width: 100%; min-height: 84px; resize: vertical; font: 14px/1.5 var(--sans); color: var(--ink);
                 background: var(--mist); border: 1px solid transparent; border-radius: 10px; padding: 10px 12px; }
      textarea::placeholder { color: var(--graphite); }
      .row { display: flex; gap: 6px; align-items: center; margin-top: 10px; }
      .hint { flex: 1; font-size: 12px; color: var(--graphite); }
      .hint.error { color: var(--danger); }

      .tools { display: flex; gap: 2px; margin: 6px 0 0 -8px; }
      .tools button { padding: 7px 8px; display: flex; align-items: center; gap: 6px; }
      .tools svg { width: 16px; height: 16px; flex: none; }
      .shot { position: relative; margin-top: 10px; }
      .shot canvas, canvas.thumb { display: block; max-width: 100%; width: auto; height: auto; border-radius: 8px;
                                   border: 1px solid var(--line); background: var(--mist); }
      .shot canvas { max-height: 180px; }
      .shot button { position: absolute; top: 6px; right: 6px; padding: 5px 10px; font-size: 12px;
                     background: var(--paper); border-color: var(--line); color: var(--ink); }
      canvas.thumb { margin-top: 8px; max-height: 150px; cursor: zoom-in; }
      #snap { position: fixed; inset: 0; display: none; cursor: crosshair; background: rgba(27,30,46,.28); }
      #snap.open { display: block; }
      #snap.dragging { background: transparent; }
      .snap-box { position: fixed; display: none; border: 2px solid var(--marker); border-radius: 3px;
                  box-shadow: 0 0 0 100vmax rgba(27,30,46,.28); }
      #snap.dragging .snap-box { display: block; }
      .snap-hint { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); pointer-events: none;
                   background: var(--ink); color: var(--paper); padding: 9px 16px; border-radius: 999px;
                   font-size: 13px; font-weight: 500; box-shadow: 0 8px 24px rgba(0,0,0,.25); }
      #lightbox { position: fixed; inset: 0; display: none; place-items: center; background: rgba(15,17,28,.8); cursor: zoom-out; }
      #lightbox.open { display: grid; }
      #lightbox canvas { max-width: 92vw; max-height: 92vh; width: auto; height: auto; border-radius: 10px;
                         box-shadow: 0 24px 64px rgba(0,0,0,.45); }

      #card { width: 340px; max-height: 360px; overflow: auto; padding: 6px; }
      .item { padding: 10px; display: grid; grid-template-columns: 28px 1fr; gap: 0 10px; border-radius: 10px; }
      .item + .item { border-top: 1px solid var(--line); border-radius: 0; }
      .avatar { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center;
                font: 600 13px/1 var(--sans); color: #1b1e2e; }
      .head { display: flex; align-items: baseline; gap: 8px; }
      .name { font-weight: 600; font-size: 13px; }
      .when { font-size: 12px; color: var(--graphite); }
      .head button { margin-left: auto; padding: 2px 6px; font-size: 12px; }
      .head button:hover { color: var(--danger); }
      .body { white-space: pre-wrap; margin-top: 2px; overflow-wrap: anywhere; }
      .body.empty { color: var(--graphite); font-style: italic; }
    </style>
    <div id="add" class="panel"><button><span class="swatch"></span>Annotate</button></div>
    <div id="editor" class="panel" role="dialog" aria-label="Add a note">
      <p class="quote"><span></span></p>
      <textarea placeholder="Add a note, or leave empty to just highlight"></textarea>
      <div class="shot" hidden><canvas></canvas><button data-act="remove-shot">Remove</button></div>
      <div class="tools">
        <button data-act="snap-selection" title="Screenshot the highlighted text"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Capture selection</button>
        <button data-act="snap-area" title="Drag to screenshot any part of the page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>Capture area</button>
      </div>
      <div class="row">
        <span class="hint"></span>
        <button data-act="cancel">Cancel</button>
        <button class="primary" data-act="save">Save privately</button>
      </div>
    </div>
    <div id="card" class="panel" role="dialog" aria-label="Notes"></div>
    <div id="snap"><div class="snap-hint">Drag to select an area. Press Esc to cancel.</div><div class="snap-box"></div></div>
    <div id="lightbox" role="dialog" aria-label="Screenshot"><canvas></canvas></div>
  `;
  document.documentElement.appendChild(host);

  const addPanel = shadow.getElementById('add');
  const editor = shadow.getElementById('editor');
  const card = shadow.getElementById('card');
  const textarea = editor.querySelector('textarea');
  const editorQuote = editor.querySelector('.quote span');
  const hint = editor.querySelector('.hint');
  const saveButton = editor.querySelector('[data-act="save"]');
  const isMac = /Mac/.test(navigator.platform);
  const SAVE_HINT = isMac ? 'Private · ⌘↵ to save' : 'Private · Ctrl+Enter to save';
  const shotBox = editor.querySelector('.shot');
  const shotCanvas = shotBox.querySelector('canvas');
  const tools = editor.querySelector('.tools');
  const snap = shadow.getElementById('snap');
  const snapBox = snap.querySelector('.snap-box');
  const lightbox = shadow.getElementById('lightbox');
  const lightboxCanvas = lightbox.querySelector('canvas');
  let pendingSelectors = null;
  let pendingRange = null;
  let pendingShot = null;
  let snapStart = null;

  function place(panel, rect) {
    panel.classList.add('open');
    const maxLeft = document.documentElement.clientWidth - panel.offsetWidth - 8;
    panel.style.left = `${Math.max(8, Math.min(rect.left, maxLeft)) + window.scrollX}px`;
    panel.style.top = `${rect.bottom + window.scrollY + 8}px`;
  }

  function close(...panels) {
    for (const p of panels) p.classList.remove('open');
  }

  function setHint(text, isError = false) {
    hint.textContent = text;
    hint.classList.toggle('error', isError);
  }

  function insideUi(event) {
    return event.composedPath().includes(host);
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  let highlightsHidden = false;

  function setHighlightsHidden(value) {
    highlightsHidden = !!value;
    document.documentElement.toggleAttribute('data-gloss-hidden', highlightsHidden);
    if (highlightsHidden) close(addPanel, card);
  }

  chrome.storage.local.get('highlightsHidden').then(({ highlightsHidden }) => setHighlightsHidden(highlightsHidden));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'highlightsHidden' in changes) setHighlightsHidden(changes.highlightsHidden.newValue);
  });

  document.addEventListener('mouseup', (event) => {
    if (insideUi(event)) return;
    if (highlightsHidden) return close(addPanel);
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !state.urlHash) return close(addPanel);
      const range = sel.getRangeAt(0);
      if (!range.toString().trim()) return close(addPanel);
      const rects = range.getClientRects();
      place(addPanel, rects[rects.length - 1] || range.getBoundingClientRect());
    });
  });

  document.addEventListener('mousedown', (event) => {
    if (insideUi(event)) return;
    close(addPanel, card);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (snap.classList.contains('open')) return endSnap();
    if (lightbox.classList.contains('open')) return lightbox.classList.remove('open');
    close(addPanel, card, editor);
  });

  addPanel.addEventListener('mousedown', (event) => event.preventDefault());
  addPanel.querySelector('button').addEventListener('click', () => {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    pendingSelectors = A.describe(range);
    pendingRange = range.cloneRange();
    close(addPanel);
    if (!pendingSelectors) return;
    setShot(null);
    const exact = pendingSelectors[0].exact.replace(/\s+/g, ' ').trim();
    editorQuote.textContent = exact.length > 160 ? `${exact.slice(0, 160)}…` : exact;
    editor.style.setProperty('--marker', colorFor(state.user?.email).swatch);
    textarea.value = '';
    setHint(SAVE_HINT);
    saveButton.disabled = false;
    place(editor, range.getBoundingClientRect());
    textarea.focus();
  });

  function setShot(dataUrl) {
    pendingShot = dataUrl;
    shotBox.hidden = !dataUrl;
    tools.hidden = !!dataUrl;
    if (dataUrl) drawImage(shotCanvas, dataUrl).catch(() => setShot(null));
  }

  // Wait until the hidden Gloss UI is painted out; the timeout covers tabs where rAF is throttled.
  const afterPaint = () =>
    new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
      setTimeout(resolve, 120);
    });

  async function attachCapture(rect) {
    setHint('Capturing…');
    host.style.visibility = 'hidden';
    await afterPaint();
    let res;
    try {
      res = await send({
        type: 'capture',
        rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
    } finally {
      host.style.visibility = '';
    }
    if (!res?.dataUrl) {
      setHint(res?.code === 'capture' ? res.error : 'Couldn’t capture the screen. Try again.', true);
      console.warn('🔴 [gloss] capture failed:', res?.error);
      return;
    }
    console.log('📸 [gloss] screenshot captured', `${res.width}×${res.height}`);
    setShot(res.dataUrl);
    setHint(SAVE_HINT);
    textarea.focus();
  }

  function selectionRect() {
    const r = pendingRange?.getBoundingClientRect();
    if (!r?.width) return null;
    const pad = 24;
    const left = Math.max(0, r.left - pad);
    const top = Math.max(0, r.top - pad);
    const right = Math.min(window.innerWidth, r.right + pad);
    const bottom = Math.min(window.innerHeight, r.bottom + pad);
    if (right - left < 8 || bottom - top < 8) return null;
    return { left, top, width: right - left, height: bottom - top };
  }

  function snapRect(event) {
    const left = Math.min(snapStart.x, event.clientX);
    const top = Math.min(snapStart.y, event.clientY);
    return { left, top, width: Math.abs(event.clientX - snapStart.x), height: Math.abs(event.clientY - snapStart.y) };
  }

  function startSnap() {
    editor.classList.remove('open');
    snap.classList.add('open');
  }

  function endSnap() {
    snap.classList.remove('open', 'dragging');
    snapStart = null;
    editor.classList.add('open');
  }

  snap.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    snapStart = { x: event.clientX, y: event.clientY };
    snap.setPointerCapture(event.pointerId);
    snap.classList.add('dragging');
    Object.assign(snapBox.style, { left: `${snapStart.x}px`, top: `${snapStart.y}px`, width: '0px', height: '0px' });
  });

  snap.addEventListener('pointermove', (event) => {
    if (!snapStart) return;
    const r = snapRect(event);
    Object.assign(snapBox.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  });

  snap.addEventListener('pointerup', (event) => {
    if (!snapStart) return;
    const rect = snapRect(event);
    endSnap();
    if (rect.width < 8 || rect.height < 8) return;
    attachCapture(rect);
  });

  async function openLightbox(fileId) {
    try {
      await drawImage(lightboxCanvas, await loadScreenshot(fileId));
      lightbox.classList.add('open');
    } catch (err) {
      console.warn('🔴 [gloss] screenshot not loaded:', err.message);
    }
  }

  lightbox.addEventListener('click', () => lightbox.classList.remove('open'));

  async function save() {
    if (!pendingSelectors || saveButton.disabled) return;
    saveButton.disabled = true;
    setHint(pendingShot ? 'Uploading screenshot…' : 'Saving…');
    const annotation = {
      '@context': 'http://www.w3.org/ns/anno.jsonld',
      id: `urn:uuid:${crypto.randomUUID()}`,
      type: 'Annotation',
      created: new Date().toISOString(),
      creator: state.user ? { email: state.user.email, name: state.user.name } : null,
      body: { type: 'TextualBody', value: textarea.value.trim(), format: 'text/plain' },
      target: { source: state.url, selector: pendingSelectors },
    };
    const res = await send({
      type: 'add',
      url: state.url,
      title: document.title,
      urlHash: state.urlHash,
      annotation,
      screenshot: pendingShot || undefined,
    });
    if (res?.error) {
      saveButton.disabled = false;
      setHint(
        res.code === 'no-folder'
          ? 'Connect a workspace folder in Gloss first.'
          : res.code === 'auth'
            ? 'Sign in from the Gloss toolbar button first.'
            : 'Couldn’t save. Check your connection and try again.',
        true,
      );
      console.warn('🔴 [gloss] save failed:', res.error);
      return;
    }
    console.log('🟢 [gloss] annotation saved');
    close(editor);
    window.getSelection().removeAllRanges();
    const saved = res.annotation || annotation;
    setShot(null);
    state.annotations.set(saved.id, saved);
    state.orphans.add(saved.id);
    anchorOrphans();
  }

  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    }
  });

  editor.addEventListener('click', (event) => {
    const act = event.target.closest?.('[data-act]')?.dataset.act;
    if (act === 'cancel') close(editor);
    if (act === 'save') save();
    if (act === 'remove-shot') setShot(null);
    if (act === 'snap-area') startSnap();
    if (act === 'snap-selection') {
      const rect = selectionRect();
      if (rect) attachCapture(rect);
      else setHint('Scroll the highlighted text into view, then try again.', true);
    }
  });

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    Object.assign(node, attrs);
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }

  function deleteButton(id) {
    const button = el('button', { textContent: 'Delete', title: 'Delete this note' });
    button.dataset.id = id;
    return button;
  }

  function thumbnail(fileId) {
    const canvas = el('canvas', { className: 'thumb', title: 'View screenshot' });
    canvas.width = 300;
    canvas.height = 80;
    loadScreenshot(fileId)
      .then((dataUrl) => drawImage(canvas, dataUrl))
      .catch(() => canvas.replaceWith(el('div', { className: 'body empty', textContent: 'Screenshot unavailable' })));
    canvas.addEventListener('click', () => openLightbox(fileId));
    return canvas;
  }

  function showCard(ids, rect) {
    const items = ids.map((id) => state.annotations.get(id)).filter(Boolean);
    if (!items.length) return;
    card.replaceChildren(
      ...items.map((a) => {
        const mine = state.user && a.creator?.email === state.user.email;
        const who = mine ? 'You' : a.creator?.name || a.creator?.email || 'Someone';
        const avatar = el('div', { className: 'avatar', textContent: who.charAt(0).toUpperCase() });
        avatar.style.background = colorFor(a.creator?.email).swatch;
        const note = noteText(a);
        const fileId = screenshotFileId(a);
        return el(
          'div',
          { className: 'item' },
          avatar,
          el(
            'div',
            {},
            el(
              'div',
              { className: 'head' },
              el('span', { className: 'name', textContent: who }),
              el('span', { className: 'when', textContent: timeAgo(a.created), title: a.created ? new Date(a.created).toLocaleString() : '' }),
              mine && deleteButton(a.id),
            ),
            (note || !fileId) && el('div', { className: note ? 'body' : 'body empty', textContent: note || 'Highlighted without a note' }),
            fileId && thumbnail(fileId),
          ),
        );
      }),
    );
    place(card, rect);
  }

  card.addEventListener('click', async (event) => {
    const id = event.target.dataset?.id;
    if (!id) return;
    event.target.disabled = true;
    event.target.textContent = 'Deleting…';
    const res = await send({ type: 'delete', url: state.url, title: document.title, urlHash: state.urlHash, id });
    if (res?.error) {
      event.target.disabled = false;
      event.target.textContent = 'Retry delete';
      console.warn('🔴 [gloss] delete failed:', res.error);
      return;
    }
    A.unhighlight(id);
    state.annotations.delete(id);
    state.orphans.delete(id);
    close(card);
  });

  document.addEventListener('click', (event) => {
    if (insideUi(event)) return;
    const mark = event.target.closest?.(`mark.${A.HIGHLIGHT_CLASS}`);
    if (!mark || highlightsHidden || !window.getSelection().isCollapsed) return;
    const ids = [];
    for (let el = mark; el; el = el.parentElement?.closest(`mark.${A.HIGHLIGHT_CLASS}`)) {
      if (!ids.includes(el.dataset.waId)) ids.push(el.dataset.waId);
    }
    showCard(ids, mark.getBoundingClientRect());
  });

  // ---------- Anchoring & sync ----------

  function anchorOrphans() {
    for (const id of state.annotations.keys()) {
      if (!state.orphans.has(id) && !A.isHighlighted(id)) state.orphans.add(id);
    }
    if (!state.orphans.size) return;
    observer.disconnect();
    try {
      for (const id of [...state.orphans]) {
        const a = state.annotations.get(id);
        const pos = A.anchor(a?.target?.selector || []);
        if (!pos) continue;
        const { fill, strong } = colorFor(a.creator?.email);
        if (A.highlight(pos, { id, fill, strong }).length) state.orphans.delete(id);
      }
    } finally {
      observe();
    }
  }

  function applyAnnotations(list) {
    const incoming = new Map(list.filter((a) => a?.id).map((a) => [a.id, a]));
    for (const id of state.annotations.keys()) {
      if (incoming.has(id)) continue;
      A.unhighlight(id);
      state.orphans.delete(id);
    }
    state.annotations = incoming;
    anchorOrphans();
  }

  async function refresh() {
    if (!state.urlHash) return;
    const res = await send({ type: 'load', urlHash: state.urlHash });
    if (res?.error) {
      state.error = res.code;
      return;
    }
    state.error = null;
    state.user = res.user;
    applyAnnotations(res.annotations);
  }

  async function onUrlChange() {
    const url = normalizeUrl(location.href);
    if (url === state.url) return;
    for (const id of state.annotations.keys()) A.unhighlight(id);
    state.annotations = new Map();
    state.orphans = new Set();
    state.url = url;
    state.urlHash = await sha256(url);
    await refresh();
  }

  let mutationTimer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(anchorOrphans, 1000);
  });
  function observe() {
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'status') {
      sendResponse({
        url: state.url,
        error: state.error,
        total: state.annotations.size,
        orphans: [...state.orphans].map((id) => {
          const quote = state.annotations.get(id)?.target?.selector?.find((s) => s.type === 'TextQuoteSelector');
          return quote?.exact?.slice(0, 120) || '';
        }),
      });
    } else if (msg.type === 'refresh') {
      refresh().then(() => sendResponse({ ok: true }));
      return true;
    }
  });

  observe();
  onUrlChange();
  setInterval(onUrlChange, URL_CHECK_MS);
  setInterval(() => {
    if (document.visibilityState === 'visible') refresh();
  }, REFRESH_MS);
})();
