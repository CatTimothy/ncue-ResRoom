import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artalkLoginError, artalkSession, handleAuthChange, STORAGE_KEY } from './session.js';

/** 假的 localStorage */
function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const settings = { server: 'https://artalk.example.edu.tw/' };
const user = { username: 'admin', displayName: '資源教室', email: 'admin@example.edu.tw' };

test('登入網站時用同一組帳號密碼登入 Artalk，權杖存在 ArtalkUser；登出時清除', async () => {
  const storage = memoryStorage();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ token: 't0k', user: { name: '資源教室', email: user.email, is_admin: true } }));
  };
  const version = artalkSession.value;
  await handleAuthChange({ type: 'login', user, password: 'secret' }, { settings, enabled: true, fetchImpl, storage });

  // 網址去掉結尾的 /；名稱用顯示名稱
  assert.deepEqual(calls, [{
    url: 'https://artalk.example.edu.tw/api/v2/user/access_token',
    body: { name: '資源教室', email: user.email, password: 'secret' },
  }]);
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), { name: '資源教室', email: user.email, is_admin: true, token: 't0k' });
  assert.equal(artalkLoginError.value, '');
  assert.equal(artalkSession.value, version + 1);

  await handleAuthChange({ type: 'logout' }, { settings, enabled: true, storage });
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('沒有顯示名稱時用帳號登入 Artalk', async () => {
  let body;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({ token: 'x', user: {} }));
  };
  await handleAuthChange({ type: 'login', user: { ...user, displayName: '' }, password: 'p' }, { settings, enabled: true, fetchImpl, storage: memoryStorage() });
  assert.equal(body.name, 'admin');
});

test('Artalk 拒絕或連不上時顯示原因，不影響網站的登入', async () => {
  const storage = memoryStorage();
  const rejected = async () => new Response(JSON.stringify({ msg: '密碼錯誤' }), { status: 400 });
  await handleAuthChange({ type: 'login', user, password: 'wrong' }, { settings, enabled: true, fetchImpl: rejected, storage });
  assert.equal(artalkLoginError.value, '無法同時登入留言系統（密碼錯誤），已用你的名稱與 Email 預填留言欄位，可以直接以訪客身分留言。');
  // 沒有權杖：以訪客身分留言，名稱與 Email 已經填好
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), { name: '資源教室', email: user.email, link: '' });

  const offline = async () => { throw new TypeError('Failed to fetch'); };
  await handleAuthChange({ type: 'login', user, password: 'p' }, { settings, enabled: true, fetchImpl: offline, storage });
  assert.match(artalkLoginError.value, /無法連線到留言伺服器/);

  // 登出時清除錯誤
  await handleAuthChange({ type: 'logout' }, { settings, enabled: true, storage });
  assert.equal(artalkLoginError.value, '');
});

test('已經登入 Artalk 時不會被預填覆蓋', async () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ name: 'x', email: 'x@example.edu.tw', token: 'keep' }));
  const rejected = async () => new Response(JSON.stringify({ msg: '密碼錯誤' }), { status: 400 });
  await handleAuthChange({ type: 'login', user, password: 'wrong' }, { settings, enabled: true, fetchImpl: rejected, storage });
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).token, 'keep');
});

test('沒有 Email、沒有設定伺服器或停用時不登入 Artalk；沒有 Email 時只預填名稱', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response('{}'); };
  const storage = memoryStorage();
  await handleAuthChange({ type: 'login', user: { ...user, email: '' }, password: 'p' }, { settings, enabled: true, fetchImpl, storage });
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), { name: '資源教室', email: '', link: '' });
  storage.removeItem(STORAGE_KEY);
  await handleAuthChange({ type: 'login', user, password: 'p' }, { settings: { server: '' }, enabled: true, fetchImpl, storage });
  await handleAuthChange({ type: 'login', user, password: 'p' }, { settings, enabled: false, fetchImpl, storage });
  assert.equal(called, false);
});

/** 假的 Artalk 伺服器：記錄請求，依路徑回應 */
function fakeArtalk(users) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method ?? 'GET', path: pathname, auth: init.headers?.Authorization ?? null, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (pathname === '/api/v2/user/access_token') {
      const found = users.find((item) => item.email === body.email && item.password === body.password);
      return found ? json({ token: `token-${found.id}-${body.password}`, user: { id: found.id, name: found.name, email: found.email, is_admin: found.is_admin } }) : json({ msg: '密碼錯誤' }, 400);
    }
    if (pathname === '/api/v2/users/all') return json({ count: users.length, users: users.filter((item) => item.email.includes(searchParams.get('search'))) });
    if (init.method === 'PUT') {
      Object.assign(users.find((item) => `/api/v2/users/${item.id}` === pathname), body);
      return json({});
    }
    if (pathname === '/api/v2/users' && init.method === 'POST') {
      if (users.some((item) => item.email === body.email)) return json({ msg: '使用者已存在' }, 400);
      users.push({ id: users.length + 1, ...body });
      return json({ id: users.length });
    }
    return json({ msg: 'not found' }, 404);
  };
  return { calls, fetchImpl };
}

