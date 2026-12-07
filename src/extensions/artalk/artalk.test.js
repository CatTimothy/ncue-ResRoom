// 留言（Artalk）：伺服器網址等文字設定的檢查，以及沒有 JavaScript 時的最新留言頁
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { app, auth, gql, login, post } from '../../../test/helpers.js';

const SAVE = 'mutation ($settings: String!) { setExtensionSettings(key: "ARTALK", settings: $settings) { settings } }';
const save = (settings) => gql(SAVE, { settings: JSON.stringify(settings) });

test('the Artalk server must be an http(s) URL; empty means comments are off', async () => {
  const defaults = JSON.parse((await gql('{ extensions { key settings } }', {}, {})).data.extensions.find((item) => item.key === 'ARTALK').settings);
  assert.equal(defaults.server, '');
  assert.equal(defaults.onPage, true);
  assert.equal(defaults.onHome, false);

  assert.equal((await save({ server: 'javascript:alert(1)' })).errors[0].message, '「Artalk 伺服器網址」須為 http:// 或 https:// 開頭的網址');
  assert.equal((await save({ server: 'artalk.example.edu.tw' })).errors[0].message, '「Artalk 伺服器網址」須為 http:// 或 https:// 開頭的網址');
  assert.equal((await save({ site: 'x'.repeat(101) })).errors[0].message, '「Artalk 站點名稱」的值不正確');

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

/** 假的 Artalk 伺服器：記住使用者，管理 API 要用 API 權杖 admin-token */
async function fakeArtalk() {
  const users = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const data = body ? JSON.parse(body) : {};
    const url = new URL(req.url, 'http://localhost');
    const reply = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (req.method === 'POST' && url.pathname === '/api/v2/user/access_token') {
      const user = users.find((item) => item.email === data.email && item.name === data.name && item.password === data.password);
      return user ? reply(200, { token: `token-${user.id}`, user: { id: user.id, name: user.name, email: user.email, is_admin: user.is_admin } }) : reply(400, { msg: '密碼錯誤' });
    }
    if (req.headers.authorization !== 'Bearer admin-token') return reply(401, { msg: 'unauthorized' });
    if (req.method === 'GET' && url.pathname === '/api/v2/users/all') {
      return reply(200, { users: users.filter((item) => item.email.includes(url.searchParams.get('search'))) });
    }
    if (req.method === 'POST' && url.pathname === '/api/v2/users') {
      if (data.is_admin && server.rejectAdmin) return reply(400, { msg: '不能建立管理員' });
      users.push({ ...data, id: users.length + 1 });
      return reply(200, users.at(-1));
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
const LOGIN = 'mutation ($u: String!, $p: String!) { login(username: $u, password: $p) { username } }';

test('the API token is kept on the server and never exported', async () => {
  assert.equal((await save({ apiToken: 'admin-token' })).errors, undefined);
  const state = (await gql('{ extensions { key settings secretsSet } }')).data.extensions.find((item) => item.key === 'ARTALK');
  assert.equal(JSON.parse(state.settings).apiToken, '');
  assert.deepEqual(state.secretsSet, ['apiToken']);
  assert.doesNotMatch(JSON.stringify(await gql('{ extensions { settings } }', {}, {})), /admin-token/);
  await save({ apiToken: '' });
  assert.deepEqual((await gql('{ extensions { key secretsSet } }')).data.extensions.find((item) => item.key === 'ARTALK').secretsSet, []);
});

test('accounts are created, logged in and kept in sync on Artalk with the API token', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', apiToken: '' });
    artalk.close();
  });
  await save({ server: `${artalk.url}/`, apiToken: '' });

  // 沒有 API 權杖：不能建立帳號，第一次登入時也只能試著登入
  const first = await account(CREATE, { u: 'teacher', p: 'teacher-password-1', e: 'teacher@example.edu.tw', r: [] });
  assert.match(first.sync.notes[0], /沒有一起建立留言系統的帳號：沒有設定 API 權杖/);
  assert.equal(artalk.users.length, 0);
  const guest = await account(LOGIN, { u: 'teacher', p: 'teacher-password-1' }, {});
  assert.deepEqual(guest.sync.sessions.ARTALK, { error: '密碼錯誤' });

  await save({ apiToken: 'admin-token' });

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

  // Artalk 的密碼被改掉時，登入網站會改回一樣的
  artalk.users[0].password = 'changed-on-artalk';
  const again = await account(LOGIN, { u: 'teacher', p: 'teacher-password-2' }, {});
  assert.equal(again.sync.sessions.ARTALK.token, 'token-1');
  assert.equal(artalk.users[0].password, 'teacher-password-2');

  // API 權杖無效時說明原因，網站本身的操作照常完成
  await save({ apiToken: 'expired' });
  const failed = await account(CREATE, { u: 'intern', p: 'intern-password-12', e: 'intern@example.edu.tw', r: [] });
  assert.equal(failed.data.createUser.username, 'intern');
  assert.deepEqual(failed.sync.notes, ['沒有一起建立留言系統的帳號：API 權杖無效或已過期，請到擴充功能設定更新']);
});

test('the Artalk login is kept with the site session and handed back by me', async (t) => {
  const artalk = await fakeArtalk();
  t.after(async () => {
    await save({ server: '', apiToken: '' });
    artalk.close();
  });
  await save({ server: artalk.url, apiToken: 'admin-token' });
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
