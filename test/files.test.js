import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { openDb } from '../src/db/index.js';
import {
  PNG, createDatabase, dropDatabase, start, app, auth, post, gql, upload, uploadJson, newAlbum, uploadsCount,
  SAVE_PAGE, SAVE_ANNOUNCEMENT, UPLOAD_PHOTO, SAVE_ALBUM, UPLOAD_DOCUMENT, resetNavigation,
} from './helpers.js';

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

test('large photos keep the original and show a smaller, compressed copy', async () => {
  // 隨機雜訊幾乎無法壓縮，檔案會超過舊的 10 MB 與 21 MB 上限
  const big = await sharp(randomBytes(3200 * 2400 * 3), { raw: { width: 3200, height: 2400, channels: 3 } }).png().toBuffer();
  assert.ok(big.length > 21 * 1024 * 1024);

  const photo = (await uploadJson(UPLOAD_PHOTO, { alt: '大照片', albumId: (await newAlbum('大照片')).id }, big, '活動 大圖.PNG')).data.uploadPhoto;
  const display = Buffer.from(await (await fetch(app.base + photo.url)).arrayBuffer());
  const { width, height } = await sharp(display).metadata();
  assert.deepEqual([width, height], [1600, 1200]);
  assert.ok(display.length < big.length);

  const original = await fetch(app.base + photo.originalUrl);
  assert.equal(original.headers.get('content-disposition'), `attachment; filename*=UTF-8''${encodeURIComponent('活動 大圖.png')}`);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), big);

  // 壓縮版不見時（例如只還原了原始檔的備份）會自動重新產生
  rmSync(join(app.dataDir, 'display'), { recursive: true });
  mkdirSync(join(app.dataDir, 'display'));
  assert.equal((await fetch(app.base + photo.url)).status, 200);
  await gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id: photo.id });
});

test('a photo can be deleted while a download of it was interrupted', async () => {
  const big = await sharp(randomBytes(1000 * 1000 * 3), { raw: { width: 1000, height: 1000, channels: 3 } }).png().toBuffer();
  const photo = (await uploadJson(UPLOAD_PHOTO, { alt: '中斷', albumId: (await newAlbum('中斷')).id }, big, 'a.png')).data.uploadPhoto;
  const controller = new AbortController();
  const response = await fetch(app.base + photo.originalUrl, { signal: controller.signal });
  await response.body.getReader().read();
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const count = uploadsCount();
  assert.equal((await gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id: photo.id })).data.deletePhoto, true);
  assert.equal(uploadsCount(), count - 1);
});

test('photo compression respects orientation, strips EXIF and handles every format', async () => {
  const album = await newAlbum('格式');
  const base = sharp({ create: { width: 40, height: 20, channels: 3, background: '#cc3366' } });
  const rotated = await base.clone().jpeg().withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'private' } } }).toBuffer();
  assert.equal((await sharp(rotated).metadata()).orientation, 6);
  const photo = (await uploadJson(UPLOAD_PHOTO, { alt: '旋轉', albumId: album.id }, rotated, 'a.jpg')).data.uploadPhoto;
  const meta = await sharp(Buffer.from(await (await fetch(app.base + photo.url)).arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [20, 40]);
  assert.equal(meta.exif, undefined);
  await gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id: photo.id });

  for (const format of ['jpeg', 'gif', 'webp', 'avif', 'tiff']) {
    const bytes = await base.clone().toFormat(format).toBuffer();
    const { data, errors } = await uploadJson(UPLOAD_PHOTO, { alt: format, albumId: album.id }, bytes, `a.${format}`);
    assert.equal(errors, undefined, format);
    assert.equal((await fetch(app.base + data.uploadPhoto.url)).status, 200, format);
    await gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id: data.uploadPhoto.id });
  }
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