const adminAtArtalk = () => ({ id: 1, name: '資源教室', email: user.email, password: 'old-password', is_admin: true, receive_email: true, link: '', badge_name: '管理員', badge_color: '#ffce00', is_in_conf: false });

test('更改密碼時用舊密碼登入 Artalk，改成新密碼，其他欄位保留，再用新密碼登入', async () => {
  const users = [adminAtArtalk()];
  const { calls, fetchImpl } = fakeArtalk(users);
  const storage = memoryStorage();
  const notes = await handleAuthChange(
    { type: 'passwordChange', user, currentPassword: 'old-password', newPassword: 'new-password' },
    { settings, enabled: true, fetchImpl, storage },
  );
  assert.equal(notes, '留言系統的密碼已一起更改。');
  assert.equal(users[0].password, 'new-password');
  assert.deepEqual({ ...users[0], password: undefined }, { ...adminAtArtalk(), password: undefined });
  const put = calls.find((call) => call.method === 'PUT');
  assert.equal(put.auth, 'Bearer token-1-old-password');
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).token, 'token-1-new-password');
});

test('寫在 Artalk 設定檔的管理員改密碼後提醒更新設定檔；不是管理員或連不上時說明原因', async () => {
  const inConf = [{ ...adminAtArtalk(), is_in_conf: true }];
  let { fetchImpl } = fakeArtalk(inConf);
  const change = (fetch, password = 'old-password') => handleAuthChange(
    { type: 'passwordChange', user, currentPassword: password, newPassword: 'new-password' },
    { settings, enabled: true, fetchImpl: fetch, storage: memoryStorage() },
  );
  assert.match(await change(fetchImpl), /ATK_ADMIN_USERS/);

  ({ fetchImpl } = fakeArtalk([{ ...adminAtArtalk(), is_admin: false }]));
  assert.equal(await change(fetchImpl), '留言系統的密碼沒有一起更改：你不是 Artalk 的管理員，請到留言系統自行更改。');

  ({ fetchImpl } = fakeArtalk([adminAtArtalk()]));
  assert.equal(await change(fetchImpl, 'wrong'), '留言系統的密碼沒有一起更改：密碼錯誤');
});

test('新增帳號時用管理員的權杖建立 Artalk 使用者；有網站設定權限的是 Artalk 管理員', async () => {
  const users = [adminAtArtalk()];
  const { calls, fetchImpl } = fakeArtalk(users);
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ name: '資源教室', email: user.email, is_admin: true, token: 'admin-token' }));
  const create = (newUser) => handleAuthChange({ type: 'userCreate', user: newUser, password: 'initial-password' }, { settings, enabled: true, fetchImpl, storage });

  const editor = { username: 'editor', displayName: '', email: 'editor@example.edu.tw', permissions: ['MANAGE_PAGES'] };
  assert.equal(await create(editor), '已一起建立留言系統的帳號。');
  const post = calls.find((call) => call.method === 'POST' && call.path === '/api/v2/users');
  assert.equal(post.auth, 'Bearer admin-token');
  assert.deepEqual(
    (({ name, email, password, is_admin: isAdmin }) => ({ name, email, password, isAdmin }))(post.body),
    { name: 'editor', email: 'editor@example.edu.tw', password: 'initial-password', isAdmin: false },
  );
  assert.equal(await create({ ...editor, username: 'site', email: 'site@example.edu.tw', permissions: ['MANAGE_SITE_CONFIG'] }), '已一起建立留言系統的管理員帳號。');
  assert.equal(await create(editor), '沒有一起建立留言系統的帳號：使用者已存在');

  // 沒有 Email 時不建立；目前沒有以 Artalk 管理員登入時說明原因
  assert.equal(await create({ ...editor, email: '' }), undefined);
  storage.removeItem(STORAGE_KEY);
  assert.match(await create({ ...editor, email: 'other@example.edu.tw' }), /沒有以管理員的身分登入/);
});

test('建立 Artalk 管理員失敗時改建一般使用者', async () => {
  const users = [adminAtArtalk()];
  const { calls, fetchImpl: base } = fakeArtalk(users);
  // 模擬 Artalk 拒絕建立管理員
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'POST' && JSON.parse(init.body).is_admin) return new Response(JSON.stringify({ msg: '不能建立管理員' }), { status: 403 });
    return base(url, init);
  };
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ is_admin: true, token: 'admin-token' }));
  const site = { username: 'site', displayName: '', email: 'site@example.edu.tw', permissions: ['MANAGE_SITE_CONFIG'] };
  const notes = await handleAuthChange({ type: 'userCreate', user: site, password: 'initial-password' }, { settings, enabled: true, fetchImpl, storage });
  assert.equal(notes, '留言系統的管理員帳號沒有建立成功（不能建立管理員），已改建一般使用者帳號，需要時請到 Artalk 後台設為管理員。');
  assert.equal(users.find((item) => item.email === site.email).is_admin, false);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 1); // 被拒絕的那次不會到假的伺服器
});
