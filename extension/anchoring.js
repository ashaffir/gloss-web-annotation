(() => {
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'IFRAME', 'SVG', 'CANVAS']);
  const CONTEXT_CHARS = 32;
  const HIGHLIGHT_CLASS = 'wa-highlight';

  function buildIndex(root = document.body) {
    const nodes = [];
    let text = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        const skip = SKIP_TAGS.has(node.tagName.toUpperCase()) || node.hasAttribute('data-wa-ui');
        return skip ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push({ node, start: text.length, end: text.length + node.data.length });
      text += node.data;
    }
    return { nodes, text };
  }

  function rangeToOffsets(range, index) {
    let start = null;
    let end = null;
    for (const entry of index.nodes) {
      if (!range.intersectsNode(entry.node)) continue;
      const from = entry.node === range.startContainer ? range.startOffset : 0;
      const to = entry.node === range.endContainer ? range.endOffset : entry.node.data.length;
      if (start === null) start = entry.start + from;
      end = entry.start + to;
    }
    return start === null ? null : { start, end };
  }

  function describe(range) {
    const index = buildIndex();
    const pos = rangeToOffsets(range, index);
    if (!pos || pos.end <= pos.start) return null;
    const exact = index.text.slice(pos.start, pos.end);
    if (!exact.trim()) return null;
    return [
      {
        type: 'TextQuoteSelector',
        exact,
        prefix: index.text.slice(Math.max(0, pos.start - CONTEXT_CHARS), pos.start),
        suffix: index.text.slice(pos.end, pos.end + CONTEXT_CHARS),
      },
      { type: 'TextPositionSelector', start: pos.start, end: pos.end },
    ];
  }

  function commonSuffixLength(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
    return n;
  }

  function commonPrefixLength(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  }

  function anchor(selectors, index = buildIndex()) {
    const quote = selectors.find((s) => s.type === 'TextQuoteSelector');
    const position = selectors.find((s) => s.type === 'TextPositionSelector');
    if (!quote?.exact) return null;
    const { text } = index;
    const prefix = quote.prefix || '';
    const suffix = quote.suffix || '';
    const len = quote.exact.length;
    let best = null;
    let bestScore = -Infinity;
    for (let i = text.indexOf(quote.exact); i !== -1; i = text.indexOf(quote.exact, i + 1)) {
      // Context match dominates; distance from the original position only breaks ties.
      let score =
        commonSuffixLength(text.slice(Math.max(0, i - prefix.length), i), prefix) +
        commonPrefixLength(text.slice(i + len, i + len + suffix.length), suffix);
      if (position) score -= Math.abs(i - position.start) / (text.length + 1);
      if (score > bestScore) {
        bestScore = score;
        best = { start: i, end: i + len };
      }
    }
    return best;
  }

  function highlight({ start, end }, { id, color }) {
    const targets = [];
    for (const entry of buildIndex().nodes) {
      if (entry.end <= start || entry.start >= end) continue;
      targets.push({
        node: entry.node,
        from: Math.max(0, start - entry.start),
        to: Math.min(entry.node.data.length, end - entry.start),
      });
    }
    const marks = [];
    for (const { node, from, to } of targets) {
      let target = node;
      if (to < target.data.length) target.splitText(to);
      if (from > 0) target = target.splitText(from);
      if (!target.data.trim()) continue;
      const mark = document.createElement('mark');
      mark.className = HIGHLIGHT_CLASS;
      mark.dataset.waId = id;
      mark.style.cssText = `background:${color};color:inherit;padding:0;margin:0;border-radius:2px;cursor:pointer;`;
      target.parentNode.replaceChild(mark, target);
      mark.appendChild(target);
      marks.push(mark);
    }
    return marks;
  }

  function unhighlight(id) {
    for (const mark of document.querySelectorAll(`mark.${HIGHLIGHT_CLASS}[data-wa-id="${CSS.escape(id)}"]`)) {
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    }
  }

  function isHighlighted(id) {
    return !!document.querySelector(`mark.${HIGHLIGHT_CLASS}[data-wa-id="${CSS.escape(id)}"]`);
  }

  globalThis.WAAnchoring = { HIGHLIGHT_CLASS, buildIndex, describe, anchor, highlight, unhighlight, isHighlighted };
})();
