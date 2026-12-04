import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blobToDataUrl,
  cropBox,
  dataUrlToBlob,
  imageBody,
  noteText,
  screenshotFileIds,
  screenshotSources,
} from '../extension/images.js';

test('note text reads both single and multi-body annotations', () => {
  assert.equal(noteText({ body: { type: 'TextualBody', value: 'old style' } }), 'old style');
  assert.equal(noteText({ body: [{ type: 'TextualBody', value: 'new' }, imageBody('abc', 10, 10)] }), 'new');
  assert.equal(noteText({}), '');
});

test('screenshot ids come only from Drive file links', () => {
  const annotation = {
    body: [
      imageBody('good_Id-1', 10, 10),
      { type: 'Image', id: 'https://evil.example/file/d/stolen/view' },
      { type: 'Image', id: 'https://drive.google.com/file/d/../x/view' },
      { type: 'TextualBody', value: 'https://drive.google.com/file/d/text/view' },
    ],
  };
  assert.deepEqual(screenshotFileIds(annotation), ['good_Id-1']);
  assert.deepEqual(screenshotFileIds({ body: { type: 'TextualBody', value: '' } }), []);
});

test('image data URLs round-trip', async () => {
  const blob = new Blob([new Uint8Array([1, 2, 3, 250])], { type: 'image/jpeg' });
  const url = await blobToDataUrl(blob);
  assert.match(url, /^data:image\/jpeg;base64,/);
  const back = dataUrlToBlob(url);
  assert.equal(back.type, 'image/jpeg');
  assert.deepEqual([...new Uint8Array(await back.arrayBuffer())], [1, 2, 3, 250]);
});

test('shared screenshots are read from the authorized author file without additional Drive IDs', () => {
  const data = 'data:image/jpeg;base64,AQID';
  const annotation = { body: [imageBody('private_image', 10, 10), { type: 'Image', id: data },
    { type: 'Image', id: 'data:image/svg+xml;base64,PHN2Zz4=' }] };
  assert.deepEqual(screenshotSources(annotation), ['private_image', data]);
  assert.deepEqual(screenshotFileIds(annotation), ['private_image']);
});

for (const bad of [
  'data:image/svg+xml;base64,PHN2Zz4=',
  'data:text/html;base64,PGI+',
  'data:image/jpeg,notbase64',
  'data:image/jpeg;base64,abc$',
  'https://example.com/a.jpg',
  42,
]) {
  test(`rejects non-image data ${JSON.stringify(bad).slice(0, 40)}`, () => {
    assert.throws(() => dataUrlToBlob(bad), /Invalid image data/);
  });
}

test('rejects image data over the size limit', () => {
  const big = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
  assert.throws(() => dataUrlToBlob(big, 1000), /Invalid image data/);
  assert.equal(dataUrlToBlob(big, 4000).type, 'image/jpeg');
});

test('crop maps CSS pixels to device pixels', () => {
  const box = cropBox({ x: 10, y: 20, width: 100, height: 50 }, { width: 800 }, { width: 1600, height: 1200 });
  assert.deepEqual(box, { sx: 20, sy: 40, sw: 200, sh: 100, dw: 200, dh: 100 });
});

test('crop is clamped to the captured image', () => {
  const box = cropBox({ x: -50, y: 500, width: 1000, height: 1000 }, { width: 800 }, { width: 800, height: 600 });
  assert.deepEqual(box, { sx: 0, sy: 500, sw: 800, sh: 100, dw: 800, dh: 100 });
});

test('wide crops are scaled down to the maximum width', () => {
  const box = cropBox({ x: 0, y: 0, width: 1600, height: 400 }, { width: 1600 }, { width: 3200, height: 2000 }, 1600);
  assert.equal(box.dw, 1600);
  assert.equal(box.dh, 400);
});

test('empty or invalid crops are rejected', () => {
  const image = { width: 800, height: 600 };
  assert.equal(cropBox({ x: 0, y: 0, width: 2, height: 2 }, { width: 800 }, image), null);
  assert.equal(cropBox({ x: NaN, y: 0, width: 100, height: 100 }, { width: 800 }, image), null);
  assert.equal(cropBox({ x: 0, y: 0, width: 100, height: 100 }, { width: 0 }, image), null);
  assert.equal(cropBox({ x: 900, y: 0, width: 100, height: 100 }, { width: 800 }, image), null);
});
