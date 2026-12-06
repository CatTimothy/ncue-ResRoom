import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG, app, gql, loginWith, newAlbum, upload, uploadJson } from '../../../test/helpers.js';

const CREATE = `mutation ($albumId: ID!, $days: Int, $max: Int) {
  createAlbumUploadLink(albumId: $albumId, days: $days, maxUploads: $max) { token link { id albumId createdBy uploadCount maxUploads expiresAt } }
}`;
const INFO = 'query ($t: String!) { albumUploadLink(token: $t) { albumName remaining } }';
const UPLOAD = 'mutation ($token: String!, $file: File!, $alt: String!) { uploadPhotoWithLink(token: $token, file: $file, alt: $alt) { id albumId url } }';
const LINKS = 'query ($id: ID!) { albumUploadLinks(albumId: $id) { id uploadCount } }';

const uploadWith = (token, alt = '訪客照片', header = token) => upload(UPLOAD, { token, alt }, PNG, 'guest.png', { 'X-Upload-Token': header });
const photoCount = async (albumId) => (await gql('query ($id: ID!) { album(id: $id) { photoCount } }', { id: albumId })).data.album.photoCount;

test('album managers can share an upload link that lets anyone add photos until it runs out', async () => {
  const album = await newAlbum('訪客上傳');

  // 只有管理相簿的人能建立與查看連結
  assert.equal((await gql(CREATE, { albumId: album.id }, {})).errors[0].extensions.code, 'UNAUTHENTICATED');
  const editor = await loginWith('links.editor', ['MANAGE_PAGES']);
  assert.equal((await gql(CREATE, { albumId: album.id }, editor)).errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await gql(LINKS, { id: album.id }, editor)).errors[0].extensions.code, 'FORBIDDEN');
  assert.match((await gql(CREATE, { albumId: album.id, days: 366 })).errors[0].message, /不可大於 365 天/);
  const yearLong = (await gql(CREATE, { albumId: album.id, days: 365 })).data.createAlbumUploadLink.link;
  assert.ok(new Date(yearLong.expiresAt) - Date.now() > 364 * 24 * 60 * 60 * 1000);
  await gql('mutation ($id: ID!) { deleteAlbumUploadLink(id: $id) }', { id: yearLong.id });
  assert.match((await gql(CREATE, { albumId: album.id, max: 0 })).errors[0].message, /不可小於 1 張/);
  assert.match((await gql(CREATE, { albumId: '99999' })).errors[0].message, /找不到/);

  const { token, link } = (await gql(CREATE, { albumId: album.id, days: 1, max: 2 })).data.createAlbumUploadLink;
  assert.equal(link.createdBy, 'admin');
  assert.deepEqual([link.uploadCount, link.maxUploads], [0, 2]);

  // 沒有登入也看得到上傳頁的資訊並上傳
  assert.deepEqual((await gql(INFO, { t: token }, {})).data.albumUploadLink, { albumName: '訪客上傳', remaining: 2 });
  assert.equal((await gql(INFO, { t: 'wrong' }, {})).data.albumUploadLink, null);
  const first = await (await uploadWith(token)).json();
  assert.equal(first.errors, undefined);
  assert.equal(first.data.uploadPhotoWithLink.albumId, album.id);
  assert.equal((await fetch(app.base + first.data.uploadPhotoWithLink.url)).status, 200);

  // 沒有標頭、標頭錯誤或和參數不同的權杖都不行
  assert.equal((await upload(UPLOAD, { token, alt: 'x' }, PNG, 'a.png', {})).status, 401);
  assert.equal((await uploadWith(token, 'x', 'wrong-token')).status, 403);
  assert.equal((await (await uploadWith('wrong-token', 'x', token)).json()).errors[0].extensions.code, 'FORBIDDEN');
  // 權杖只能用在這個 mutation，不能拿來做其他上傳
  const other = await uploadJson('mutation ($file: File!, $alt: String!, $albumId: ID!) { uploadPhoto(file: $file, alt: $alt, albumId: $albumId) { id } }',
    { alt: 'x', albumId: album.id }, PNG, 'a.png', { 'X-Upload-Token': token });
  assert.equal(other.errors[0].extensions.code, 'UNAUTHENTICATED');

  // 不是圖片的檔案會失敗，且不佔名額
  const bad = await (await upload(UPLOAD, { token, alt: 'x' }, Buffer.from('not an image'), 'a.png', { 'X-Upload-Token': token })).json();
  assert.ok(bad.errors);
  assert.equal((await gql(INFO, { t: token }, {})).data.albumUploadLink.remaining, 1);

  assert.equal((await (await uploadWith(token)).json()).errors, undefined);
  assert.equal(await photoCount(album.id), 2);
  // 用完之後失效
  assert.equal((await gql(INFO, { t: token }, {})).data.albumUploadLink, null);
  assert.equal((await uploadWith(token)).status, 403);
  assert.deepEqual((await gql(LINKS, { id: album.id })).data.albumUploadLinks, [{ id: link.id, uploadCount: 2 }]);

  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
});

test('upload links stop working when they expire or are deleted', async () => {
  const album = await newAlbum('連結期限');
  const create = async () => (await gql(CREATE, { albumId: album.id })).data.createAlbumUploadLink;

  const expiring = await create();
  await app.db.prepare("UPDATE album_upload_links SET expires_at = now() - interval '1 second' WHERE id = $1").run(expiring.link.id);
  assert.equal((await gql(INFO, { t: expiring.token }, {})).data.albumUploadLink, null);
  assert.equal((await uploadWith(expiring.token)).status, 403);

  const deleted = await create();
  assert.equal((await gql('mutation ($id: ID!) { deleteAlbumUploadLink(id: $id) }', { id: deleted.link.id })).data.deleteAlbumUploadLink, true);
  assert.equal((await uploadWith(deleted.token)).status, 403);

  // 刪除相簿時連結一起刪除
  const remaining = await create();
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
  assert.equal((await gql(INFO, { t: remaining.token }, {})).data.albumUploadLink, null);
});