test('old content_images table is merged into photos', async () => {
  const database = await createDatabase();
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`
    CREATE TABLE content_images (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      stored_name TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    INSERT INTO content_images (stored_name, filename, size, created_at) VALUES
      ('a.png', '活動 照片.png', 5, '2020-06-01T00:00:00Z'), ('b.png', '.png', 5, now());
  `);
  await client.end();

  try {
    await (await openDb(database.url)).close();
    const db = await openDb(database.url);
    try {
      assert.equal((await db.prepare("SELECT to_regclass('content_images') AS t").get()).t, null);
      const rows = await db.prepare('SELECT stored_name, alt, album_id, filename, created_at FROM photos ORDER BY stored_name').all();
      assert.deepEqual(rows.map(({ storedName, alt, albumId, filename }) => ({ storedName, alt, albumId, filename })), [
        { storedName: 'a.png', alt: '活動 照片', albumId: null, filename: '活動 照片.png' },
        { storedName: 'b.png', alt: 'image', albumId: null, filename: '.png' },
      ]);
      assert.equal(new Date(rows[0].createdAt).getUTCFullYear(), 2020);
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});

test('rejected photos leave no file behind', async () => {
  const album = await newAlbum('拒絕');
  const count = uploadsCount();
  const fake = await uploadJson(UPLOAD_PHOTO, { alt: 'x', albumId: album.id }, '<svg onload="alert(1)"/>', 'a.png');
  assert.match(fake.errors[0].message, /JPEG/);
  const broken = await uploadJson(UPLOAD_PHOTO, { alt: 'x', albumId: album.id }, PNG.subarray(0, 12), 'a.png');
  assert.match(broken.errors[0].message, /無法讀取|僅接受/);
  const noAlt = await uploadJson(UPLOAD_PHOTO, { alt: '   ', albumId: album.id }, PNG, 'a.png');
  assert.match(noAlt.errors[0].message, /alt/);
  const noAlbum = await uploadJson(UPLOAD_PHOTO, { alt: 'a', albumId: '99999' }, PNG, 'a.png');
  assert.match(noAlbum.errors[0].message, /相簿/);
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(40)]);
  const named = await uploadJson(UPLOAD_PHOTO, { alt: 'a', albumId: album.id }, heic, 'iphone.jpg');
  assert.match(named.errors[0].message, /iphone\.jpg.*HEIC/);
  assert.equal(uploadsCount(), count);
});

test('documents download with their original name', async () => {
  const { data } = await uploadJson(UPLOAD_DOCUMENT, { title: '申請表', category: '111-1' }, 'hello', '伴讀 申請表.odt');
  const doc = data.uploadDocument;
  assert.equal(doc.size, 5);

  const served = await fetch(app.base + doc.url);
  assert.equal(served.headers.get('content-type'), 'application/octet-stream');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    served.headers.get('content-disposition'),
    `attachment; filename*=UTF-8''${encodeURIComponent('伴讀 申請表.odt')}`,
  );

  // ?inline 只讓 PDF 與 Word 在瀏覽器裡開啟，其他文件仍然下載（Word 的結果依有沒有安裝 LibreOffice 而不同，這裡不測）
  assert.equal((await fetch(`${app.base}${doc.url}?inline`)).headers.get('content-type'), 'application/octet-stream');
  const pdf = (await uploadJson(UPLOAD_DOCUMENT, { title: '簡章' }, '%PDF-1.4', '簡章.pdf')).data.uploadDocument;
  const inline = await fetch(`${app.base}${pdf.url}?inline`);
  assert.equal(inline.headers.get('content-type'), 'application/pdf');
  assert.match(inline.headers.get('content-disposition'), /^inline;/);
  assert.match(inline.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.equal((await fetch(app.base + pdf.url)).headers.get('content-type'), 'application/octet-stream');
  await gql('mutation ($id: ID!) { deleteDocument(id: $id) }', { id: pdf.id });

  const count = uploadsCount();
  const bad = await uploadJson(UPLOAD_DOCUMENT, { title: 'x' }, 'x', 'a.exe');
  assert.match(bad.errors[0].message, /不支援/);
  assert.equal(uploadsCount(), count);

  await gql('mutation ($id: ID!) { deleteDocument(id: $id) }', { id: doc.id });
  assert.equal((await fetch(app.base + doc.url)).status, 404);
});

