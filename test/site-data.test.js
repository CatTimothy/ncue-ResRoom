import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { before, test } from 'node:test';
import { openDb } from '../src/db/index.js';
import { seedContent } from '../src/db/seed.js';
import { createStorage } from '../src/lib/storage.js';
import { saveUser } from '../src/lib/password.js';
import {
  USER, PASSWORD, PNG, createDatabase, dropDatabase, start, app, auth, post, gql, login, uploadsCount,
  SAVE_PAGE, SAVE_ANNOUNCEMENT, UPLOAD_PHOTO, SAVE_ALBUM, UPLOAD_DOCUMENT, loginWith, CONFIG_FIELDS,
  SAVE_CONFIG, NAVIGATION, slugsOf, saveNavigation, siteClient, zipBuffer, unzip,
} from './helpers.js';

test('seed content creates pages and documents once and never overwrites', async () => {
  const storage = createStorage({ db: app.db, dataDir: app.dataDir });
  const seedDir = fileURLToPath(new URL('../seed', import.meta.url));
  await seedContent({ db: app.db, storage, seedDir });

  const pages = (await gql('{ pages { slug title html } }')).data.pages;
  const slugs = pages.map((page) => page.slug);
  for (const slug of ['about', 'services', 'members', 'regulations', 'map']) assert.ok(slugs.includes(slug), slug);
  const map = pages.find((page) => page.slug === 'map');
  assert.match(map.html, /<img src="\/files\/display\/[0-9a-f-]{36}\.webp"/);
  const image = /src="([^"]+)"/.exec(map.html)[1];
  assert.equal((await fetch(app.base + image)).status, 200);
  assert.ok(pages.find((page) => page.slug === 'regulations').html.includes('https://law.moj.gov.tw/'));

  const documents = (await gql('{ documents(limit: 100) { title category url } }')).data.documents;
  assert.equal(documents.length, 2);
  assert.equal(documents[0].title, [...documents.map((d) => d.title)].sort()[0]);
  assert.equal(documents[0].category, '申請表格');

  // 示範的公告與相簿：公告裡的 {{document:...}} 換成文件的網址
  const SEEDED = '{ announcements(limit: 100) { id title content deadline } albums(limit: 100) { id name eventDate photoCount } }';
  const seeded = async () => {
    const { data } = await gql(SEEDED);
    return {
      announcements: data.announcements.filter((item) => item.title.includes('示範公告')),
      albums: data.albums.filter((item) => item.name.includes('示範相簿')),
    };
  };
  const first = await seeded();
  assert.equal(first.announcements.length, 2);
  assert.ok(first.announcements.some((item) => item.content.includes(`](${documents.find((d) => d.title.startsWith('服務申請表')).url})`)));
  assert.ok(first.announcements.some((item) => item.deadline?.startsWith('2026-10-10')));
  assert.deepEqual(first.albums.map(({ id, ...album }) => album), [{ name: '115(1)校外參訪活動（示範相簿）', eventDate: '2026-10-15', photoCount: 3 }]);

  const { navigation } = (await gql(NAVIGATION)).data;
  assert.deepEqual(slugsOf(navigation.utility), ['HOME', 'map', 'DOCUMENTS']);
  assert.deepEqual(slugsOf(navigation.main), ['about', 'services', 'ANNOUNCEMENTS', 'members', 'regulations', 'PHOTOS']);
  await saveNavigation({ utility: [{ page: 'about' }], main: [] });

  await gql(SAVE_PAGE, { slug: 'about', title: '改過', format: 'MARKDOWN', content: '改過' });
  const count = uploadsCount();
  await seedContent({ db: app.db, storage, seedDir });
  assert.equal(uploadsCount(), count);
  assert.equal((await gql('{ page(slug: "about") { title } }')).data.page.title, '改過');
  assert.equal((await gql('{ documents(limit: 100) { id } }')).data.documents.length, 2);
  assert.deepEqual(await seeded(), first, 'announcements and albums are not added twice');
  assert.deepEqual(slugsOf((await gql(NAVIGATION)).data.navigation.utility), ['about'], 'a navigation with pages is kept');

  for (const { id } of first.announcements) await gql(`mutation { deleteAnnouncement(id: ${id}) }`);
  for (const { id } of first.albums) await gql(`mutation { deleteAlbum(id: ${id}) }`);

  for (const { slug } of pages) await gql('mutation ($s: String!) { deletePage(slug: $s) }', { s: slug });
  for (const { id } of (await gql('{ documents(limit: 100) { id } }')).data.documents) await gql(`mutation { deleteDocument(id: ${id}) }`);
  await app.db.prepare('DELETE FROM photos WHERE album_id IS NULL').run();
  await app.db.prepare('UPDATE site_config SET favicon_url = NULL, logo_url = NULL, campus_url = NULL').run();
});

