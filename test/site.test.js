import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { openDb } from '../src/db/index.js';
import { createStorage } from '../src/lib/storage.js';
import { DEFAULT_NAVIGATION } from '../web/src/shared/navigation.js';
import {
  USER, PNG, createDatabase, dropDatabase, start, app, post, gql, uploadJson, login, SAVE_PAGE,
  SAVE_ANNOUNCEMENT, loginWith, CONFIG_QUERY, SAVE_CONFIG, NO_COLORS, CONFIG, NAVIGATION, SAVE_NAVIGATION,
  slugsOf, saveNavigation, resetNavigation, EXTENSIONS_QUERY, SET_EXTENSION, siteClient,
} from './helpers.js';

test('site config starts with the demo content and only logged-in users can edit it', async () => {
  assert.deepEqual((await gql(CONFIG_QUERY, {}, {})).data.siteConfig, {
    siteTitle: '示範學校資源教室',
    logoText: '資源教室',
    faviconUrl: null,
    logoUrl: null,
    campusUrl: null,
    campusAlt: '示範學校的校園插圖：草坪後方的校舍與藍天白雲',
    heroPrefix: '示範學校',
    heroTitle: '資源教室',
    heroText: '週一至週五 8:30～17:00 開放',
    footerTitle: '聯絡資源教室',
    phone: '(02)1234-5678',
    extension: '轉 1234',
    hours: '週一至週五 8:30～17:00',
    teachers: [{ name: '王老師', email: 'teacher@example.edu', extension: '1234' }],
    defaultTheme: 'SYSTEM',
    lightTheme: NO_COLORS,
    darkTheme: NO_COLORS,
    signalSearch: 'YES',
    signalAiInput: 'YES',
    signalAiTrain: 'YES',
    serveLlmsTxt: true,
    blockAiCrawlers: false,
    stripExif: false,
  });

  assert.equal((await gql(SAVE_CONFIG, { input: CONFIG }, {})).errors[0].extensions.code, 'UNAUTHENTICATED');

  const { url } = (await uploadJson('mutation ($file: File!) { uploadContentImage(file: $file) { url } }', {}, PNG, 'logo.png')).data.uploadContentImage;
  const saved = {
    ...CONFIG,
    siteTitle: ' 新網站 ',
    logoUrl: url,
    footerTitle: ' 聯絡我們 ',
    teachers: [{ name: ' 王小明 ', email: ' a@example.com ', extension: ' 1234 ' }, { name: '資源教室', email: 'b@example.com', extension: '' }],
    defaultTheme: 'DARK',
    darkTheme: { ...NO_COLORS, accent: '#112233' },
    signalAiTrain: 'NO',
    serveLlmsTxt: false,
    blockAiCrawlers: true,
    stripExif: true,
  };
  const expected = {
    ...saved,
    siteTitle: '新網站',
    footerTitle: '聯絡我們',
    teachers: [{ name: '王小明', email: 'a@example.com', extension: '1234' }, { name: '資源教室', email: 'b@example.com', extension: '' }],
  };
  assert.deepEqual((await gql(SAVE_CONFIG, { input: saved })).data.saveSiteConfig, expected);
  assert.deepEqual((await gql(CONFIG_QUERY, {}, {})).data.siteConfig, expected);
  assert.deepEqual((await app.db.prepare('SELECT dark_theme FROM site_config').get()).darkTheme, { accent: '#112233' }, 'unset colors are not stored');

  // 網站設定用到的圖片不會被當成沒人用的內文圖片清掉
  await app.db.prepare("UPDATE photos SET created_at = now() - interval '2 days' WHERE album_id IS NULL").run();
  await uploadJson('mutation ($file: File!) { uploadContentImage(file: $file) { url } }', {}, PNG, 'other.png');
  assert.equal((await fetch(`${app.base}${url}`)).status, 200);

  await gql(SAVE_CONFIG, { input: { ...CONFIG, teachers: expected.teachers } });
});

test('navigation starts with the site features the web app shows before it loads', async () => {
  // 新增頁面會加進選單，所以用全新的網站檢查
  const site = await start();
  try {
    const { navigation } = await (await post(site.base, NAVIGATION, {})).json().then((body) => body.data);
    assert.deepEqual(navigation, DEFAULT_NAVIGATION);
  } finally {
    await site.stop();
  }
});

