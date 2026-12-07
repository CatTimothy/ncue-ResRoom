// 留言（Artalk）：伺服器網址等文字設定的檢查，以及沒有 JavaScript 時的最新留言頁
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { app, auth, gql, login, post, until, USER } from '../../../test/helpers.js';

const SAVE = 'mutation ($settings: String!) { setExtensionSettings(key: "ARTALK", settings: $settings) { settings } }';
const save = (settings) => gql(SAVE, { settings: JSON.stringify(settings) });

test('the Artalk server must be an http(s) URL; empty means comments are off', async () => {
  const defaults = JSON.parse((await gql('{ extensions { key settings } }', {}, {})).data.extensions.find((item) => item.key === 'ARTALK').settings);
  assert.equal(defaults.server, '');
  assert.equal(defaults.onPage, true);
  assert.equal(defaults.onHome, false);
  assert.equal(defaults.mode, 'embedded');
  assert.equal(defaults.port, 23366);

  assert.equal((await save({ server: 'javascript:alert(1)' })).errors[0].message, '「伺服器網址」須為 http:// 或 https:// 開頭的網址');
  assert.equal((await save({ server: 'artalk.example.edu.tw' })).errors[0].message, '「伺服器網址」須為 http:// 或 https:// 開頭的網址');
  assert.equal((await save({ site: 'x'.repeat(101) })).errors[0].message, '「站點名稱」的值不正確');

  const saved = await save({ server: 'https://artalk.example.edu.tw/', site: '資源教室' });
  assert.equal(saved.errors, undefined);
  assert.deepEqual(
    (({ server, site }) => ({ server, site }))(JSON.parse(saved.data.setExtensionSettings.settings)),
    { server: 'https://artalk.example.edu.tw/', site: '資源教室' },
  );
  assert.equal((await save({ server: '' })).errors, undefined);
});

test('the latest comments page explains that comments need JavaScript', async () => {
  const { page } = await app.noscript.get('/comments');
  assert.match(page.body, /<h1[^>]*>最新留言<\/h1>/);
  assert.match(page.body, /需要啟用瀏覽器的 JavaScript/);
});