test('seed content applies the school settings only where the demo defaults are still in place', async () => {
  const site = await start();
  try {
    const seedDir = fileURLToPath(new URL('../seed', import.meta.url));
    const storage = createStorage({ db: site.db, dataDir: site.dataDir });
    const headers = (await login(USER.username, USER.password, site.base)).headers;
    const client = siteClient(site, headers);
    const readConfig = async () => (await client.gql(`{ siteConfig { ${CONFIG_FIELDS} } }`)).data.siteConfig;

    // 已經改過的設定不會被覆蓋
    await client.gql(SAVE_CONFIG, { input: { ...(await readConfig()), heroText: '自己改的' } });
    await seedContent({ db: site.db, storage, seedDir });

    const { images, ...school } = JSON.parse(readFileSync(join(seedDir, 'site-config.json'), 'utf8'));
    const config = await readConfig();
    assert.deepEqual({ ...config, heroText: school.heroText }, { ...config, ...school });
    assert.equal(config.heroText, '自己改的');
    for (const [field, name] of Object.entries(images)) {
      assert.match(config[field], /^\/files\/display\/[0-9a-f-]{36}\.webp$/, field);
      assert.equal((await fetch(site.base + config[field])).status, 200);
      const original = await site.db.prepare('SELECT filename FROM photos WHERE stored_name LIKE $1').get(`${config[field].split('/').pop().replace('.webp', '')}.%`);
      assert.equal(original.filename, name);
    }

    await seedContent({ db: site.db, storage, seedDir });
    assert.deepEqual(await readConfig(), config);
  } finally {
    await site.stop();
  }
});

test('oversized bodies are rejected', async () => {
  const res = await post(app.base, 'x'.repeat(5 * 1024 * 1024), {}, auth);
  assert.equal(res.status, 413);
});

test('methods GraphQL does not use are rejected before reaching yoga', async () => {
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const res = await fetch(`${app.base}/graphql`, { method, body: 'x', headers: { 'Content-Type': 'application/json' } });
    assert.equal(res.status, 405, method);
  }
});

test('cross-origin POSTs are blocked unless allowed', async () => {
  assert.equal((await post(app.base, '{ me { username } }', {}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(app.base, '{ me { username } }', {}, { Origin: app.base })).status, 200);

  const cors = await start({ allowedOrigins: ['https://site.example'] });
  try {
    const allowed = await post(cors.base, '{ me { username } }', {}, { Origin: 'https://site.example' });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://site.example');
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
    assert.equal((await post(cors.base, '{ me { username } }', {}, { Origin: 'https://evil.example' })).status, 403);
  } finally {
    await cors.stop();
  }
});

test('production disables GraphiQL and uses Secure cookies', async () => {
  const prod = await start({ production: true });
  try {
    const page = await fetch(`${prod.base}/graphql`, { headers: { Accept: 'text/html' } });
    assert.ok(!(await page.text()).includes('GraphiQL'));
    assert.match((await login(USER.username, USER.password, prod.base)).setCookie, /; Secure/);
  } finally {
    await prod.stop();
  }
});

test('create-user creates a user and can reset a forgotten password', async () => {
  const database = await createDatabase();
  const run = (password) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/scripts/create-user.js', 'cli.user'], {
      env: { ...process.env, DATABASE_URL: database.url },
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout }));
    child.stdin.end(`${password}\n`);
  });
  const db = await openDb(database.url);
  try {
    assert.equal((await run('short')).status, 1);
    assert.equal((await run('first-password-123')).status, 0);
    assert.ok(!(await run('second-password-123')).stdout.includes('second-password-123'));
    assert.deepEqual(await db.prepare('SELECT username FROM users').all(), [{ username: 'cli.user' }]);
  } finally {
    await db.close();
    await dropDatabase(database.name);
  }
});