test('navigation links pages and site features, and only MANAGE_SITE_CONFIG can change it', async () => {
  await gql(SAVE_PAGE, { slug: 'nav-a', title: '頁面 A', format: 'MARKDOWN', content: 'a' });
  await gql(SAVE_PAGE, { slug: 'nav-b', title: '頁面 B', format: 'MARKDOWN', content: 'b' });
  const layout = { utility: [{ page: 'nav-b' }, { service: 'HOME' }], main: [{ service: 'DOCUMENTS' }, { page: 'nav-a' }] };

  assert.equal((await saveNavigation(layout, {})).errors[0].extensions.code, 'UNAUTHENTICATED');
  const editor = await loginWith('nav-editor', ['MANAGE_PAGES']);
  assert.equal((await saveNavigation(layout, editor)).errors[0].extensions.code, 'FORBIDDEN');

  const saved = (await saveNavigation(layout)).data.saveNavigation;
  assert.deepEqual(slugsOf(saved.utility), ['nav-b', 'HOME']);
  assert.deepEqual(slugsOf(saved.main), ['DOCUMENTS', 'nav-a']);
  assert.equal((await gql(NAVIGATION, {}, {})).data.navigation.utility[0].page.title, '頁面 B');

  // 刪除頁面時連結一起移除
  await gql('mutation { deletePage(slug: "nav-b") }');
  assert.deepEqual(slugsOf((await gql(NAVIGATION)).data.navigation.utility), ['HOME']);

  const rejects = async (change, message) => {
    assert.match((await saveNavigation({ ...layout, utility: [], ...change })).errors[0].message, message);
    assert.deepEqual(slugsOf((await gql(NAVIGATION)).data.navigation.main), ['DOCUMENTS', 'nav-a'], 'a rejected save changes nothing');
  };
  await rejects({ utility: [{ page: 'nav-a', service: 'HOME' }] }, /其中一個/);
  await rejects({ utility: [{}] }, /其中一個/);
  await rejects({ utility: [{ page: 'nav-a' }] }, /只能出現一次/);
  await rejects({ utility: [{ page: 'missing' }] }, /不存在的頁面/);

  await gql('mutation { deletePage(slug: "nav-a") }');
  await resetNavigation();
});