test('the built website is served, with client-side routes falling back to index.html', async () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'resroom-public-'));
  mkdirSync(join(publicDir, 'assets'));
  writeFileSync(join(publicDir, 'index.html'), '<title>網站</title>');
  writeFileSync(join(publicDir, 'assets', 'app-abc.js'), 'run()');
  writeFileSync(join(publicDir, 'logo.webp'), 'logo');
  writeFileSync(join(publicDir, '..', 'resroom-outside.txt'), 'secret');
  const site = await start({ publicDir });
  try {
    for (const path of ['/', '/photos', '/announcements/5', '/pages/some-page']) {
      const res = await fetch(site.base + path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8', path);
      assert.equal(res.headers.get('cache-control'), 'no-cache', path);
      // 公開頁面換上這一頁的標題（沒有 <div id="app"> 時不放 <noscript>，見下一個測試）
      assert.match(await res.text(), /^<title>[^<]+<\/title>$/, path);
    }

    const asset = await fetch(`${site.base}/assets/app-abc.js`);
    assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(await asset.text(), 'run()');
    assert.equal((await fetch(`${site.base}/logo.webp`)).headers.get('content-type'), 'image/webp');

    // 找不到的檔案、API 與上傳檔案的路徑都不會變成網頁；也不能讀到網站資料夾以外的檔案
    for (const path of ['/assets/missing.js', '/missing.png', '/files/none', '/files/00000000-0000-0000-0000-000000000000.png', '/%E0%A4%A', '/..%2fresroom-outside.txt', '/assets/..%2f..%2fresroom-outside.txt']) {
      const res = await fetch(site.base + path);
      assert.equal(res.status, 404, path);
      assert.ok(!(await res.text()).includes('secret'), path);
    }

    const api = await post(site.base, '{ __typename }', {}, {});
    assert.equal(api.status, 200);
  } finally {
    await site.stop();
    rmSync(publicDir, { recursive: true, force: true });
    rmSync(join(publicDir, '..', 'resroom-outside.txt'), { force: true });
  }
});

test('unknown and traversal file paths return 404', async () => {
  writeFileSync(join(app.dataDir, 'secret.txt'), 'secret');
  for (const path of ['/files/00000000-0000-0000-0000-000000000000.png', '/files/..%2fsecret.txt', '/files/../secret.txt']) {
    assert.equal((await fetch(app.base + path)).status, 404, path);
  }
});

test('values are limited by PostgreSQL constraints', async () => {
  const tooLong = await gql(SAVE_ANNOUNCEMENT, { title: 'x'.repeat(201), content: 'c' });
  assert.match(tooLong.errors[0].message, /200/);
  assert.equal(tooLong.errors[0].extensions.code, 'BAD_USER_INPUT');
  assert.match((await gql(SAVE_ANNOUNCEMENT, { title: '   ', content: 'c' })).errors[0].message, /title/);
  assert.match((await gql(SAVE_ANNOUNCEMENT, { title: 't', content: 'x'.repeat(2 * 1024 * 1024 + 1) })).errors[0].message, /2 MB/);

  const direct = (sql) => app.db.prepare(sql).run();
  await assert.rejects(direct("INSERT INTO pages (slug, title, format, source) VALUES ('Bad Slug', 't', 'HTML', '')"));
  await assert.rejects(direct("INSERT INTO users (username, password_hash) VALUES ('a', 'h')"));
  await assert.rejects(direct("INSERT INTO albums (name) VALUES ('   ')"));
  await assert.rejects(direct("INSERT INTO documents (stored_name, title, filename, size) VALUES ('a.exe', 't', 'a.exe', 1)"));
});

test('paging is clamped by SQL', async () => {
  const values = Array.from({ length: 102 }, (_, i) => `('paged${i}', 's')`).join(',');
  await app.db.prepare(`INSERT INTO announcements (title, content) VALUES ${values}`).run();
  assert.equal((await gql('{ announcements(limit: -5) { id } }')).data.announcements.length, 1);
  assert.equal((await gql('{ announcements(limit: 2, offset: -9) { id } }')).data.announcements.length, 2);
  assert.equal((await gql('{ announcements(limit: 100000) { id } }')).data.announcements.length, 100);
  await app.db.prepare("DELETE FROM announcements WHERE title LIKE 'paged%'").run();
});

test('invalid ids are user errors, not server errors', async () => {
  for (const id of ['abc', '1.5', '99999999999999999999']) {
    const result = await gql('query ($id: ID!) { announcement(id: $id) { id } }', { id });
    assert.equal(result.errors[0].extensions.code, 'BAD_USER_INPUT', id);
  }
});

test('statements are named server-side prepared statements', async () => {
  const sql = 'SELECT $1::int AS n';
  assert.deepEqual(await app.db.prepare(sql).get(1), { n: 1 });
  assert.deepEqual(await app.db.prepare(sql).get(2), { n: 2 });

  // 依序執行時 pool 會重用同一條閒置連線，所以看得到這條連線上已準備的語句
  const prepared = await app.db.prepare('SELECT name FROM pg_prepared_statements WHERE statement = $1').all(sql);
  assert.equal(prepared.length, 1);
  assert.match(prepared[0].name, /^q_[0-9a-f]{32}$/);

  const hostile = "x'; DROP TABLE users; --";
  assert.equal(await app.db.prepare('SELECT * FROM users WHERE username = $1').get(hostile), undefined);
  assert.ok(await app.db.prepare('SELECT 1 FROM users LIMIT 1').get());
});

