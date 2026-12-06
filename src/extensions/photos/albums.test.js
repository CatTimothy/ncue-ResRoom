import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import {
  createDatabase, dropDatabase, app, gql, uploadJson, newAlbum, SAVE_ALBUM, PNG, auth, upload, uploadsCount, UPLOAD_PHOTO, until,
} from '../../../test/helpers.js';
import { openDb } from '../../db/index.js';

test('new albums default to today in Taiwan, and editing keeps the event date', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(Date.now());
  const QUERY = 'query ($id: ID!) { album(id: $id) { eventDate } }';
  const album = await newAlbum('今天的活動');
  assert.equal((await gql(QUERY, { id: album.id })).data.album.eventDate, today);

  await gql(SAVE_ALBUM, { id: album.id, name: '改過的名稱', eventDate: '2020-01-02' });
  await gql(SAVE_ALBUM, { id: album.id, name: '再改一次' });
  assert.equal((await gql(QUERY, { id: album.id })).data.album.eventDate, '2020-01-02');
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
});

test('old albums keep their publish day as the event date', async () => {
  const database = await createDatabase();
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`
    CREATE TABLE albums (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      modified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT albums_name_check CHECK (name ~ '\\S' AND char_length(name) <= 100)
    );
    CREATE INDEX albums_published_at_idx ON albums (published_at DESC, id DESC);
    INSERT INTO albums (name, published_at) VALUES ('舊相簿', '2026-03-15T16:30:00Z');
  `);
  await client.end();

  try {
    await (await openDb(database.url)).close(); // 第一次升級
    const db = await openDb(database.url); // 再次啟動不會出錯，也不會改變資料
    try {
      const row = await db.prepare('SELECT * FROM albums').get();
      assert.equal(row.name, '舊相簿');
      assert.equal(row.eventDate, '2026-03-16', 'uses the Taiwan date');
      assert.equal(row.publishedAt, undefined);
      const added = await db.prepare("INSERT INTO albums (name) VALUES ('新') RETURNING event_date").get();
      assert.match(added.eventDate, /^\d{4}-\d{2}-\d{2}$/);
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});

test('album CRUD: event date, ordering, search and deleting removes its photos and files', async () => {
  const count = uploadsCount();
  const album = (await gql(SAVE_ALBUM, { name: '  110(1)校外參訪  ', eventDate: '2026-03-16' })).data.saveAlbum;
  assert.equal(album.name, '110(1)校外參訪');
  assert.equal(album.eventDate, '2026-03-16');
  assert.equal(album.photoCount, 0);
  assert.equal(album.coverUrl, null);
  assert.equal(album.modifiedAt, album.createdAt);
  assert.match((await gql(SAVE_ALBUM, { name: '   ' })).errors[0].message, /相簿名稱/);
  assert.match((await gql(SAVE_ALBUM, { id: '99999', name: 'a' })).errors[0].message, /找不到/);

  const search = async (text, headers = {}) => (await gql(
    'query ($s: String) { albums(search: $s) { name } }',
    { s: text },
    headers,
  )).data.albums.map((row) => row.name);

  // 空相簿不公開列出
  assert.deepEqual(await search('校外參訪'), []);
  assert.deepEqual(await search('校外參訪', auth), ['110(1)校外參訪']);

  const first = (await uploadJson(UPLOAD_PHOTO, { alt: 'a', albumId: album.id }, PNG, 'a.png')).data.uploadPhoto;
  const second = (await uploadJson(UPLOAD_PHOTO, { alt: 'b', albumId: album.id }, PNG, 'b.png')).data.uploadPhoto;
  assert.deepEqual(await search('校外參訪'), ['110(1)校外參訪']);
  assert.deepEqual(await search('115/3/16'), ['110(1)校外參訪']);

  const query = 'query ($id: ID!) { album(id: $id) { photoCount coverUrl } photos(albumId: $id) { id } }';
  const detail = (await gql(query, { id: album.id })).data;
  assert.equal(detail.album.photoCount, 2);
  assert.equal(detail.album.coverUrl, second.url);
  assert.deepEqual(detail.photos.map((row) => row.id), [second.id, first.id]);

  // 依活動日期由新到舊排列，和建立順序無關
  const older = await gql(SAVE_ALBUM, { name: '更早的活動', eventDate: '2020-01-02' });
  const newer = await gql(SAVE_ALBUM, { name: '更新的活動', eventDate: '2030-01-02' });
  const names = (await gql('{ albums(limit: 100) { name } }')).data.albums.map((row) => row.name);
  assert.ok(names.indexOf('更新的活動') < names.indexOf('110(1)校外參訪'));
  assert.ok(names.indexOf('110(1)校外參訪') < names.indexOf('更早的活動'));
  for (const { data: { saveAlbum: { id } } } of [older, newer]) {
    await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id });
  }

  // 編輯時可改活動日期；不傳就不變。日期未來的相簿照樣公開
  const moved = (await gql(SAVE_ALBUM, { id: album.id, name: '110(1)校外參訪', eventDate: '2099-01-01' })).data.saveAlbum;
  assert.equal(moved.eventDate, '2099-01-01');
  assert.ok(moved.modifiedAt > moved.createdAt);
  assert.equal((await gql(SAVE_ALBUM, { id: album.id, name: '110(1)校外參訪' })).data.saveAlbum.eventDate, '2099-01-01');
  assert.match((await gql(SAVE_ALBUM, { id: album.id, name: 'a', eventDate: 'x' })).errors[0].message, /格式/);
  const anonymous = (await gql(query, { id: album.id }, {})).data;
  assert.equal(anonymous.album.photoCount, 2);
  assert.equal(anonymous.photos.length, 2);
  assert.deepEqual(await search('校外參訪'), ['110(1)校外參訪']);
  assert.ok((await gql('{ albums { publishedAt } }')).errors, 'publishedAt is gone');

  assert.equal((await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id })).data.deleteAlbum, true);
  assert.equal((await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id })).data.deleteAlbum, false);
  assert.equal(uploadsCount(), count);
  assert.equal((await fetch(app.base + first.url)).status, 404);
  assert.equal((await fetch(app.base + second.originalUrl)).status, 404);
});

