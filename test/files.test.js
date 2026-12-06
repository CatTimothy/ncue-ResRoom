import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { openDb } from '../src/db/index.js';
import {
  PNG, createDatabase, dropDatabase, start, app, post, gql, upload, uploadJson, newAlbum, uploadsCount, SAVE_PAGE, SAVE_ANNOUNCEMENT, UPLOAD_PHOTO, resetNavigation,
} from './helpers.js';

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
