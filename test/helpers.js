// 需要資料庫的測試共用的工具。每個 *.test.js 是獨立的程序，匯入這個檔案時各自建立一個 app 與資料庫，所以可以同時執行
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { after, before } from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { saveUser, SCRYPT } from '../src/lib/password.js';
import { DEFAULT_NAVIGATION } from '../web/src/shared/navigation.js';

SCRYPT.N = 2 ** 10; // 測試不需要防暴力破解的強度

export const USER = { username: 'admin', password: 'admin-password-123' };

export const PASSWORD = 'other-password-1234';

export const PNG = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#3366cc' } }).png().toBuffer();

export const BASE_URL = process.env.TEST_DATABASE_URL;

if (!BASE_URL) throw new Error('請設定 TEST_DATABASE_URL，帳號需要有建立資料庫的權限');

export async function adminQuery(sql) {
  const client = new pg.Client({ connectionString: BASE_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export async function createDatabase() {
  const name = `resroom_test_${randomBytes(6).toString('hex')}`;
  await adminQuery(`CREATE DATABASE ${name}`);
  const url = new URL(BASE_URL);
  url.pathname = `/${name}`;
  return { name, url: url.href };
}

export const dropDatabase = (name) => adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

export async function start(options = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'resroom-'));
  const database = await createDatabase();
  const instance = await createApp({ databaseUrl: database.url, dataDir, ...options });
  await saveUser(instance.db, USER.username, USER.password);
  return new Promise((resolve) => {
    instance.server.listen(0, () => resolve({
      ...instance,
      dataDir,
      base: `http://127.0.0.1:${instance.server.address().port}`,
      async stop() {
        instance.server.closeAllConnections();
        instance.server.close();
        await instance.db.close();
        await dropDatabase(database.name);
        rmSync(dataDir, { recursive: true, force: true });
      },
    }));
  });
}

export let app;

export let auth = {};

/** 重新登入，更新 gql 等函式預設使用的登入狀態 */
export async function signIn() {
  auth = (await login(USER.username, USER.password)).headers;
}

before(async () => {
  app = await start();
  await signIn();
});

after(() => app.stop());

export function post(base, query, variables, headers) {
  return fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ query, variables }),
  });
}

export async function gql(query, variables, headers = auth) {
  return (await post(app.base, query, variables, headers)).json();
}

export function upload(query, variables, file, filename, headers = auth) {
  const form = new FormData();
  form.set('operations', JSON.stringify({ query, variables: { ...variables, file: null } }));
  form.set('map', JSON.stringify({ 0: ['variables.file'] }));
  form.set('0', new Blob([file]), filename);
  return fetch(`${app.base}/graphql`, { method: 'POST', headers, body: form });
}

export const uploadJson = async (...args) => (await upload(...args)).json();

export async function login(username, password, base = app.base) {
  const res = await post(
    base,
    'mutation ($u: String!, $p: String!) { login(username: $u, password: $p) { username } }',
    { u: username, p: password },
  );
  const setCookie = res.headers.get('set-cookie');
  const { data, errors } = await res.json();
  return { user: data?.login, errors, setCookie, headers: setCookie ? { Cookie: setCookie.split(';')[0] } : {} };
}

export const newAlbum = async (name) => (await gql(SAVE_ALBUM, { name })).data.saveAlbum;

export const uploadsCount = () => readdirSync(join(app.dataDir, 'uploads')).length;

export const SAVE_PAGE = `mutation ($slug: String!, $title: String!, $content: String, $format: ContentFormat, $file: File, $root: Boolean, $previousSlug: String) {
  savePage(slug: $slug, title: $title, content: $content, format: $format, file: $file, root: $root, previousSlug: $previousSlug) { slug title format source html }
}`;

export const SAVE_ANNOUNCEMENT = `mutation ($id: ID, $title: String!, $content: String!, $publishedAt: String) {
  saveAnnouncement(id: $id, title: $title, content: $content, publishedAt: $publishedAt) { id title content html createdAt modifiedAt publishedAt }
}`;

export const UPLOAD_PHOTO = `mutation ($file: File!, $alt: String!, $albumId: ID!) {
  uploadPhoto(file: $file, alt: $alt, albumId: $albumId) { id albumId url originalUrl alt }
}`;

export const SAVE_ALBUM = `mutation ($id: ID, $name: String!, $eventDate: String) {
  saveAlbum(id: $id, name: $name, eventDate: $eventDate) { id name createdAt modifiedAt eventDate photoCount coverUrl }
}`;

export const UPLOAD_DOCUMENT = `mutation ($file: File!, $title: String!, $category: String) {
  uploadDocument(file: $file, title: $title, category: $category) { id url filename size category }
}`;

export const SET_DISPLAY_NAME = 'mutation ($n: String!, $u: String) { setDisplayName(displayName: $n, username: $u) { username displayName } }';

export const DELETE_USER = 'mutation ($u: String!) { deleteUser(username: $u) }';

export const SAVE_CONFIG_FROM_CURRENT = 'mutation { saveSiteConfig(input: { siteTitle: "t", logoText: "", campusAlt: "a", heroPrefix: "", heroTitle: "t", heroText: "", footerTitle: "標題", phone: "bad", extension: "", hours: "", teachers: [], defaultTheme: SYSTEM, lightTheme: {}, darkTheme: {}, signalSearch: YES, signalAiInput: YES, signalAiTrain: YES, serveLlmsTxt: true, blockAiCrawlers: false }) { phone } }';

