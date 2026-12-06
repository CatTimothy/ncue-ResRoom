// 相簿照片的順序、批次處理與打包下載
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, auth, gql, newAlbum, PNG, unzip, uploadJson, UPLOAD_PHOTO } from '../../../test/helpers.js';

const PHOTOS = 'query ($albumId: ID!) { photos(albumId: $albumId) { id alt albumId filename } }';
const MOVE = 'mutation ($id: ID!, $afterId: ID) { movePhoto(id: $id, afterId: $afterId) }';

const altsOf = async (albumId) => (await gql(PHOTOS, { albumId })).data.photos.map((photo) => photo.alt);

/** 依序上傳，回傳 { 說明: id }；畫面上新的在前面 */
async function uploadAll(albumId, alts) {
  const ids = {};
  for (const alt of alts) ids[alt] = (await uploadJson(UPLOAD_PHOTO, { alt, albumId }, PNG, `${alt}.png`)).data.uploadPhoto.id;
  return ids;
}

test('photos are shown newest first and can be reordered within their album', async () => {
  const album = await newAlbum('排序');
  const other = await newAlbum('另一本');
  const ids = await uploadAll(album.id, ['a', 'b', 'c', 'd']);
  assert.deepEqual(await altsOf(album.id), ['d', 'c', 'b', 'a']);

  // 往後移：d 放在 b 後面
  assert.equal((await gql(MOVE, { id: ids.d, afterId: ids.b })).data.movePhoto, true);
  assert.deepEqual(await altsOf(album.id), ['c', 'b', 'd', 'a']);
  // 往前移，以及移到最前面
  await gql(MOVE, { id: ids.a, afterId: ids.c });
  assert.deepEqual(await altsOf(album.id), ['c', 'a', 'b', 'd']);
  await gql(MOVE, { id: ids.d, afterId: null });
  assert.deepEqual(await altsOf(album.id), ['d', 'c', 'a', 'b']);

  // 封面是第一張
  const cover = (await gql('query ($id: ID!) { album(id: $id) { coverUrl } }', { id: album.id })).data.album.coverUrl;
  const [first] = (await gql('query ($albumId: ID!) { photos(albumId: $albumId, limit: 1) { alt url } }', { albumId: album.id })).data.photos;
  assert.deepEqual([first.alt, cover], ['d', first.url]);

  // 不同相簿的照片不能互相排序
  const [elsewhere] = Object.values(await uploadAll(other.id, ['x']));
  assert.match((await gql(MOVE, { id: ids.a, afterId: elsewhere })).errors[0].message, /不在同一本相簿/);
  assert.deepEqual(await altsOf(album.id), ['d', 'c', 'a', 'b']);

  // 移到另一本相簿的照片排在最前面
  await gql('mutation ($id: ID!, $albumId: ID!) { updatePhoto(id: $id, alt: "b", albumId: $albumId) { id } }', { id: ids.b, albumId: other.id });
  assert.deepEqual(await altsOf(other.id), ['b', 'x']);

  // 沒有權限時不能排序
  assert.ok((await gql(MOVE, { id: ids.a, afterId: null }, {})).errors);
});

test('photos can be deleted, moved and renamed in batches', async () => {
  const album = await newAlbum('批次');
  const target = await newAlbum('目的地');
  const ids = await uploadAll(album.id, ['p1', 'p2', 'p3', 'p4']);
  await uploadAll(target.id, ['t1']);

  // 移動：彼此的順序不變，排在目的地的最前面
  const moved = await gql('mutation ($ids: [ID!]!, $albumId: ID!) { movePhotos(ids: $ids, albumId: $albumId) }', { ids: [ids.p1, ids.p3], albumId: target.id });
  assert.equal(moved.data.movePhotos, 2);
  assert.deepEqual(await altsOf(target.id), ['p3', 'p1', 't1']);
  assert.deepEqual(await altsOf(album.id), ['p4', 'p2']);

  // 改說明：每張各自的說明，前後空白會去掉
  const SET = 'mutation ($items: [PhotoAltInput!]!) { updatePhotoAlts(items: $items) }';
  const set = (items) => gql(SET, { items });
  assert.equal((await set([{ id: ids.p2, alt: '  合照 ' }, { id: ids.p4, alt: '頒獎' }])).data.updatePhotoAlts, 2);
  assert.deepEqual(await altsOf(album.id), ['頒獎', '合照']);
  assert.equal((await set([{ id: ids.p2, alt: ' ' }])).errors[0].message, '照片說明不可為空');
  assert.equal((await set([{ id: ids.p2, alt: 'x'.repeat(501) }])).errors[0].message, '照片說明不可超過 500 字');
  assert.equal((await set([])).errors[0].message, '請先選擇照片');
  assert.deepEqual(await altsOf(album.id), ['頒獎', '合照']);
  // 照片的原始檔名，讓網站可以改用檔名當說明
  assert.deepEqual((await gql(PHOTOS, { albumId: album.id })).data.photos.map((photo) => photo.filename), ['p4.png', 'p2.png']);

  // 刪除
  const removed = await gql('mutation ($ids: [ID!]!) { deletePhotos(ids: $ids) }', { ids: [ids.p2, ids.p4] });
  assert.equal(removed.data.deletePhotos, 2);
  assert.deepEqual(await altsOf(album.id), []);

  // 沒有權限時不能批次處理
  assert.ok((await gql('mutation ($ids: [ID!]!) { deletePhotos(ids: $ids) }', { ids: [ids.p1] }, {})).errors);
  assert.deepEqual(await altsOf(target.id), ['p3', 'p1', 't1']);
});

test('selected photos download as a ZIP of the original files; hidden albums only for album managers', async () => {
  const album = await newAlbum('打包');
  await uploadAll(album.id, ['same', 'same', 'other']);
  const all = (await gql(PHOTOS, { albumId: album.id })).data.photos.map((photo) => photo.id);
  assert.equal(all.length, 3);
  const url = `${app.base}/files/photos.zip?ids=${all.join(',')}`;

  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  const files = unzip(Buffer.from(await res.arrayBuffer()));
  // 同名的檔案加上編號，順序和畫面一樣
  assert.deepEqual([...files.keys()], ['other.png', 'same.png', 'same (2).png']);
  assert.deepEqual(files.get('other.png'), PNG);

  assert.equal((await fetch(`${app.base}/files/photos.zip?ids=abc`)).status, 400);
  assert.equal((await fetch(`${app.base}/files/photos.zip`)).status, 400);

  // 隱藏的相簿：訪客拿不到，管理者可以
  await app.db.prepare('UPDATE albums SET hidden = true WHERE id = $1').run(album.id);
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(url, { headers: auth })).status, 200);
});