test('announcements are ordered and hidden by published_at, and can be searched', async () => {
  const SAVE = `mutation ($id: ID, $title: String!, $publishedAt: String) {
    saveAnnouncement(id: $id, title: $title, content: "c", publishedAt: $publishedAt) { id createdAt modifiedAt publishedAt }
  }`;
  const save = async (vars) => (await gql(SAVE, vars)).data.saveAnnouncement;
  const old = await save({ title: '期中考試申請', publishedAt: '2026-03-15T16:30:00Z' }); // 台灣時間 3/16
  const future = await save({ title: '未來公告', publishedAt: '2099-01-01T00:00:00Z' });
  assert.equal(old.publishedAt, '2026-03-15T16:30:00.000Z');
  assert.equal(old.modifiedAt, old.createdAt);
  assert.match((await gql(SAVE, { title: 'x', publishedAt: 'not a date' })).errors[0].message, /時間/);

  const search = async (text, headers = {}) => (await gql(
    'query ($s: String) { announcements(search: $s, limit: 100) { title } }',
    { s: text },
    headers,
  )).data.announcements.map((row) => row.title);

  assert.deepEqual(await search('期中'), ['期中考試申請']);
  assert.deepEqual(await search('期中', auth), ['期中考試申請']);
  for (const date of ['2026-03-16', '2026/3/16', '115/3/16', '115年3月16日', '115-03', '3/16', '3月', '2026']) {
    assert.ok((await search(date)).includes('期中考試申請'), date);
  }
  assert.ok(!(await search('3/15')).includes('期中考試申請'), '要用台灣時區比對');
  assert.deepEqual(await search('%'), []);
  assert.deepEqual(await search("'; DROP TABLE announcements; --"), []);

  // 未到發布時間：公開查不到，登入可以
  assert.deepEqual(await search('未來'), []);
  assert.deepEqual(await search('未來', auth), ['未來公告']);
  const byId = 'query ($id: ID!) { announcement(id: $id) { id } }';
  assert.equal((await gql(byId, { id: future.id }, {})).data.announcement, null);
  assert.equal((await gql(byId, { id: future.id }, auth)).data.announcement.id, future.id);

  // 編輯時可改發布時間；不傳就不變
  const moved = await save({ id: old.id, title: '期中考試申請', publishedAt: '2026-05-01T00:00:00Z' });
  assert.equal(moved.publishedAt, '2026-05-01T00:00:00.000Z');
  assert.ok(moved.modifiedAt > moved.createdAt);
  assert.equal((await save({ id: old.id, title: '期中考試申請' })).publishedAt, moved.publishedAt);

  await gql(`mutation { deleteAnnouncement(id: ${old.id}) }`);
  await gql(`mutation { deleteAnnouncement(id: ${future.id}) }`);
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

test('content images are uploaded for Markdown and removed when no longer referenced', async () => {
  const UPLOAD = 'mutation ($file: File!) { uploadContentImage(file: $file) { url name } }';
  const image = (await uploadJson(UPLOAD, {}, PNG, '活動 照片.png')).data.uploadContentImage;
  assert.equal(image.name, '活動 照片');
  assert.match(image.url, /^\/files\/display\/[0-9a-f-]{36}\.webp$/);
  assert.equal((await fetch(app.base + image.url)).status, 200);
  assert.equal((await upload(UPLOAD, {}, PNG, 'a.png', {})).status, 401);

  // 內文圖片存在 photos 但不屬於相簿：相簿的修改與刪除都碰不到
  const { id } = await app.db.prepare('SELECT id FROM photos WHERE album_id IS NULL ORDER BY id DESC LIMIT 1').get();
  const album = await newAlbum('內文圖片');
  const UPDATE = 'mutation ($id: ID!, $albumId: ID!) { updatePhoto(id: $id, alt: "x", albumId: $albumId) { id } }';
  assert.match((await gql(UPDATE, { id: String(id), albumId: album.id })).errors[0].message, /找不到/);
  assert.equal((await gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id: String(id) })).data.deletePhoto, false);
  assert.deepEqual((await gql('query ($id: ID!) { photos(albumId: $id) { id } }', { id: album.id })).data.photos, []);
  assert.equal((await fetch(app.base + image.url)).status, 200);
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });

  const saved = (await gql(SAVE_ANNOUNCEMENT, { title: 't', content: `![圖](${image.url})` })).data.saveAnnouncement;
  assert.ok(saved.html.includes(`<img src="${image.url}"`));

  const age = () => app.db.prepare("UPDATE photos SET created_at = now() - interval '2 days' WHERE album_id IS NULL").run();
  const sweep = () => uploadJson(UPLOAD, {}, PNG, 'trigger.png');

  // 仍被公告引用：不會被清除
  await age();
  await sweep();
  assert.equal((await fetch(app.base + image.url)).status, 200);

  // 改由頁面引用時也不會被清除
  await gql(SAVE_PAGE, { slug: 'uses-image', title: 'p', format: 'MARKDOWN', content: `![圖](${image.url})` });
  await gql(`mutation { deleteAnnouncement(id: ${saved.id}) }`);
  await sweep();
  assert.equal((await fetch(app.base + image.url)).status, 200);

  // 沒有內容引用，而且超過緩衝期：下次上傳時清除
  await gql('mutation { deletePage(slug: "uses-image") }');
  await age();
  await sweep();
  assert.equal((await fetch(app.base + image.url)).status, 404);

  // 剛上傳、還沒存進內容的圖片有緩衝期
  const fresh = (await uploadJson(UPLOAD, {}, PNG, 'b.png')).data.uploadContentImage;
  await sweep();
  assert.equal((await fetch(app.base + fresh.url)).status, 200);
  await app.db.prepare('DELETE FROM photos WHERE album_id IS NULL').run();
  await resetNavigation();
});