test('site data exports the seed folder format and replaces another site\'s content', async () => {
  const source = await start();
  const target = await start();
  try {
    const sourceAuth = (await login(USER.username, USER.password, source.base)).headers;
    const targetAuth = (await login(USER.username, USER.password, target.base)).headers;
    const from = siteClient(source, sourceAuth);
    const to = siteClient(target, targetAuth);
    const UPLOAD_IMAGE = 'mutation ($file: File!) { uploadContentImage(file: $file) { url } }';

    const document = (await from.upload(UPLOAD_DOCUMENT, { title: '申請表', category: '115學年度第一學期' }, 'document body', 'a.pdf')).data.uploadDocument;
    const { url: imageUrl } = (await from.upload(UPLOAD_IMAGE, {}, PNG, 'map.png')).data.uploadContentImage;
    await from.gql(SAVE_PAGE, { slug: 'about', title: '簡介', content: `# 你好\n\n![地圖](${imageUrl})\n\n[表單](${document.url})`, format: 'MARKDOWN' });
    await from.gql('mutation { saveNavigation(input: { utility: [{ service: HOME }], main: [{ page: "about" }] }) { main { page { slug } } } }');
    const announcement = (await from.gql(SAVE_ANNOUNCEMENT, { title: '公告', content: '內容' })).data.saveAnnouncement;
    const album = (await from.gql(SAVE_ALBUM, { name: '110(1)參訪', eventDate: '2021-10-01' })).data.saveAlbum;
    await from.upload(UPLOAD_PHOTO, { alt: '合照', albumId: album.id }, PNG, 'a.png');
    const { url: logoUrl } = (await from.upload(UPLOAD_IMAGE, {}, PNG, 'logo.png')).data.uploadContentImage;
    const config = (await from.gql(`{ siteConfig { ${CONFIG_FIELDS} } }`)).data.siteConfig;
    await from.gql(SAVE_CONFIG, { input: { ...config, siteTitle: '匯出的網站', logoUrl } });

    // 匯入後這些內容要消失，檔案也要刪除
    await to.gql(SAVE_PAGE, { slug: 'old', title: '舊頁面', content: 'x', format: 'MARKDOWN' });
    await to.upload(UPLOAD_DOCUMENT, { title: '舊文件' }, 'old', 'old.pdf');

    const exported = await fetch(`${source.base}/site-data`, { headers: sourceAuth });
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get('content-disposition'), /^attachment; filename="site-data-\d{4}-\d{2}-\d{2}\.zip"$/);
    const archive = Buffer.from(await exported.arrayBuffer());
    assert.equal(archive.length, Number(exported.headers.get('content-length')));

    // 和 seed/ 一樣的資料夾結構
    const files = unzip(archive);
    const text = (name) => files.get(name)?.toString('utf8');
    assert.match(text('pages/about.md'), /^---\ntitle: "簡介"\npath: "\/pages\/about"\ncreatedAt: "[^"]+"\nupdatedAt: "[^"]+"\nupdatedBy: "admin"\n---\n\n# 你好\n\n!\[地圖\]\(\{\{image:map\.png\}\}\)\n\n\[表單\]\(\{\{document:115學年度第一學期\/a\.pdf\}\}\)$/);
    assert.deepEqual(files.get('images/map.png'), PNG);
    assert.equal(text('documents/115學年度第一學期/a.pdf'), 'document body');
    assert.deepEqual(JSON.parse(text('documents/documents.json')).map(({ file, title, category }) => ({ file, title, category })),
      [{ file: '115學年度第一學期/a.pdf', title: '申請表', category: '115學年度第一學期' }]);
    const albumJson = JSON.parse(text('albums/2021-10-01 110(1)參訪/album.json'));
    assert.deepEqual([albumJson.id, albumJson.name, albumJson.photos], [Number(album.id), '110(1)參訪', [{ file: 'a.png', alt: '合照' }]]);
    assert.deepEqual(files.get('albums/2021-10-01 110(1)參訪/a.png'), PNG);
    const siteConfig = JSON.parse(text('site-config.json'));
    assert.equal(siteConfig.siteTitle, '匯出的網站');
    assert.deepEqual(siteConfig.images, { logoUrl: 'logo.png' });
    assert.deepEqual(files.get('branding/logo.png'), PNG);
    assert.deepEqual(JSON.parse(text('navigation.json')), { utility: [{ service: 'HOME' }], main: [{ page: 'about' }] });
    assert.ok([...files.keys()].some((name) => /^announcements\/\d{4}-\d{2}-\d{2}-\d+\.md$/.test(name)));

    const imported = await fetch(`${target.base}/site-data`, { method: 'POST', headers: targetAuth, body: archive });
    assert.equal(imported.status, 200);
    assert.deepEqual(await imported.json(), { pages: 1, announcements: 1, albums: 1, photos: 1, documents: 1 });

    assert.deepEqual((await to.gql('{ pages { slug title } }')).data.pages, [{ slug: 'about', title: '簡介' }]);
    assert.deepEqual((await to.gql('{ navigation { main { page { slug } } } }')).data.navigation.main, [{ page: { slug: 'about' } }]);
    const targetConfig = (await to.gql('{ siteConfig { siteTitle logoUrl } }')).data.siteConfig;
    assert.equal(targetConfig.siteTitle, '匯出的網站');
    assert.equal((await fetch(target.base + targetConfig.logoUrl)).status, 200);
    // 公告與相簿的 id 不變，網址照樣能用
    assert.equal((await to.gql('query ($id: ID!) { announcement(id: $id) { title } }', { id: announcement.id })).data.announcement.title, '公告');
    const targetPhotos = (await to.gql('query ($id: ID!) { photos(albumId: $id) { alt originalUrl } }', { id: album.id })).data.photos;
    assert.equal(targetPhotos[0].alt, '合照');
    assert.deepEqual(await to.download(targetPhotos[0].originalUrl), PNG);
    const [targetDocument] = (await to.gql('{ documents { title category url } }')).data.documents;
    assert.deepEqual([targetDocument.title, targetDocument.category], ['申請表', '115學年度第一學期']);
    assert.equal((await to.download(targetDocument.url)).toString(), 'document body');
    // 內文的圖片與文件連結換成新的網址
    const { html } = (await to.gql('{ page(slug: "about") { html } }')).data.page;
    assert.ok(html.includes(targetDocument.url));
    assert.equal((await fetch(target.base + /src="([^"]+)"/.exec(html)[1])).status, 200);
    // 舊的檔案已刪除：只剩文件、相簿照片、內文圖片和標誌
    assert.equal(readdirSync(join(target.dataDir, 'uploads')).length, 4);

    assert.equal((await to.gql('{ me { username } }')).data.me.username, USER.username);
    const next = (await to.gql(SAVE_ANNOUNCEMENT, { title: '新公告', content: 'x' })).data.saveAnnouncement;
    assert.ok(Number(next.id) > Number(announcement.id));

    // 最後編輯的帳號：這個網站有同名的帳號就保留，沒有就不記錄
    const editedBy = () => target.db.prepare("SELECT updated_by FROM pages WHERE slug = 'about'").get();
    assert.equal((await editedBy()).updatedBy, USER.username);
    await saveUser(source.db, 'only.source', PASSWORD);
    const guest = (await login('only.source', PASSWORD, source.base)).headers;
    await siteClient(source, guest).gql(SAVE_PAGE, { slug: 'about', title: '簡介', content: '改過', format: 'MARKDOWN' });
    const second = Buffer.from(await (await fetch(`${source.base}/site-data`, { headers: sourceAuth })).arrayBuffer());
    assert.match(unzip(second).get('pages/about.md').toString('utf8'), /\nupdatedBy: "only\.source"\n/);
    assert.equal((await fetch(`${target.base}/site-data`, { method: 'POST', headers: targetAuth, body: second })).status, 200);
    assert.equal((await editedBy()).updatedBy, null);
    assert.equal((await to.gql('{ page(slug: "about") { html updatedBy } }')).data.page.updatedBy, null);
  } finally {
    await source.stop();
    await target.stop();
  }
});

test('the seed folder can be zipped and imported as site data', async () => {
  const site = await start();
  try {
    const headers = (await login(USER.username, USER.password, site.base)).headers;
    const client = siteClient(site, headers);
    // 用資料夾壓縮時，檔案都在 seed/ 底下，匯入時去掉這一層
    const seedDir = fileURLToPath(new URL('../seed', import.meta.url));
    const paths = readdirSync(seedDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    const zip = await zipBuffer(paths.map((path) => ({ name: `seed/${relative(seedDir, path).split(sep).join('/')}`, path })));

    const res = await fetch(`${site.base}/site-data`, { method: 'POST', headers, body: zip });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { pages: 5, announcements: 2, albums: 1, photos: 3, documents: 2 });
    const pages = (await client.gql('{ pages { slug title html } }')).data.pages;
    assert.equal(pages.find((page) => page.slug === 'about').title, '資源教室簡介');
    assert.match(pages.find((page) => page.slug === 'map').html, /<img src="\/files\/display\/[0-9a-f-]{36}\.webp"/);
    const documents = (await client.gql('{ documents(limit: 100) { category } }')).data.documents;
    assert.ok(documents.every((doc) => doc.category === '申請表格'));
    assert.equal((await client.gql('{ siteConfig { heroText } }')).data.siteConfig.heroText, '歡迎來到資源教室，週一至週五 8:30～17:00 開放');
    assert.deepEqual(slugsOf((await client.gql(NAVIGATION)).data.navigation.main), ['about', 'services', 'ANNOUNCEMENTS', 'members', 'regulations', 'PHOTOS']);
  } finally {
    await site.stop();
  }
});

test('site data export parts: accounts with password hashes need MANAGE_USERS and replace the accounts', async () => {
  const source = await start();
  const target = await start();
  try {
    const sourceAuth = (await login(USER.username, USER.password, source.base)).headers;
    const targetAuth = (await login(USER.username, USER.password, target.base)).headers;
    await source.db.prepare("INSERT INTO daily_visits (day, visitors) VALUES ('2026-01-01', 5)").run();
    await target.db.prepare("INSERT INTO daily_visits (day, visitors) VALUES ('2026-02-02', 7)").run();
    await saveUser(source.db, 'editor.one', PASSWORD);
    await source.db.prepare("UPDATE users SET permissions = '{MANAGE_PAGES}', display_name = '編輯一號', email = 'one@example.edu.tw' WHERE username = 'editor.one'").run();
    // 停用的帳號匯入後也是停用
    await saveUser(source.db, 'retired.one', PASSWORD);
    await source.db.prepare("UPDATE users SET disabled = true WHERE username = 'retired.one'").run();
    await saveUser(target.db, 'only.target', PASSWORD);
    const targetOnly = (await login('only.target', PASSWORD, target.base)).headers;

    // 預設：帳號以外的所有項目
    const plain = unzip(Buffer.from(await (await fetch(`${source.base}/site-data`, { headers: sourceAuth })).arrayBuffer()));
    assert.deepEqual(JSON.parse(plain.get('site-data.json').toString('utf8')).parts,
      ['pages', 'announcements', 'albums', 'documents', 'config', 'extensions', 'visits']);
    assert.ok(plain.has('visits.json'));
    assert.ok(!plain.has('users.json'));
    assert.equal((await fetch(`${source.base}/site-data?parts=pages,nope`, { headers: sourceAuth })).status, 400);
    assert.equal((await fetch(`${source.base}/site-data?parts=`, { headers: sourceAuth })).status, 400);

    const res = await fetch(`${source.base}/site-data?parts=users`, { headers: sourceAuth });
    assert.equal(res.status, 200);
    const archive = Buffer.from(await res.arrayBuffer());
    const files = unzip(archive);
    assert.deepEqual([...files.keys()].sort(), ['site-data.json', 'users.json']);
    const users = JSON.parse(files.get('users.json').toString('utf8'));
    assert.deepEqual(users.map(({ username, displayName, email, permissions }) => ({ username, displayName, email, permissions })), [
      { username: USER.username, displayName: '', email: '', permissions: (await source.db.prepare('SELECT permissions FROM users WHERE username = $1').get(USER.username)).permissions },
      { username: 'editor.one', displayName: '編輯一號', email: 'one@example.edu.tw', permissions: ['MANAGE_PAGES'] },
      { username: 'retired.one', displayName: '', email: '', permissions: (await source.db.prepare('SELECT permissions FROM users WHERE username = $1').get('retired.one')).permissions },
    ]);
    assert.match(users[1].passwordHash, /^scrypt\$/);

    // 沒有帳號管理權限：不能輸出帳號，也不能匯入有帳號的資料
    const noUsers = await loginWith('no.users', ['MANAGE_ANNOUNCEMENTS', 'MANAGE_ALBUMS', 'MANAGE_DOCUMENTS', 'MANAGE_PAGES', 'MANAGE_SITE_CONFIG']);
    assert.equal((await fetch(`${app.base}/site-data?parts=pages,users`, { headers: noUsers })).status, 403);
    assert.equal((await fetch(`${app.base}/site-data`, { headers: noUsers })).status, 200);
    const denied = await fetch(`${app.base}/site-data`, { method: 'POST', headers: noUsers, body: archive });
    assert.equal(denied.status, 400);
    assert.match(await denied.text(), /帳號管理的權限/);

    const pageCount = async () => (await target.db.prepare('SELECT count(*)::int AS n FROM pages').get()).n;
    await siteClient(target, targetAuth).gql(SAVE_PAGE, { slug: 'keep', title: '保留', content: 'x', format: 'MARKDOWN' });
    const imported = await fetch(`${target.base}/site-data`, { method: 'POST', headers: targetAuth, body: archive });
    assert.equal(imported.status, 200);
    assert.deepEqual(await imported.json(), { users: 3 });
    // 只取代帳號：頁面與訪問人數維持原狀
    assert.equal(await pageCount(), 1);
    assert.deepEqual((await target.db.prepare('SELECT visitors FROM daily_visits').all()).map((row) => row.visitors), [7]);
    // 帳號整份取代：只在目標網站的帳號被刪除（登入也失效），來源的帳號用原本的密碼登入
    assert.deepEqual((await target.db.prepare('SELECT username, display_name, email, disabled FROM users ORDER BY username').all()), [
      { username: USER.username, displayName: '', email: '', disabled: false },
      { username: 'editor.one', displayName: '編輯一號', email: 'one@example.edu.tw', disabled: false },
      { username: 'retired.one', displayName: '', email: '', disabled: true },
    ]);
    assert.equal((await siteClient(target, targetOnly).gql('{ me { username } }')).data.me, null);
    const editor = (await login('editor.one', PASSWORD, target.base)).headers;
    assert.deepEqual((await siteClient(target, editor).gql('{ me { permissions } }')).data.me.permissions, ['MANAGE_PAGES']);
    // 密碼雜湊不同的帳號（admin 在兩個網站各自建立）要重新登入
    assert.equal((await siteClient(target, targetAuth).gql('{ me { username } }')).data.me, null);

    // 格式不正確的帳號資料：整份不匯入
    const bad = async (accounts) => {
      const zip = await zipBuffer([{ name: 'site-data.json', data: Buffer.from('{"parts":["users"]}') }, { name: 'users.json', data: Buffer.from(JSON.stringify(accounts)) }]);
      const auth = (await login(USER.username, USER.password, target.base)).headers;
      const reply = await fetch(`${target.base}/site-data`, { method: 'POST', headers: auth, body: zip });
      assert.equal(reply.status, 400);
      return reply.text();
    };
    assert.match(await bad([{ ...users[0], passwordHash: 'plain-text' }]), /密碼雜湊/);
    assert.match(await bad([{ ...users[1] }]), /至少要有一個有帳號管理權限/);
    assert.match(await bad([users[0], users[0]]), /重複/);
    assert.equal((await target.db.prepare('SELECT count(*)::int AS n FROM users').get()).n, 3); // 匯入失敗時帳號維持原狀
  } finally {
    await source.stop();
    await target.stop();
  }
});

test('site data import replaces only the chosen parts', async () => {
  const source = await start();
  const target = await start();
  try {
    const sourceAuth = (await login(USER.username, USER.password, source.base)).headers;
    const targetAuth = (await login(USER.username, USER.password, target.base)).headers;
    const from = siteClient(source, sourceAuth);
    const to = siteClient(target, targetAuth);
    const UPLOAD_IMAGE = 'mutation ($file: File!) { uploadContentImage(file: $file) { url } }';
    const titles = async (query, field) => (await to.gql(query)).data[field].map((item) => item.title ?? item.name ?? item.slug).sort();

    await from.gql(SAVE_PAGE, { slug: 'new-page', title: '新頁面', content: 'x', format: 'MARKDOWN' });
    const { url: newImage } = (await from.upload(UPLOAD_IMAGE, {}, PNG, 'new.png')).data.uploadContentImage;
    await from.gql(SAVE_ANNOUNCEMENT, { title: '新公告', content: `![圖](${newImage})` });
    const doc = (await from.upload(UPLOAD_DOCUMENT, { title: '來源文件' }, 'doc', 'a.pdf')).data.uploadDocument;
    await from.gql(SAVE_PAGE, { slug: 'links', title: '連結', content: `[表單](${doc.url})`, format: 'MARKDOWN' });

    // 目標網站原本的內容：頁面在選單上、公告用了內文圖片、有一本相簿和一份文件
    await to.gql(SAVE_PAGE, { slug: 'old-page', title: '舊頁面', content: 'x', format: 'MARKDOWN' });
    const { url: oldImage } = (await to.upload(UPLOAD_IMAGE, {}, PNG, 'old.png')).data.uploadContentImage;
    await to.gql(SAVE_ANNOUNCEMENT, { title: '舊公告', content: `![圖](${oldImage})` });
    const album = (await to.gql(SAVE_ALBUM, { name: '舊相簿', eventDate: '2021-10-01' })).data.saveAlbum;
    await to.upload(UPLOAD_PHOTO, { alt: '合照', albumId: album.id }, PNG, 'a.png');
    await to.upload(UPLOAD_DOCUMENT, { title: '舊文件' }, 'old', 'old.pdf');
    await to.gql('mutation { saveNavigation(input: { utility: [{ service: HOME }], main: [{ page: "old-page" }, { service: PHOTOS }] }) { main { page { slug } } } }');
    const uploads = () => readdirSync(join(target.dataDir, 'uploads')).length;
    const before = uploads();

    // 只取代頁面：沒有輸出文件，內文連到文件的網址維持原樣
    const pagesOnly = Buffer.from(await (await fetch(`${source.base}/site-data?parts=pages`, { headers: sourceAuth })).arrayBuffer());
    const pageFiles = unzip(pagesOnly);
    assert.ok(![...pageFiles.keys()].some((name) => /^(announcements|documents|albums)\/|^site-config\.json$|^visits\.json$/.test(name)));
    assert.ok(pageFiles.get('pages/links.md').toString('utf8').includes(doc.url));
    const res = await fetch(`${target.base}/site-data`, { method: 'POST', headers: targetAuth, body: pagesOnly });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { pages: 2 });
    assert.deepEqual(await titles('{ pages { title } }', 'pages'), ['新頁面', '連結']);
    assert.deepEqual(await titles('{ announcements { title } }', 'announcements'), ['舊公告']);
    assert.deepEqual(await titles('{ albums { name } }', 'albums'), ['舊相簿']);
    assert.deepEqual(await titles('{ documents { title } }', 'documents'), ['舊文件']);
    // 頁首選單保留，但拿掉不存在的頁面；公告仍在用的內文圖片與其他檔案都還在
    assert.deepEqual(slugsOf((await to.gql(NAVIGATION)).data.navigation.main), ['PHOTOS']);
    assert.equal((await fetch(target.base + oldImage)).status, 200);
    assert.equal(uploads(), before);

    // 只取代公告：舊公告的內文圖片沒人用了，跟著刪除；新公告的圖片匯入
    const announcementsOnly = Buffer.from(await (await fetch(`${source.base}/site-data?parts=announcements`, { headers: sourceAuth })).arrayBuffer());
    assert.equal((await fetch(`${target.base}/site-data`, { method: 'POST', headers: targetAuth, body: announcementsOnly })).status, 200);
    assert.deepEqual(await titles('{ announcements { title } }', 'announcements'), ['新公告']);
    assert.equal((await fetch(target.base + oldImage)).status, 404);
    assert.equal(uploads(), before);
    assert.deepEqual(await titles('{ albums { name } }', 'albums'), ['舊相簿']);

    // 只取代相簿與文件：沒有相簿、文件的來源會清空目標網站的，檔案也刪除
    const albumsAndDocs = Buffer.from(await (await fetch(`${source.base}/site-data?parts=albums,documents`, { headers: sourceAuth })).arrayBuffer());
    assert.equal((await fetch(`${target.base}/site-data`, { method: 'POST', headers: targetAuth, body: albumsAndDocs })).status, 200);
    assert.deepEqual(await titles('{ albums { name } }', 'albums'), []);
    assert.deepEqual(await titles('{ documents { title } }', 'documents'), ['來源文件']);
    assert.deepEqual(await titles('{ announcements { title } }', 'announcements'), ['新公告']);
    assert.equal(uploads(), before - 1); // 少了相簿照片，舊文件換成來源文件
  } finally {
    await source.stop();
    await target.stop();
  }
});