export const CREATE_USER = 'mutation ($u: String!, $p: String!, $r: [Permission!]!) { createUser(username: $u, password: $p, permissions: $r) { username permissions } }';

export const SET_PERMISSIONS = 'mutation ($u: String!, $r: [Permission!]!) { setUserPermissions(username: $u, permissions: $r) { username permissions } }';

export const CHANGE_PASSWORD = 'mutation ($c: String!, $n: String!) { changePassword(currentPassword: $c, newPassword: $n) }';

export async function loginWith(username, permissions) {
  await saveUser(app.db, username, PASSWORD);
  await gql(SET_PERMISSIONS, { u: username, r: permissions });
  return (await login(username, PASSWORD)).headers;
}

export const CONFIG_FIELDS = `siteTitle logoText faviconUrl logoUrl campusUrl campusAlt heroPrefix heroTitle heroText
  footerTitle phone extension hours teachers { name email extension }
  defaultTheme lightTheme { background surface text primary accent } darkTheme { background surface text primary accent }
  signalSearch signalAiInput signalAiTrain serveLlmsTxt blockAiCrawlers stripExif`;

export const CONFIG_QUERY = `{ siteConfig { ${CONFIG_FIELDS} } }`;

export const SAVE_CONFIG = `mutation ($input: SiteConfigInput!) { saveSiteConfig(input: $input) { ${CONFIG_FIELDS} } }`;

export const NO_COLORS = { background: null, surface: null, text: null, primary: null, accent: null };

export const CONFIG = {
  siteTitle: '資源教室',
  logoText: '資源教室',
  faviconUrl: null,
  logoUrl: null,
  campusUrl: null,
  campusAlt: '校園',
  heroPrefix: '',
  heroTitle: '歡迎',
  heroText: '',
  footerTitle: '聯絡我們',
  phone: '(04)1234567',
  extension: '',
  hours: '',
  teachers: [],
  defaultTheme: 'SYSTEM',
  lightTheme: NO_COLORS,
  darkTheme: NO_COLORS,
  signalSearch: 'YES',
  signalAiInput: 'YES',
  signalAiTrain: 'YES',
  serveLlmsTxt: true,
  blockAiCrawlers: false,
  stripExif: false,
};

export const NAVIGATION = '{ navigation { utility { service page { slug title } } main { service page { slug title } } } }';

export const SAVE_NAVIGATION = `mutation ($input: NavigationInput!) {
  saveNavigation(input: $input) { utility { service page { slug } } main { service page { slug } } }
}`;

export const slugsOf = (links) => links.map((link) => link.service ?? link.page.slug);

export const saveNavigation = (input, headers) => gql(SAVE_NAVIGATION, { input }, headers);

/** 測試改過選單後還原成預設的網站功能 */
export const resetNavigation = () => saveNavigation({
  utility: DEFAULT_NAVIGATION.utility.map(({ service }) => ({ service })),
  main: DEFAULT_NAVIGATION.main.map(({ service }) => ({ service })),
});

export const EXTENSIONS_QUERY = '{ extensions { key label path system enabled } }';

export const SET_EXTENSION = 'mutation ($key: String!, $enabled: Boolean!) { setExtensionEnabled(key: $key, enabled: $enabled) { key enabled } }';

/** 對另一個網站實例送出請求 */
export function siteClient(site, headers) {
  return {
    gql: async (query, variables) => (await post(site.base, query, variables, headers)).json(),
    async upload(query, variables, file, filename) {
      const form = new FormData();
      form.set('operations', JSON.stringify({ query, variables: { ...variables, file: null } }));
      form.set('map', JSON.stringify({ 0: ['variables.file'] }));
      form.set('0', new Blob([file]), filename);
      return (await fetch(`${site.base}/graphql`, { method: 'POST', headers, body: form })).json();
    },
    download: async (path) => Buffer.from(await (await fetch(`${site.base}${path}`, { headers })).arrayBuffer()),
  };
}

export async function zipBuffer(entries) {
  const { createZip } = await import('../src/lib/zip.js');
  const chunks = [];
  for await (const chunk of (await createZip(entries)).stream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** 讀出 ZIP 裡的所有檔案：檔名 → 內容 */
export function unzip(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let position = zip.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(position), 0x02014b50);
    const method = zip.readUInt16LE(position + 10);
    const crc = zip.readUInt32LE(position + 16);
    const compressedSize = zip.readUInt32LE(position + 20);
    const nameLength = zip.readUInt16LE(position + 28);
    const extraLength = zip.readUInt16LE(position + 30);
    const commentLength = zip.readUInt16LE(position + 32);
    const offset = zip.readUInt32LE(position + 42);
    const name = zip.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const stored = zip.subarray(start, start + compressedSize);
    const data = method === 8 ? inflateRawSync(stored) : stored;
    assert.equal(crc32(data), crc, name);
    files.set(name, data);
    position += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

/** 等到 check() 成立，最多等 timeout 毫秒 */
export async function until(check, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error('等待逾時');
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
}