test('hidden albums are only visible to album managers and left out of the public site', async () => {
  const save = (variables) => gql(`mutation ($id: ID, $name: String!, $hidden: Boolean) {
    saveAlbum(id: $id, name: $name, hidden: $hidden) { id hidden }
  }`, variables);
  const album = (await save({ name: '隱藏測試', hidden: true })).data.saveAlbum;
  assert.equal(album.hidden, true);
  await uploadJson(UPLOAD_PHOTO, { alt: 'a', albumId: album.id }, PNG, 'a.png');

  const view = async (headers) => (await gql(
    'query ($id: ID!, $s: String) { album(id: $id) { id } photos(albumId: $id) { id } albums(search: $s) { id } }',
    { id: album.id, s: '隱藏測試' },
    headers,
  )).data;
  assert.deepEqual(await view({}), { album: null, photos: [], albums: [] });
  const managed = await view(auth);
  assert.equal(managed.album.id, album.id);
  assert.equal(managed.photos.length, 1);
  assert.equal(managed.albums.length, 1);
  const sitemap = async () => (await fetch(`${app.base}/sitemap.xml`)).text();
  assert.ok(!(await sitemap()).includes(`/photos/${album.id}<`));

  // 沒有指定 hidden 時維持原狀；取消隱藏後公開
  assert.equal((await save({ id: album.id, name: '隱藏測試' })).data.saveAlbum.hidden, true);
  assert.equal((await save({ id: album.id, name: '隱藏測試', hidden: false })).data.saveAlbum.hidden, false);
  assert.equal((await view({})).album.id, album.id);
  await until(async () => (await sitemap()).includes(`/photos/${album.id}<`));
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
});

test('albums have an optional description that keeps line breaks and shows on the public pages', async () => {
  const save = (variables) => gql(`mutation ($id: ID, $name: String!, $description: String) {
    saveAlbum(id: $id, name: $name, description: $description) { id description }
  }`, variables);
  const album = (await save({ name: '說明測試', description: '  第一行\n第二行  ' })).data.saveAlbum;
  assert.equal(album.description, '第一行\n第二行');
  assert.equal((await save({ id: album.id, name: '說明測試' })).data.saveAlbum.description, '第一行\n第二行', 'kept when not given');
  assert.equal((await save({ name: '太長', description: 'x'.repeat(2001) })).errors[0].message, '相簿說明不可大於 2000 字元');
  assert.equal((await save({ name: '沒有說明' })).data.saveAlbum.description, '');

  await uploadJson(UPLOAD_PHOTO, { alt: 'a', albumId: album.id }, PNG, 'a.png');
  // 沒有 JavaScript 時的頁面與搜尋引擎的描述用相簿說明
  app.noscript.invalidate();
  await until(async () => JSON.stringify((await app.noscript.get(`/photos/${album.id}`)).page ?? '').includes('第一行\\n第二行'));
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
});