/** 假的 Artalk 伺服器：記住使用者；管理員「網站同步」登入後拿到 admin-token，管理 API 要用它 */
async function fakeArtalk() {
  const users = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const data = body ? JSON.parse(body) : {};
    const url = new URL(req.url, 'http://localhost');
    const reply = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (req.method === 'POST' && url.pathname === '/api/v2/user/access_token') {
      if (data.name === '網站同步' && data.email === 'sync@example.edu.tw') {
        server.adminLogins = (server.adminLogins ?? 0) + 1;
        return data.password === 'sync-password' ? reply(200, { token: server.adminToken, user: { is_admin: true } }) : reply(400, { msg: '密碼錯誤' });
      }
      const user = users.find((item) => item.email === data.email && item.name === data.name && item.password === data.password);
      return user ? reply(200, { token: `token-${user.id}`, user: { id: user.id, name: user.name, email: user.email, is_admin: user.is_admin } }) : reply(400, { msg: '密碼錯誤' });
    }
    if (req.headers.authorization !== `Bearer ${server.adminToken}`) return reply(401, { msg: 'unauthorized' });
    if (req.method === 'GET' && url.pathname === '/api/v2/users/all') {
      return reply(200, { users: users.filter((item) => item.email.includes(url.searchParams.get('search'))) });
    }
    if (req.method === 'POST' && url.pathname === '/api/v2/users') {
      if (data.is_admin && server.rejectAdmin) return reply(400, { msg: '不能建立管理員' });
      users.push({ ...data, id: users.length + 1 });
      return reply(200, users.at(-1));
    }
    if (url.pathname === '/api/v2/sites') {
      if (req.method === 'GET') return reply(200, { sites: server.sites, count: server.sites.length });
      if (server.sites.some((site) => site.name === data.name)) return reply(400, { msg: 'Site already exists' });
      server.sites.push({ id: server.sites.length + 1, name: data.name, urls: data.urls });
      return reply(200, server.sites.at(-1));
    }
    const match = /^\/api\/v2\/users\/(\d+)$/.exec(url.pathname);
    if (req.method === 'PUT' && match) {
      const user = users.find((item) => item.id === Number(match[1]));
      Object.assign(user, data);
      return reply(200, user);
    }
    return reply(404, { msg: 'not found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.users = users;
  server.adminToken = 'admin-token';
  server.sites = [{ id: 1, name: 'Default Site', urls: [] }];
  server.url = `http://127.0.0.1:${server.address().port}`;
  return server;
}

/** GraphQL 回應的 data 與 extensions.authSync */
async function account(query, variables, headers = auth) {
  const result = await (await post(app.base, query, variables, headers)).json();
  assert.equal(result.errors, undefined, JSON.stringify(result.errors));
  return { data: result.data, sync: result.extensions?.authSync };
}

const CREATE = 'mutation ($u: String!, $p: String!, $e: String, $r: [Permission!]!) { createUser(username: $u, password: $p, email: $e, displayName: "", permissions: $r) { username } }';
const ADMIN = { adminName: '網站同步', adminEmail: 'sync@example.edu.tw', adminPassword: 'sync-password' };
const NO_ADMIN = { adminName: '', adminEmail: '', adminPassword: '' };
const LOGIN = 'mutation ($u: String!, $p: String!) { login(username: $u, password: $p) { username } }';

test('the Artalk admin password is kept on the server and never exported', async () => {
  assert.equal((await save(ADMIN)).errors, undefined);
  const state = (await gql('{ extensions { key settings secretsSet } }')).data.extensions.find((item) => item.key === 'ARTALK');
  assert.equal(JSON.parse(state.settings).adminPassword, '');
  assert.equal(JSON.parse(state.settings).adminEmail, 'sync@example.edu.tw');
  assert.deepEqual(state.secretsSet, ['adminPassword']);
  assert.doesNotMatch(JSON.stringify(await gql('{ extensions { settings } }', {}, {})), /sync-password/);
  await save(NO_ADMIN);
  assert.deepEqual((await gql('{ extensions { key secretsSet } }')).data.extensions.find((item) => item.key === 'ARTALK').secretsSet, []);
});

test('accounts are created, logged in and kept in sync on Artalk with the API token', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', ...NO_ADMIN });
    artalk.close();
  });
  await save({ mode: 'external', server: `${artalk.url}/`, ...NO_ADMIN });

  // 沒有 API 權杖：不能建立帳號，第一次登入時也只能試著登入
  const first = await account(CREATE, { u: 'teacher', p: 'teacher-password-1', e: 'teacher@example.edu.tw', r: [] });
  assert.match(first.sync.notes[0], /沒有一起建立留言系統的帳號：沒有設定 Artalk 管理員的帳號/);
  assert.equal(artalk.users.length, 0);
  const guest = await account(LOGIN, { u: 'teacher', p: 'teacher-password-1' }, {});
  assert.deepEqual(guest.sync.sessions.ARTALK, { error: '密碼錯誤' });

  await save(ADMIN);

  // 登入時還沒有 Artalk 帳號就建立，再取得權杖
  const signedIn = await account(LOGIN, { u: 'teacher', p: 'teacher-password-1' }, {});
  assert.equal(signedIn.sync.sessions.ARTALK.token, 'token-1');
  assert.deepEqual(artalk.users.map(({ name, email, is_admin: isAdmin }) => ({ name, email, isAdmin })), [{ name: 'teacher', email: 'teacher@example.edu.tw', isAdmin: false }]);

  // 有「網站設定」權限的是管理員；建立管理員失敗時改建一般使用者
  const admin = await account(CREATE, { u: 'chief', p: 'chief-password-12', e: 'chief@example.edu.tw', r: ['MANAGE_SITE_CONFIG'] });
  assert.deepEqual(admin.sync.notes, ['已一起建立留言系統的管理員帳號。']);
  artalk.rejectAdmin = true;
  const fallback = await account(CREATE, { u: 'deputy', p: 'deputy-password-1', e: 'deputy@example.edu.tw', r: ['MANAGE_SITE_CONFIG'] });
  assert.match(fallback.sync.notes[0], /管理員帳號沒有建立成功（不能建立管理員），已改建一般使用者帳號/);
  assert.equal(artalk.users.find((item) => item.email === 'deputy@example.edu.tw').is_admin, false);

  // 改密碼、改名稱與 Email 時一起改
  const teacher = (await login('teacher', 'teacher-password-1')).headers;
  const changed = await account('mutation { changePassword(currentPassword: "teacher-password-1", newPassword: "teacher-password-2") }', {}, teacher);
  assert.deepEqual(changed.sync.notes, ['留言系統的密碼已一起更改。']);
  assert.equal(artalk.users[0].password, 'teacher-password-2');
  const renamed = await account('mutation { setDisplayName(displayName: "王老師") { username } }', {}, (await login('teacher', 'teacher-password-2')).headers);
  assert.deepEqual(renamed.sync.notes, ['留言系統的名稱與 Email 已一起更改。']);
  await account('mutation { setEmail(email: "wang@example.edu.tw", username: "teacher") { username } }');
  assert.deepEqual([artalk.users[0].name, artalk.users[0].email], ['王老師', 'wang@example.edu.tw']);

  // 帳號管理員替別人設定密碼：一起改，但權杖不交給管理員的瀏覽器
  const reset = await account('mutation { setUserPassword(username: "teacher", password: "teacher-password-3") { username } }');
  assert.deepEqual(reset.sync, { notes: ['留言系統的密碼已一起更改。'], sessions: {} });
  assert.equal(artalk.users[0].password, 'teacher-password-3');
  await account('mutation { setUserPassword(username: "teacher", password: "teacher-password-2") { username } }');

  // Artalk 的密碼被改掉時，登入網站會改回一樣的
  artalk.users[0].password = 'changed-on-artalk';
  const again = await account(LOGIN, { u: 'teacher', p: 'teacher-password-2' }, {});
  assert.equal(again.sync.sessions.ARTALK.token, 'token-1');
  assert.equal(artalk.users[0].password, 'teacher-password-2');

  // 管理員權杖會重複使用，過期時自動重新登入
  const logins = artalk.adminLogins;
  artalk.adminToken = 'renewed-token';
  const renewed = await account(CREATE, { u: 'intern', p: 'intern-password-12', e: 'intern@example.edu.tw', r: [] });
  assert.deepEqual(renewed.sync.notes, ['已一起建立留言系統的帳號。']);
  assert.equal(artalk.adminLogins, logins + 1);

  // 管理員密碼錯誤時說明原因，網站本身的操作照常完成
  await save({ adminPassword: 'wrong-password' });
  const failed = await account(CREATE, { u: 'trainee', p: 'trainee-password-1', e: 'trainee@example.edu.tw', r: [] });
  assert.equal(failed.data.createUser.username, 'trainee');
  assert.match(failed.sync.notes[0], /^沒有一起建立留言系統的帳號：無法以 Artalk 管理員登入（密碼錯誤）/);
});

