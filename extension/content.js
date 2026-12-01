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

  // Must stay in sync with userHue() in color.js so a user's avatar matches their highlights.
  function userHue(email = '') {
    let h = 0;
    for (const ch of email) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  }

  function highlightColor(email) {
    return `hsla(${userHue(email)}, 100%, 60%, 0.38)`;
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
      <div class="row">
        <span class="hint"></span>
        <button data-act="cancel">Cancel</button>
        <button class="primary" data-act="save">Save</button>
      </div>
    </div>
    <div id="card" class="panel" role="dialog" aria-label="Notes"></div>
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
  const SAVE_HINT = isMac ? '⌘↵ to save' : 'Ctrl+Enter to save';
  let pendingSelectors = null;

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

  document.addEventListener('mouseup', (event) => {
    if (insideUi(event)) return;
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
    if (event.key === 'Escape') close(addPanel, card, editor);
  });

  addPanel.addEventListener('mousedown', (event) => event.preventDefault());
  addPanel.querySelector('button').addEventListener('click', () => {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    pendingSelectors = A.describe(range);
    close(addPanel);
    if (!pendingSelectors) return;
    const exact = pendingSelectors[0].exact.replace(/\s+/g, ' ').trim();
    editorQuote.textContent = exact.length > 160 ? `${exact.slice(0, 160)}…` : exact;
    textarea.value = '';
    setHint(SAVE_HINT);
    saveButton.disabled = false;
    place(editor, range.getBoundingClientRect());
    textarea.focus();
  });

  async function save() {
    if (!pendingSelectors || saveButton.disabled) return;
    saveButton.disabled = true;
    setHint('Saving…');
    const annotation = {
      '@context': 'http://www.w3.org/ns/anno.jsonld',
      id: `urn:uuid:${crypto.randomUUID()}`,
      type: 'Annotation',
      created: new Date().toISOString(),
      creator: state.user ? { email: state.user.email, name: state.user.name } : null,
      body: { type: 'TextualBody', value: textarea.value.trim(), format: 'text/plain' },
      target: { source: state.url, selector: pendingSelectors },
    };
    const res = await send({ type: 'add', url: state.url, title: document.title, urlHash: state.urlHash, annotation });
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
    state.annotations.set(annotation.id, annotation);
    state.orphans.add(annotation.id);
    anchorOrphans();
  }

  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    }
  });

  editor.addEventListener('click', (event) => {
    const act = event.target.dataset?.act;
    if (act === 'cancel') close(editor);
    if (act === 'save') save();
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

  function showCard(ids, rect) {
    const items = ids.map((id) => state.annotations.get(id)).filter(Boolean);
    if (!items.length) return;
    card.replaceChildren(
      ...items.map((a) => {
        const mine = state.user && a.creator?.email === state.user.email;
        const who = mine ? 'You' : a.creator?.name || a.creator?.email || 'Someone';
        const avatar = el('div', { className: 'avatar', textContent: who.charAt(0).toUpperCase() });
        avatar.style.background = `hsl(${userHue(a.creator?.email)} 95% 72%)`;
        const note = a.body?.value;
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
            el('div', { className: note ? 'body' : 'body empty', textContent: note || 'Highlighted without a note' }),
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
    if (!mark || !window.getSelection().isCollapsed) return;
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
        if (A.highlight(pos, { id, color: highlightColor(a.creator?.email) }).length) state.orphans.delete(id);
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