test('old navigation paths in site config are moved to the navigation table', async () => {
  const database = await createDatabase();
  try {
    await (await openDb(database.url)).close();
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    await client.query(`
      DROP TABLE navigation_links;
      INSERT INTO pages (slug, title, format, source) VALUES ('about', '簡介', 'MARKDOWN', ''), ('extra', '其他', 'MARKDOWN', '');
      ALTER TABLE site_config ADD COLUMN navigation JSONB;
      UPDATE site_config SET navigation = '{"utility": ["/", "/about", "/gone"], "main": ["/pages/extra", "/photos"]}';
    `);
    await client.end();

    const db = await openDb(database.url);
    try {
      const rows = await db.prepare('SELECT menu, page_slug, service FROM navigation_links ORDER BY menu, position').all();
      assert.deepEqual(rows.map((row) => [row.menu, row.pageSlug ?? row.service]), [
        ['UTILITY', 'HOME'], ['UTILITY', 'about'], ['MAIN', 'extra'], ['MAIN', 'PHOTOS'],
      ]);
      const column = await db.prepare(`
        SELECT 1 FROM information_schema.columns WHERE table_name = 'site_config' AND column_name = 'navigation'
      `).get();
      assert.equal(column, undefined);
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});

test('extensions can be disabled and enabled: their API, menu links and pages are hidden but the content is kept', async () => {
  const site = await start();
  try {
    const { headers } = await login(USER.username, USER.password, site.base);
    const call = async (query, variables, as = headers) => (await post(site.base, query, variables, as)).json();

    const { extensions } = (await call(EXTENSIONS_QUERY, {}, {})).data;
    assert.deepEqual(extensions.map(({ key, path, system, enabled }) => [key, path, system, enabled]), [
      ['ANNOUNCEMENTS', '/announcements', true, true], ['PHOTOS', '/photos', true, true], ['DOCUMENTS', '/documents', true, true],
    ]);

    assert.equal((await call(SET_EXTENSION, { key: 'DOCUMENTS', enabled: false }, {})).errors[0].extensions.code, 'UNAUTHENTICATED');
    assert.match((await call(SET_EXTENSION, { key: 'NOPE', enabled: false })).errors[0].message, /找不到/);

    await call(SAVE_NAVIGATION, { input: { utility: [{ service: 'HOME' }, { service: 'DOCUMENTS' }], main: [{ service: 'ANNOUNCEMENTS' }] } });
    const announcement = (await call(SAVE_ANNOUNCEMENT, { title: '停用前的公告', content: '內容' })).data.saveAnnouncement;

    assert.deepEqual((await call(SET_EXTENSION, { key: 'DOCUMENTS', enabled: false })).data.setExtensionEnabled, { key: 'DOCUMENTS', enabled: false });
    assert.equal((await call(SET_EXTENSION, { key: 'ANNOUNCEMENTS', enabled: false })).data.setExtensionEnabled.enabled, false);

    // API 回傳錯誤，選單不列出，沒有 JavaScript 時的頁面也沒有
    const disabled = await call('{ documents { id } }', {}, {});
    assert.equal(disabled.errors[0].extensions.code, 'EXTENSION_DISABLED');
    assert.match(disabled.errors[0].message, /文件下載/);
    assert.equal((await call(SAVE_ANNOUNCEMENT, { title: 'x', content: 'x' })).errors[0].extensions.code, 'EXTENSION_DISABLED');
    let { navigation } = (await call(NAVIGATION, {}, {})).data;
    assert.deepEqual([slugsOf(navigation.utility), slugsOf(navigation.main)], [['HOME'], []]);
    await site.noscript.refresh();
    assert.equal((await site.noscript.get('/documents')).page, null);
    assert.equal((await site.noscript.get(`/announcements/${announcement.id}`)).page, null);
    assert.ok((await site.noscript.get('/photos')).page);
    assert.doesNotMatch((await site.noscript.get('/')).page.body, /home-news/);

    // 停用時儲存選單，原本的連結保留；重新啟用後回到原本的位置
    await call(SAVE_NAVIGATION, { input: { utility: [{ service: 'HOME' }], main: [{ service: 'PHOTOS' }] } });
    await call(SET_EXTENSION, { key: 'DOCUMENTS', enabled: true });
    ({ navigation } = (await call(NAVIGATION, {}, {})).data);
    assert.deepEqual([slugsOf(navigation.utility), slugsOf(navigation.main)], [['HOME', 'DOCUMENTS'], ['PHOTOS']]);

    // 已經不在選單上的功能，啟用時加到主選單的最後；內容還在
    await call(SAVE_NAVIGATION, { input: { utility: [{ service: 'HOME' }], main: [{ service: 'PHOTOS' }] } });
    await site.db.prepare("DELETE FROM navigation_links WHERE service = 'ANNOUNCEMENTS'").run();
    await call(SET_EXTENSION, { key: 'ANNOUNCEMENTS', enabled: true });
    ({ navigation } = (await call(NAVIGATION, {}, {})).data);
    assert.deepEqual(slugsOf(navigation.main), ['PHOTOS', 'ANNOUNCEMENTS']);
    assert.equal((await call('query ($id: ID!) { announcement(id: $id) { title } }', { id: announcement.id }, {})).data.announcement.title, '停用前的公告');

    // 網站資料的輸出包含啟用狀態
    await call(SET_EXTENSION, { key: 'PHOTOS', enabled: false });
    const { exportSiteFiles } = await import('../src/site-files/export.js');
    const files = await exportSiteFiles({ db: site.db, storage: createStorage({ db: site.db, dataDir: site.dataDir }) });
    const states = JSON.parse(files.find((file) => file.name === 'extensions.json').data);
    assert.deepEqual(states, {
      DOCUMENTS: { enabled: true, settings: {} }, ANNOUNCEMENTS: { enabled: true, settings: {} }, PHOTOS: { enabled: false, settings: {} },
    });
  } finally {
    await site.stop();
  }
});

test('announcements have an RSS feed that the extension settings control', async () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'resroom-public-'));
  writeFileSync(join(publicDir, 'index.html'), '<html><head></head><body><div id="app"></div></body></html>');
  const ORIGIN = 'https://resroom.example.edu.tw';
  const site = await start({ publicDir, siteUrl: ORIGIN });
  try {
    const client = siteClient(site, (await login(USER.username, USER.password, site.base)).headers);
    const add = async (title, content, publishedAt) => (await client.gql(SAVE_ANNOUNCEMENT, { title, content, publishedAt })).data.saveAnnouncement;
    await add('較舊的公告', '舊的內容', '2026-01-01T00:00:00Z');
    const item = await add('聚餐 <報名> & 說明', '見[服務](/about)與**重點**', '2026-01-02T03:04:05Z');
    await add('還沒發布', '秘密', '2999-01-01T00:00:00Z');
    const feed = async () => {
      await site.noscript.refresh();
      return fetch(`${site.base}/announcements/rss.xml`);
    };
    const SET = 'mutation ($settings: String!) { setExtensionSettings(key: "ANNOUNCEMENTS", settings: $settings) { settings } }';
    const set = (settings) => client.gql(SET, { settings: JSON.stringify(settings) });

    const response = await feed();
    assert.equal(response.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
    const text = await response.text();
    assert.deepEqual([...text.matchAll(/<item>\s*<title>(.*?)<\/title>/g)].map((m) => m[1]), ['聚餐 &#60;報名&#62; &#38; 說明', '較舊的公告']);
    assert.ok(text.includes(`<link>${ORIGIN}/announcements/${item.id}</link>`));
    assert.ok(text.includes('<pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate>'));
    assert.ok(text.includes(`&#60;a href=&#34;${ORIGIN}/about&#34;&#62;`));
    assert.ok((await (await fetch(site.base)).text()).includes(`type="application/rss+xml" title="最新消息｜示範學校資源教室" href="${ORIGIN}/announcements/rss.xml"`));

    await set({ rssLimit: 1, rssContent: 'summary' });
    const short = await (await feed()).text();
    assert.equal(short.match(/<item>/g).length, 1);
    assert.ok(!short.includes('<content:encoded>'));
    assert.match((await set({ rssLimit: 0 })).errors[0].message, /RSS 的公告數量/);

    await set({ rss: false });
    assert.equal((await feed()).status, 404);
    assert.ok(!(await (await fetch(`${site.base}/announcements`)).text()).includes('rss'));
    await set({ rss: true });
    assert.equal((await feed()).status, 200);
    await client.gql(SET_EXTENSION, { key: 'ANNOUNCEMENTS', enabled: false });
    assert.equal((await feed()).status, 404);
    assert.equal((await fetch(`${site.base}/photos/rss.xml`)).status, 404);
  } finally {
    await site.stop();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('the old nav_service enum column becomes text', async () => {
  const database = await createDatabase();
  try {
    await (await openDb(database.url)).close();
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    await client.query(`
      CREATE TYPE nav_service AS ENUM ('HOME', 'ANNOUNCEMENTS', 'PHOTOS', 'DOCUMENTS');
      ALTER TABLE navigation_links ALTER COLUMN service TYPE nav_service USING service::nav_service;
    `);
    await client.end();

    const db = await openDb(database.url);
    try {
      const column = await db.prepare(`
        SELECT data_type FROM information_schema.columns WHERE table_name = 'navigation_links' AND column_name = 'service'
      `).get();
      assert.equal(column.dataType, 'text');
      const rows = await db.prepare('SELECT service FROM navigation_links ORDER BY menu, position').all();
      assert.deepEqual(rows.map((row) => row.service), ['HOME', 'ANNOUNCEMENTS', 'PHOTOS']);
      assert.equal(await db.prepare("SELECT 1 FROM pg_type WHERE typname = 'nav_service'").get(), undefined);
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});

test('old key-value site config is moved to the new table', async () => {
  const database = await createDatabase();
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`
    CREATE TABLE site_config (key TEXT PRIMARY KEY, value JSONB NOT NULL);
    INSERT INTO site_config (key, value) VALUES
      ('footer_title', '"舊標題"'), ('phone', '"(04)1111111"'), ('teachers', '[]'), ('copyright', '"舊版權"');
  `);
  await client.end();
  try {
    await (await openDb(database.url)).close();
    const db = await openDb(database.url);
    try {
      const rows = await db.prepare('SELECT * FROM site_config').all();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].footerTitle, '舊標題');
      assert.equal(rows[0].phone, '(04)1111111');
      assert.deepEqual(rows[0].teachers, []);
      assert.equal(rows[0].hours, '週一至週五 8:30～17:00', 'settings that were not saved keep the default');
      assert.equal(await db.prepare("SELECT to_regclass('site_config_legacy') AS t").get().then((r) => r.t), null);
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});

test('site config rejects bad input', async () => {
  const rejects = async (change, message) => assert.match(
    (await gql(SAVE_CONFIG, { input: { ...CONFIG, ...change } })).errors[0].message,
    message,
  );
  await rejects({ siteTitle: '  ' }, /網站標題/);
  await rejects({ heroTitle: 'x'.repeat(51) }, /首頁標題/);
  await rejects({ campusAlt: ' ' }, /說明/);
  await rejects({ logoUrl: 'https://evil.example/logo.png' }, /圖片網址/);
  await rejects({ faviconUrl: '/files/display/../x.webp' }, /圖片網址/);
  await rejects({ lightTheme: { ...NO_COLORS, text: 'red' } }, /#rrggbb/);
  await rejects({ darkTheme: { ...NO_COLORS, accent: '#12345' } }, /#rrggbb/);
  await rejects({ footerTitle: '  ' }, /標題/);
  await rejects({ phone: 'javascript:alert(1)' }, /電話/);
  await rejects({ phone: '()' }, /電話/);
  await rejects({ phone: '1'.repeat(51) }, /電話/);
  await rejects({ footerTitle: 'x'.repeat(101) }, /標題/);
  await rejects({ extension: 'x'.repeat(101) }, /分機/);
  await rejects({ hours: 'x'.repeat(201) }, /開放時間/);
  const teacher = { name: '王小明', email: 'a@example.com', extension: '' };
  await rejects({ teachers: [{ ...teacher, email: 'not-an-email' }] }, /電子郵件/);
  await rejects({ teachers: [{ ...teacher, name: '  ' }] }, /姓名/);
  await rejects({ teachers: [{ ...teacher, extension: '1'.repeat(51) }] }, /分機/);
  await rejects({ teachers: Array(11).fill(teacher) }, /最多/);
});