test('site data needs every content permission and rejects other files', async () => {
  assert.equal((await fetch(`${app.base}/site-data`)).status, 401);
  const partial = await loginWith('partial.editor', ['MANAGE_PAGES', 'MANAGE_SITE_CONFIG']);
  assert.equal((await fetch(`${app.base}/site-data`, { headers: partial })).status, 403);
  assert.equal((await fetch(`${app.base}/site-data`, { method: 'POST', headers: partial, body: 'x' })).status, 403);

  const crossOrigin = await fetch(`${app.base}/site-data`, { method: 'POST', headers: { ...auth, Origin: 'https://evil.example' }, body: 'x' });
  assert.equal(crossOrigin.status, 403);

  const pagesBefore = (await gql('{ pages { slug } }')).data.pages;
  const garbage = await fetch(`${app.base}/site-data`, { method: 'POST', headers: auth, body: Buffer.alloc(2048, 1) });
  assert.equal(garbage.status, 400);
  assert.match(await garbage.text(), /ZIP/);

  const other = await zipBuffer([{ name: 'notes/readme.txt', data: Buffer.from('hello') }]);
  const rejected = await fetch(`${app.base}/site-data`, { method: 'POST', headers: auth, body: other });
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /不是網站資料/);

  assert.deepEqual((await gql('{ pages { slug } }')).data.pages, pagesBefore);
  assert.ok(!readdirSync(join(app.dataDir, 'uploads')).some((name) => name.startsWith('.import-')));
});