test('the Artalk login is kept with the site session and handed back by me', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', ...NO_ADMIN });
    artalk.close();
  });
  await save({ mode: 'external', server: artalk.url, ...ADMIN });
  await account(CREATE, { u: 'keeper', p: 'keeper-password-1', e: 'keeper@example.edu.tw', r: [] });
  const signedIn = await login('keeper', 'keeper-password-1');
  const me = await account('{ me { username } }', {}, signedIn.headers);
  assert.equal(me.sync.sessions.ARTALK.token, signedIn.user && `token-${artalk.users[0].id}`);
  // 沒有登入時不交還
  assert.equal((await account('{ me { username } }', {}, {})).sync, undefined);
  // 改密碼後的新登入狀態也有留言系統的權杖
  const changed = await post(app.base, 'mutation { changePassword(currentPassword: "keeper-password-1", newPassword: "keeper-password-2") }', {}, signedIn.headers);
  const cookie = { Cookie: changed.headers.get('set-cookie').split(';')[0] };
  assert.equal((await account('{ me { username } }', {}, cookie)).sync.sessions.ARTALK.token, `token-${artalk.users[0].id}`);
});

test('synced accounts get the badge from the settings; empty text keeps the badge on Artalk', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', ...NO_ADMIN, adminBadge: '', userBadge: '', badgeColor: '#0083ff' });
    artalk.close();
  });
  assert.equal((await save({ badgeColor: 'red' })).errors[0].message, '「徽章顏色」須為 #rrggbb 格式的顏色');
  await save({ mode: 'external', server: artalk.url, ...ADMIN, adminBadge: '資源教室', userBadge: '', badgeColor: '#aa3300' });

  await account(CREATE, { u: 'badge.admin', p: 'badge-password-12', e: 'badge.admin@example.edu.tw', r: ['MANAGE_SITE_CONFIG'] });
  await account(CREATE, { u: 'badge.user', p: 'badge-password-12', e: 'badge.user@example.edu.tw', r: [] });
  const [admin, user] = artalk.users;
  assert.deepEqual([admin.badge_name, admin.badge_color], ['資源教室', '#aa3300']);
  assert.equal(user.badge_name, '');

  // 改了設定：下次登入時套用；文字留空的那類帳號不動
  user.badge_name = '在 Artalk 設的';
  await save({ adminBadge: '輔導室' });
  await account(LOGIN, { u: 'badge.admin', p: 'badge-password-12' }, {});
  await account(LOGIN, { u: 'badge.user', p: 'badge-password-12' }, {});
  assert.equal(admin.badge_name, '輔導室');
  assert.equal(user.badge_name, '在 Artalk 設的');
});

