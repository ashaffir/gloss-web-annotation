import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorOf, authorsFor, filterAnnotationPages, groupAnnotationPages } from '../extension/annotation-index.js';

const owner = { email: 'owner@example.com', name: 'Owner' };
const reviewer = { email: 'reviewer@example.com', name: 'Reviewer' };
const url = 'https://example.com/trust';
const note = (id, creator, text, created = '2026-12-02T12:00:00Z') => ({
  id, creator, created, body: { type: 'TextualBody', value: text },
  target: { selector: [{ type: 'TextQuoteSelector', exact: 'Controlled access' }] },
});

test('workspace indexing combines authors on a page and preserves notes without text anchors', () => {
  const pageNote = { ...note('page-note', reviewer, 'Check this section'),
    target: { selector: [{ type: 'CssSelector', value: 'main' }] },
    body: [{ type: 'TextualBody', value: 'Check this section' },
      { type: 'Image', id: 'https://drive.google.com/file/d/image_1/view', format: 'image/jpeg' }],
  };
  const pages = groupAnnotationPages([
    { url, title: 'Trust', user: owner, annotations: [note('own', owner, 'Owner note')] },
    { url, user: reviewer, annotations: [note('review', undefined, 'Review note'), pageNote] },
    { url: 'https://example.com/privacy', annotations: [note('other', reviewer, 'Policy note')] },
  ]);
  assert.equal(pages.length, 2);
  const trust = pages.find((page) => page.url === url);
  assert.equal(trust.title, 'Trust');
  assert.equal(trust.annotations.length, 3);
  assert.deepEqual(trust.annotations.find((a) => a.id === 'review').creator, reviewer);
  assert.deepEqual(trust.annotations.find((a) => a.id === 'page-note'), { ...pageNote, shared: true });
  assert.deepEqual(authorsFor(pages).map(({ name, count }) => ({ name, count })), [
    { name: 'Owner', count: 1 }, { name: 'Reviewer', count: 3 },
  ]);
});

test('author filters and search operate together across quotes, comments and page URLs', () => {
  const pages = groupAnnotationPages([
    { url, annotations: [note('own', owner, 'Use permissions'), note('review', reviewer, 'Use role-based access')] },
    { url: 'https://example.com/privacy', annotations: [note('privacy', reviewer, 'Retention period')] },
  ]);
  const author = authorOf({ creator: reviewer }).id;
  assert.deepEqual(filterAnnotationPages(pages, { author }).flatMap((entry) => entry.items.map((a) => a.id)), ['review', 'privacy']);
  for (const term of ['ROLE-BASED', 'controlled', '/trust', 'reviewer']) {
    const entries = filterAnnotationPages(pages, { author, term });
    assert.ok(entries.flatMap((entry) => entry.items).some((a) => a.id === 'review'));
    assert.ok(entries.flatMap((entry) => entry.items).every((a) => a.id !== 'own'));
  }
  assert.deepEqual(filterAnnotationPages(pages, { author, term: 'permissions' }), []);
  assert.equal(filterAnnotationPages(pages).flatMap((entry) => entry.items).length, 3);
});

test('an email identifies one author despite case differences, while identical names stay separate', () => {
  const pages = groupAnnotationPages([{ url, annotations: [
    note('one', { email: 'REVIEWER@EXAMPLE.COM', name: 'Reviewer' }, 'One'),
    note('two', { email: 'reviewer@example.com', name: 'Reviewer' }, 'Two'),
    note('three', { email: 'other@example.com', name: 'Reviewer' }, 'Three'),
  ] }]);
  assert.equal(authorsFor(pages).length, 2);
  assert.equal(filterAnnotationPages(pages, { author: 'email:reviewer@example.com' })[0].items.length, 2);
});

test('duplicate IDs use the latest saved annotation and pages sort by newest note', () => {
  const old = note('duplicate', reviewer, 'Old comment');
  const updated = { ...old, modified: '2026-12-03T12:00:00Z', body: { type: 'TextualBody', value: 'Updated comment' } };
  const pages = groupAnnotationPages([
    { url, annotations: [old] }, { url, annotations: [updated] },
    { url: 'https://example.com/new', annotations: [note('new', owner, 'Newest', '2026-12-03T12:01:00Z')] },
  ]);
  assert.equal(pages[0].url, 'https://example.com/new');
  assert.deepEqual(pages[1].annotations, [{ ...updated, shared: true }]);
});

test('a shared copy is shown as shared even when a newer private copy exists after an interrupted move', () => {
  const shared = note('same', reviewer, 'Shared');
  const pages = groupAnnotationPages([
    { url, shared: false, annotations: [{ ...shared, modified: '2026-12-04T12:00:00Z' }] },
    { url, shared: true, annotations: [shared] },
  ]);
  assert.equal(pages[0].annotations.length, 1);
  assert.equal(pages[0].annotations[0].shared, true);
});

test('unrelated data, invalid annotations and unsafe page links are excluded', () => {
  const pages = groupAnnotationPages([
    null, {}, { url, annotations: 'wrong' }, { url, annotations: [null, {}] },
    { url: 'javascript:alert(1)', annotations: [note('bad', reviewer, 'Bad')] },
    { url: 'file:///private/data', annotations: [note('local', reviewer, 'Local')] },
    { url: 'not a url', annotations: [note('invalid', reviewer, 'Invalid')] },
    { url, annotations: [note('valid', undefined, 'Valid')] },
  ]);
  assert.deepEqual(pages.map((page) => page.annotations.map((a) => a.id)), [['valid']]);
  assert.equal(authorsFor(pages)[0].name, 'Unknown author');
});