test('photo upload, serving, filter and delete', async () => {
  const count = uploadsCount();
  const displayCount = readdirSync(join(app.dataDir, 'display')).length;
  const album = await newAlbum('111(1)活動');
  const { data } = await uploadJson(UPLOAD_PHOTO, { alt: '合照', albumId: album.id }, PNG, 'evil.html');
  const photo = data.uploadPhoto;
  assert.match(photo.url, /^\/files\/display\/[0-9a-f-]{36}\.webp$/);
  assert.match(photo.originalUrl, /^\/files\/[0-9a-f-]{36}\.png$/);

  // 網頁顯示的是壓縮版
  const display = await fetch(app.base + photo.url);
  assert.equal(display.headers.get('content-type'), 'image/webp');
  assert.equal(display.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal(display.headers.get('content-disposition'), null);
  assert.equal((await sharp(Buffer.from(await display.arrayBuffer())).metadata()).format, 'webp');

  // 原始檔只能下載，內容不變；檔名不能用來偽裝格式
  const original = await fetch(app.base + photo.originalUrl);
  assert.equal(original.headers.get('content-type'), 'application/octet-stream');
  assert.equal(original.headers.get('cache-control'), 'no-store');
  assert.equal(original.headers.get('content-disposition'), "attachment; filename*=UTF-8''evil.png");
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), PNG);

  const listed = await gql('query ($id: ID!) { photos(albumId: $id) { id } }', { id: album.id });
  assert.deepEqual(listed.data.photos, [{ id: photo.id }]);

  const other = await newAlbum('其他相簿');
  const UPDATE_PHOTO = `mutation ($id: ID!, $alt: String!, $albumId: ID!) {
    updatePhoto(id: $id, alt: $alt, albumId: $albumId) { id albumId url alt }
  }`;
  const updated = (await gql(UPDATE_PHOTO, { id: photo.id, alt: '  新說明  ', albumId: other.id })).data.updatePhoto;
  assert.deepEqual(updated, { id: photo.id, albumId: other.id, url: photo.url, alt: '新說明' });
  assert.equal(readdirSync(join(app.dataDir, 'display')).length, displayCount + 1);
  assert.match((await gql(UPDATE_PHOTO, { id: photo.id, alt: '   ', albumId: other.id })).errors[0].message, /alt/);
  assert.match((await gql(UPDATE_PHOTO, { id: photo.id, alt: 'x', albumId: '99999' })).errors[0].message, /相簿/);
  assert.match((await gql(UPDATE_PHOTO, { id: '99999', alt: 'x', albumId: other.id })).errors[0].message, /找不到/);

  await gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id: photo.id });
  assert.equal(uploadsCount(), count);
  assert.equal(readdirSync(join(app.dataDir, 'display')).length, displayCount);
  assert.equal((await fetch(app.base + photo.url)).status, 404);
  assert.equal((await fetch(app.base + photo.originalUrl)).status, 404);
});

test('old photos table is upgraded without losing data', async () => {
  const database = await createDatabase();
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`
    CREATE TABLE photos (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      stored_name TEXT NOT NULL UNIQUE,
      alt TEXT NOT NULL,
      album TEXT,
      size INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT photos_size_check CHECK (size BETWEEN 0 AND 10485760)
    );
    INSERT INTO photos (stored_name, alt, album, size) VALUES
      ('a.png', '舊照片', '110(1)活動', 5), ('c.png', '同相簿', '110(1)活動', 5), ('d.png', '沒相簿', NULL, 5);
  `);
  await client.end();

  try {
    await (await openDb(database.url)).close();
    const db = await openDb(database.url);
    try {
      const rows = await db.prepare(`
        SELECT p.*, a.name FROM photos p JOIN albums a ON a.id = p.album_id ORDER BY p.id
      `).all();
      assert.deepEqual(rows.map((row) => row.name), ['110(1)活動', '110(1)活動', '未分類']);
      assert.equal(rows[0].alt, '舊照片');
      assert.equal(rows[0].filename, null);
      assert.equal(rows[0].album, undefined);
      assert.equal((await db.prepare('SELECT count(*)::int AS n FROM albums').get()).n, 2);
      await db.prepare("INSERT INTO photos (stored_name, alt, album_id) VALUES ('b.png', 'b', $1)").run(rows[0].albumId);
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});