test('each account can have its own badge, which wins over the default and is applied right away', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', ...NO_ADMIN, adminBadge: '', userBadge: '', badgeColor: '#0083ff' });
    artalk.close();
  });
  const SET = 'mutation ($u: String!, $n: String!, $c: String!) { setArtalkBadge(username: $u, name: $n, color: $c) }';
  await save({ mode: 'external', server: artalk.url, ...ADMIN, userBadge: '老師', badgeColor: '#0083ff' });
  await account(CREATE, { u: 'own.badge', p: 'own-badge-password', e: 'own.badge@example.edu.tw', r: [] });
  const [user] = artalk.users;
  assert.equal(user.badge_name, '老師');

  assert.equal((await gql(SET, { u: 'own.badge', n: '心輔老師', c: '#aa3300' })).data.setArtalkBadge, '已套用到留言系統。');
  assert.deepEqual([user.badge_name, user.badge_color], ['心輔老師', '#aa3300']);
  assert.deepEqual((await gql('{ artalkBadges { username name color } }')).data.artalkBadges.find((b) => b.username === 'own.badge'), { username: 'own.badge', name: '心輔老師', color: '#aa3300' });

  // 檢查與權限
  assert.ok((await gql(SET, { u: 'own.badge', n: 'x', c: 'red' })).errors);
  assert.ok((await gql(SET, { u: 'own.badge', n: 'x'.repeat(21), c: '#000000' })).errors);
  assert.equal((await gql(SET, { u: 'nobody.here', n: 'x', c: '#000000' })).errors[0].message, '找不到帳號「nobody.here」');
  const other = (await login('own.badge', 'own-badge-password')).headers;
  assert.equal((await gql('{ artalkBadges { username } }', {}, other)).errors[0].extensions.code, 'FORBIDDEN');

  // 改回預設
  await gql(SET, { u: 'own.badge', n: '', c: '#000000' });
  assert.equal(user.badge_name, '老師');
  assert.equal((await gql('{ artalkBadges { username } }')).data.artalkBadges.some((b) => b.username === 'own.badge'), false);
});

test('the site in the settings is created on Artalk when it does not exist yet', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', site: '', ...NO_ADMIN });
    artalk.close();
  });
  // 外部的 Artalk 沒有填站點名稱：用它的預設站點，不建立
  await save({ mode: 'external', server: artalk.url, ...ADMIN, site: '' });
  await until(() => artalk.sites.length === 1);
  // 填了還不存在的站點：儲存設定後自動建立，只建立一次
  await save({ site: '資源教室網站' });
  await until(() => artalk.sites.some((site) => site.name === '資源教室網站'));
  await save({ latestCount: 30 });
  await account(LOGIN, { u: USER.username, p: USER.password }, {});
  assert.deepEqual(artalk.sites.map((site) => site.name), ['Default Site', '資源教室網站']);
});
