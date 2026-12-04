import { noteText } from './images.js';

export function authorOf(annotation) {
  const creator = annotation.creator || {};
  const email = String(creator.email || '').trim().toLowerCase();
  const name = String(creator.name || '').trim();
  return { id: email ? `email:${email}` : name ? `name:${name}` : 'unknown', email, name: name || email || 'Unknown author' };
}

export function quoteOf(annotation) {
  return annotation.target?.selector?.find((s) => s.type === 'TextQuoteSelector')?.exact || '';
}

export function groupAnnotationPages(contents) {
  const pages = new Map();
  const entries = contents.flatMap((content) => Array.isArray(content?.pages)
    ? content.pages.map((page) => ({ ...page, user: content.user, shared: content.shared })) : [content]);
  for (const content of entries) {
    if (!content?.url || !Array.isArray(content.annotations)) continue;
    try {
      if (!['http:', 'https:'].includes(new URL(content.url).protocol)) continue;
    } catch {
      continue;
    }
    let page = pages.get(content.url);
    if (!page) {
      page = { url: content.url, title: content.title || '', annotations: new Map() };
      pages.set(content.url, page);
    }
    if (!page.title && content.title) page.title = content.title;
    for (const annotation of content.annotations) {
      if (!annotation?.id) continue;
      const creator = { ...content.user, ...annotation.creator };
      const shared = content.shared !== false;
      const existing = page.annotations.get(annotation.id);
      if (!existing || (shared && !existing.shared) || (shared === existing.shared &&
        (annotation.modified || annotation.created || '') > (existing.modified || existing.created || ''))) {
        page.annotations.set(annotation.id, { ...annotation, creator, shared });
      }
    }
  }
  return [...pages.values()]
    .filter((page) => page.annotations.size)
    .map((page) => ({ ...page, annotations: [...page.annotations.values()] }))
    .sort((a, b) => latest(b).localeCompare(latest(a)));
}

function latest(page) {
  return page.annotations.reduce((max, a) => ((a.created || '') > max ? a.created : max), '');
}

export function authorsFor(pages) {
  const authors = new Map();
  for (const page of pages) {
    for (const annotation of page.annotations) {
      const author = authorOf(annotation);
      const existing = authors.get(author.id);
      if (existing) {
        existing.count++;
        if (existing.name === existing.email && author.name !== author.email) existing.name = author.name;
      } else {
        authors.set(author.id, { ...author, count: 1 });
      }
    }
  }
  return [...authors.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function filterAnnotationPages(pages, { author = '', term = '' } = {}) {
  const search = term.trim().toLowerCase();
  return pages
    .map((page) => ({
      page,
      items: page.annotations
        .filter((annotation) => {
          const person = authorOf(annotation);
          return (!author || person.id === author) &&
            (!search || [page.title, page.url, quoteOf(annotation), noteText(annotation), person.name, person.email]
              .some((value) => String(value || '').toLowerCase().includes(search)));
        })
        .sort((a, b) => (b.created || '').localeCompare(a.created || '')),
    }))
    .filter((entry) => entry.items.length);
}