test('documents can be edited', async () => {
  const doc = (await uploadJson(UPLOAD_DOCUMENT, { title: '舊標題' }, 'x', 'a.pdf')).data.uploadDocument;
  const UPDATE = 'mutation ($id: ID!, $title: String!, $category: String) { updateDocument(id: $id, title: $title, category: $category) { title category } }';
  assert.deepEqual((await gql(UPDATE, { id: doc.id, title: ' 新標題 ', category: '112' })).data.updateDocument, { title: '新標題', category: '112' });
  assert.match((await gql(UPDATE, { id: '99999', title: 'x' })).errors[0].message, /找不到/);
  await gql(`mutation { deleteDocument(id: ${doc.id}) }`);
});

test('documents can be recategorized and deleted in bulk', async () => {
  const upload = async (name) => (await uploadJson(UPLOAD_DOCUMENT, { title: name }, name, `${name}.pdf`)).data.uploadDocument;
  const docs = [await upload('a'), await upload('b'), await upload('c')];
  const ids = docs.map((doc) => doc.id);
  const before = uploadsCount();

  const SET = 'mutation ($ids: [ID!]!, $category: String) { setDocumentsCategory(ids: $ids, category: $category) }';
  assert.equal((await gql(SET, { ids: [ids[0], ids[1], '99999'], category: ' 115學年度第一學期 ' })).data.setDocumentsCategory, 2);
  const categories = async () => Object.fromEntries((await gql('{ documents(limit: 100) { id category } }')).data.documents
    .filter((doc) => ids.includes(doc.id)).map((doc) => [doc.id, doc.category]));
  assert.deepEqual(await categories(), { [ids[0]]: '115學年度第一學期', [ids[1]]: '115學年度第一學期', [ids[2]]: null });
  assert.equal((await gql(SET, { ids: [ids[0]], category: null })).data.setDocumentsCategory, 1);
  assert.equal((await categories())[ids[0]], null);
  assert.match((await gql(SET, { ids, category: 'x'.repeat(101) })).errors[0].message, /category/);
  assert.match((await gql(SET, { ids: ['abc'] })).errors[0].message, /資料格式/);

  const DELETE = 'mutation ($ids: [ID!]!) { deleteDocuments(ids: $ids) }';
  assert.equal((await gql(DELETE, { ids: [] })).data.deleteDocuments, 0);
  assert.equal((await gql(DELETE, { ids: [ids[0], ids[1], '99999'] })).data.deleteDocuments, 2);
  assert.equal(uploadsCount(), before - 2);
  assert.deepEqual(Object.keys(await categories()), [ids[2]]);
  await gql(DELETE, { ids: [ids[2]] });
});

test('hidden albums are only visible to album managers and left out of the public site', async () => {
  const { until } = await import('./helpers.js');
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
  const { until } = await import('./helpers.js');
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
