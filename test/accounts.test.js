import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import { openDb } from '../src/db/index.js';
import { DEFAULT_USER, defaultPasswordUsers, ensureDefaultUser, saveUser } from '../src/lib/password.js';
import { ALL_PERMISSIONS } from '../src/lib/permissions.js';
import { PERMISSIONS as WEB_PERMISSIONS } from '../web/src/shared/permissions.js';
import {
  USER, PASSWORD, PNG, createDatabase, dropDatabase, start, app, auth, post, gql, upload, uploadJson, login,
  newAlbum, SAVE_PAGE, UPLOAD_PHOTO, SET_DISPLAY_NAME, DELETE_USER, SAVE_CONFIG_FROM_CURRENT, CREATE_USER,
  SET_PERMISSIONS, CHANGE_PASSWORD, loginWith,
  signIn,
} from './helpers.js';

test('login and logout manage a hardened session', async () => {
  const session = await login(USER.username, USER.password);
  assert.equal(session.user.username, USER.username);
  assert.match(session.setCookie, /HttpOnly/);
  assert.match(session.setCookie, /SameSite=Strict/);
  assert.doesNotMatch(session.setCookie, /Secure/);

  const stored = await app.db.prepare('SELECT token_hash FROM sessions').all();
  const rawToken = session.headers.Cookie.split('=')[1];
  assert.ok(stored.every((row) => row.tokenHash.toString('base64url') !== rawToken));

  assert.equal((await gql('{ me { username } }', {}, session.headers)).data.me.username, USER.username);
  assert.equal((await gql('mutation { logout }', {}, session.headers)).data.logout, true);
  assert.equal((await gql('{ me { username } }', {}, session.headers)).data.me, null);
});

test('login failures do not reveal whether the account exists', async () => {
  const wrong = await login(USER.username, 'wrong-password-000');
  const unknown = await login('nobody', 'wrong-password-000');
  assert.equal(wrong.errors[0].message, unknown.errors[0].message);
  assert.equal(wrong.setCookie, null);
});

test('repeated login attempts are rate limited, even with the right password', async () => {
  await saveUser(app.db, 'limited', PASSWORD);
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await login('limited', 'wrong-password-000')).errors[0].extensions.code, 'BAD_CREDENTIALS');
  }
  const blocked = await login('limited', PASSWORD);
  assert.equal(blocked.errors[0].extensions.code, 'TOO_MANY_REQUESTS');
  assert.equal(blocked.setCookie, null);
});

test('expired sessions are rejected', async () => {
  const session = await login(USER.username, USER.password);
  await app.db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z'").run();
  assert.equal((await gql('{ me { username } }', {}, session.headers)).data.me, null);
  await signIn();
});

test('every mutation except login, logout and the view counters requires a session', async () => {
  const blocked = [
    'mutation { deletePage(slug: "a") }',
    'mutation { saveAnnouncement(title: "a", content: "b") { id } }',
    'mutation { deleteAnnouncement(id: 1) }',
    'mutation { updatePhoto(id: 1, alt: "a", albumId: 1) { id } }',
    'mutation { saveAlbum(name: "a") { id } }',
    'mutation { deleteAlbum(id: 1) }',
    'mutation { updateDocument(id: 1, title: "a") { id } }',
    'mutation { deletePhoto(id: 1) }',
    'mutation { deleteDocument(id: 1) }',
    'mutation { deleteDocuments(ids: [1]) }',
    'mutation { setDocumentsCategory(ids: [1], category: "a") }',
    'mutation { setDisplayName(displayName: "a") { username } }',
    'mutation { deleteUser(username: "admin") }',
  ];
  for (const query of blocked) {
    for (const headers of [{}, { Cookie: 'session=forged' }]) {
      const { errors } = await gql(query, {}, headers);
      assert.equal(errors[0].extensions.code, 'UNAUTHENTICATED', query);
    }
  }
  const multipart = await upload(UPLOAD_PHOTO, { alt: 'a', albumId: 1 }, PNG, 'a.png', {});
  assert.equal(multipart.status, 401);
});

test('the default account is only created when there are no users, and is reported until its password changes', async () => {
  const other = await start();
  try {
    const ask = async (query, variables, headers) => (await post(other.base, query, variables, headers)).json();
    assert.equal(await ensureDefaultUser(other.db), false); // start() 已經建立 admin，密碼不是預設的
    assert.deepEqual(await defaultPasswordUsers(other.db), []);
    await other.db.prepare('DELETE FROM users').run();

    assert.equal(await ensureDefaultUser(other.db), true);
    assert.equal(await ensureDefaultUser(other.db), false);
    assert.deepEqual(await defaultPasswordUsers(other.db), [DEFAULT_USER.username]);
    let { headers } = await login(DEFAULT_USER.username, DEFAULT_USER.password, other.base);
    const me = await ask('{ me { username permissions usesDefaultPassword } }', undefined, headers);
    assert.deepEqual(me.data.me, { username: DEFAULT_USER.username, permissions: ALL_PERMISSIONS, usesDefaultPassword: true });

    // 其他帳號用同一組密碼也算
    const created = await ask(CREATE_USER.replace('permissions }', 'usesDefaultPassword }'), { u: 'copycat', p: DEFAULT_USER.password, r: [] }, headers);
    assert.deepEqual(created.data.createUser, { username: 'copycat', usesDefaultPassword: true });
    assert.deepEqual(await defaultPasswordUsers(other.db), [DEFAULT_USER.username, 'copycat']);

    // 更改密碼後不再提醒
    const changed = await post(other.base, CHANGE_PASSWORD, { c: DEFAULT_USER.password, n: PASSWORD }, headers);
    headers = { Cookie: changed.headers.get('set-cookie').split(';')[0] };
    assert.equal((await changed.json()).data.changePassword, true);
    const { users } = (await ask('{ users { username usesDefaultPassword } }', undefined, headers)).data;
    assert.deepEqual(users, [
      { username: DEFAULT_USER.username, usesDefaultPassword: false },
      { username: 'copycat', usesDefaultPassword: true },
    ]);
    assert.deepEqual(await defaultPasswordUsers(other.db), ['copycat']);

    // 有其他使用者時，即使沒有 admin 也不建立
    await other.db.prepare('DELETE FROM users WHERE username = $1').run(DEFAULT_USER.username);
    assert.equal(await ensureDefaultUser(other.db), false);
    assert.equal((await other.db.prepare('SELECT count(*)::int AS total FROM users').get()).total, 1);
  } finally {
    await other.stop();
  }
});

test('display names can be set by the account itself or by user managers, and are trimmed', async () => {
  const editor = await loginWith('name.editor', ['MANAGE_PAGES']);
  assert.equal((await gql('{ me { displayName } }', {}, editor)).data.me.displayName, '');

  const own = await gql(SET_DISPLAY_NAME, { n: '  王老師  ' }, editor);
  assert.deepEqual(own.data.setDisplayName, { username: 'name.editor', displayName: '王老師' });
  assert.equal((await gql('{ me { displayName } }', {}, editor)).data.me.displayName, '王老師');

  // 改別人的需要 MANAGE_USERS
  assert.equal((await gql(SET_DISPLAY_NAME, { n: 'x', u: USER.username }, editor)).errors[0].extensions.code, 'FORBIDDEN');
  assert.deepEqual((await gql(SET_DISPLAY_NAME, { n: '李主任', u: 'name.editor' })).data.setDisplayName, { username: 'name.editor', displayName: '李主任' });
  assert.match((await gql(SET_DISPLAY_NAME, { n: 'x', u: 'nobody.here' })).errors[0].message, /找不到/);
  assert.match((await gql(SET_DISPLAY_NAME, { n: 'a'.repeat(51) }, editor)).errors[0].message, /50/);

  const created = await gql(CREATE_USER.replace('$r)', '$r, displayName: "新同事")').replace('permissions }', 'displayName }'), { u: 'name.created', p: PASSWORD, r: [] });
  assert.deepEqual(created.data.createUser, { username: 'name.created', displayName: '新同事' });
  const { users } = (await gql('{ users { username displayName } }')).data;
  assert.equal(users.find((u) => u.username === 'name.editor').displayName, '李主任');
});

test('emails can be set by the account itself or by user managers, are checked and only visible to them', async () => {
  const SET_EMAIL = 'mutation ($e: String!, $u: String) { setEmail(email: $e, username: $u) { username email } }';
  const editor = await loginWith('mail.editor', ['MANAGE_PAGES']);
  assert.equal((await gql('{ me { email } }', {}, editor)).data.me.email, '');

  // 前後空白去掉；空字串表示清除
  assert.deepEqual((await gql(SET_EMAIL, { e: '  editor@example.edu.tw ' }, editor)).data.setEmail, { username: 'mail.editor', email: 'editor@example.edu.tw' });
  assert.equal((await gql('{ me { email } }', {}, editor)).data.me.email, 'editor@example.edu.tw');
  for (const bad of ['not-an-email', 'a@b', 'a b@example.edu.tw', `${'a'.repeat(250)}@example.edu.tw`]) {
    assert.equal((await gql(SET_EMAIL, { e: bad }, editor)).errors[0].message, 'Email 的格式不正確', bad);
  }

  // 改別人的需要 MANAGE_USERS；帳號管理員看得到
  assert.equal((await gql(SET_EMAIL, { e: 'x@example.edu.tw', u: USER.username }, editor)).errors[0].extensions.code, 'FORBIDDEN');
  assert.deepEqual((await gql(SET_EMAIL, { e: 'boss@example.edu.tw', u: 'mail.editor' })).data.setEmail, { username: 'mail.editor', email: 'boss@example.edu.tw' });
  assert.equal((await gql('{ users { username email } }')).data.users.find((u) => u.username === 'mail.editor').email, 'boss@example.edu.tw');
  assert.equal((await gql(SET_EMAIL, { e: '' }, editor)).data.setEmail.email, '');
  // 沒有登入時不能改
  assert.ok((await gql(SET_EMAIL, { e: 'x@example.edu.tw' }, {})).errors);
});

test('pages show the display name of whoever edited them last, never the username', async () => {
  const PAGE = '{ page(slug: "edited-by") { updatedBy } }';
  const save = (title, headers) => gql(SAVE_PAGE.replace('html }', 'html updatedBy }'), { slug: 'edited-by', title, content: 'c', format: 'MARKDOWN' }, headers);
  const editor = await loginWith('page.editor', ['MANAGE_PAGES']);

  // 沒有設定顯示名稱時不顯示，也不會公開帳號
  assert.equal((await save('一', editor)).data.savePage.updatedBy, null);
  assert.equal((await gql(PAGE, {}, {})).data.page.updatedBy, null);

  await gql(SET_DISPLAY_NAME, { n: '陳老師' }, editor);
  assert.equal((await gql(PAGE, {}, {})).data.page.updatedBy, '陳老師', '不用登入也看得到，改名後立刻更新');

  // 換另一個人編輯，包含修改網址
  await gql(SET_DISPLAY_NAME, { n: '管理員' });
  assert.equal((await save('二')).data.savePage.updatedBy, '管理員');
  const renamed = await gql(SAVE_PAGE.replace('html }', 'html updatedBy }'), { slug: 'edited-by-2', previousSlug: 'edited-by', title: '三', content: 'c', format: 'MARKDOWN' }, editor);
  assert.equal(renamed.data.savePage.updatedBy, '陳老師');
  assert.equal((await gql('{ pages { slug updatedBy } }', {}, {})).data.pages.find((p) => p.slug === 'edited-by-2').updatedBy, '陳老師');

  // 刪除帳號後頁面保留，但不再顯示編輯者
  assert.equal((await gql(DELETE_USER, { u: 'page.editor' })).data.deleteUser, true);
  const page = (await gql('{ page(slug: "edited-by-2") { title updatedBy } }', {}, {})).data.page;
  assert.deepEqual(page, { title: '三', updatedBy: null });

  await gql('mutation { deletePage(slug: "edited-by-2") }');
  await gql(SET_DISPLAY_NAME, { n: '' });
});

test('user managers can delete other accounts, which signs them out', async () => {
  const victim = await loginWith('to.delete', ['MANAGE_PAGES']);
  assert.equal((await gql(DELETE_USER, { u: 'to.delete' }, victim)).errors[0].extensions.code, 'FORBIDDEN');
  assert.match((await gql(DELETE_USER, { u: USER.username })).errors[0].message, /自己/);
  assert.match((await gql(DELETE_USER, { u: 'nobody.here' })).errors[0].message, /找不到/);

  assert.equal((await gql(DELETE_USER, { u: 'to.delete' })).data.deleteUser, true);
  assert.equal((await gql('{ me { username } }', {}, victim)).data.me, null);
  assert.ok((await login('to.delete', PASSWORD)).errors);
  const { users } = (await gql('{ users { username } }')).data;
  assert.ok(!users.some((u) => u.username === 'to.delete'));
  assert.ok(users.some((u) => u.username === USER.username));
});

test('users never expose the password hash', async () => {
  assert.ok((await gql('{ me { passwordHash } }')).errors);
  const columns = await app.db.prepare(`
    SELECT column_name FROM information_schema.columns WHERE table_name = 'users' ORDER BY ordinal_position
  `).all();
  assert.deepEqual(columns.map((c) => c.columnName), ['username', 'password_hash', 'permissions', 'display_name', 'email', 'disabled']);
});

test('the web app knows every permission', () => {
  assert.deepEqual(Object.keys(WEB_PERMISSIONS), ALL_PERMISSIONS);
});

test('accounts with MANAGE_USERS can list and create users, without overwriting existing accounts', async () => {
  const created = await gql(CREATE_USER, { u: 'new.editor', p: PASSWORD, r: ['MANAGE_PAGES', 'MANAGE_ALBUMS', 'MANAGE_PAGES'] });
  assert.deepEqual(created.data.createUser, { username: 'new.editor', permissions: ['MANAGE_ALBUMS', 'MANAGE_PAGES'] });
  assert.ok((await login('new.editor', PASSWORD)).user);
  const { users } = (await gql('{ users { username permissions } }')).data;
  assert.deepEqual(users.find((u) => u.username === 'new.editor').permissions, ['MANAGE_ALBUMS', 'MANAGE_PAGES']);
  assert.deepEqual(users.find((u) => u.username === USER.username).permissions, ALL_PERMISSIONS);

  const duplicate = await gql(CREATE_USER, { u: 'new.editor', p: 'another-password-123', r: ALL_PERMISSIONS });
  assert.match(duplicate.errors[0].message, /已經存在/);
  assert.ok((await login('new.editor', PASSWORD)).user, 'the original password still works');

  assert.match((await gql(CREATE_USER, { u: 'x', p: PASSWORD, r: [] })).errors[0].message, /username/);
  assert.match((await gql(CREATE_USER, { u: 'short.pw', p: 'short', r: [] })).errors[0].message, /12/);
  assert.ok((await gql(CREATE_USER, { u: 'bad.perm', p: PASSWORD, r: ['NOT_A_PERMISSION'] })).errors);
});

test('document links inserted by the Markdown editor work in pages and announcements', async () => {
  const uploaded = await uploadJson(
    'mutation ($file: File!, $title: String!) { uploadDocument(file: $file, title: $title) { id title url } }',
    { title: '[115] 報名表' },
    'hello',
    'form.pdf',
  );
  const { id, url } = uploaded.data.uploadDocument;
  const markdown = String.raw`[\[115\] 報名表](${url})`;
  const link = `<a href="${url}">[115] 報名表</a>`;

  const page = await gql(SAVE_PAGE, { slug: 'with-document', title: 't', format: 'MARKDOWN', content: markdown });
  assert.ok(page.data.savePage.html.includes(link));
  const announcement = await gql(
    'mutation ($c: String!) { saveAnnouncement(title: "有文件", content: $c) { id html } }',
    { c: markdown },
  );
  assert.ok(announcement.data.saveAnnouncement.html.includes(link));

  const download = await fetch(`${app.base}${url}`);
  assert.equal(download.status, 200);
  assert.equal(await download.text(), 'hello');

  await gql('mutation { deletePage(slug: "with-document") }');
  await gql('mutation ($id: ID!) { deleteAnnouncement(id: $id) }', { id: announcement.data.saveAnnouncement.id });
  await gql('mutation ($id: ID!) { deleteDocument(id: $id) }', { id });
});

test('each permission only allows its own operations', async () => {
  const OPERATIONS = {
    MANAGE_ANNOUNCEMENTS: ['mutation { saveAnnouncement(title: "t", content: "c") { id } }', 'mutation { deleteAnnouncement(id: "0") }'],
    MANAGE_ALBUMS: ['mutation { saveAlbum(name: "相簿") { id } }', 'mutation { deleteAlbum(id: "0") }', 'mutation { deletePhoto(id: "0") }'],
    MANAGE_DOCUMENTS: ['mutation { deleteDocument(id: "0") }', 'mutation { deleteDocuments(ids: ["0"]) }', 'mutation { setDocumentsCategory(ids: ["0"]) }'],
    MANAGE_PAGES: ['mutation { savePage(slug: "perm-test", title: "t", format: MARKDOWN, content: "c") { slug } }', 'mutation { deletePage(slug: "perm-test") }'],
    MANAGE_SITE_CONFIG: [SAVE_CONFIG_FROM_CURRENT, 'mutation { saveNavigation(input: { utility: [{}], main: [] }) { main { service } } }'],
    MANAGE_USERS: ['{ users { username } }', 'mutation { createUser(username: "perm.test", password: "perm-password-123", permissions: []) { username } }', 'mutation { setUserPermissions(username: "nobody.here", permissions: []) { username } }'],
  };
  assert.deepEqual(Object.keys(OPERATIONS), ALL_PERMISSIONS);

  const code = async (query, headers) => (await gql(query, {}, headers)).errors?.[0].extensions.code;
  for (const permission of ALL_PERMISSIONS) {
    const headers = await loginWith(`only.${permission.toLowerCase().replaceAll('_', '-')}`, [permission]);
    for (const [owner, queries] of Object.entries(OPERATIONS)) {
      for (const query of queries) {
        const result = await code(query, headers);
        if (owner === permission) assert.notEqual(result, 'FORBIDDEN', `${permission} should allow ${query}`);
        else assert.equal(result, 'FORBIDDEN', `${permission} should not allow ${query}`);
      }
    }
  }

  const none = await loginWith('no.permissions', []);
  assert.equal(await code('mutation { saveAlbum(name: "x") { id } }', none), 'FORBIDDEN');
  assert.equal((await gql('{ me { permissions } }', {}, none)).data.me.permissions.length, 0);
  assert.equal(await code('{ users { username } }', {}), 'UNAUTHENTICATED');
  assert.equal(await code('mutation { saveAlbum(name: "x") { id } }', {}), 'UNAUTHENTICATED');

  await app.db.prepare("DELETE FROM albums WHERE name = '相簿'").run();
  await app.db.prepare("DELETE FROM announcements WHERE title = 't' AND content = 'c'").run();
  await app.db.prepare("DELETE FROM users WHERE username = 'perm.test'").run();
});

test('content images need the announcement, page or site config permission', async () => {
  const QUERY = 'mutation ($file: File!) { uploadContentImage(file: $file) { url } }';
  const upload_ = async (headers) => uploadJson(QUERY, {}, PNG, 'a.png', headers);
  assert.ok((await upload_(await loginWith('images.announcements', ['MANAGE_ANNOUNCEMENTS']))).data);
  assert.ok((await upload_(await loginWith('images.pages', ['MANAGE_PAGES']))).data);
  assert.ok((await upload_(await loginWith('images.site', ['MANAGE_SITE_CONFIG']))).data);
  assert.equal((await upload_(await loginWith('images.albums', ['MANAGE_ALBUMS']))).errors[0].extensions.code, 'FORBIDDEN');
});

test('accounts that cannot upload are refused before the body is read', async () => {
  const QUERY = 'mutation ($file: File!) { uploadContentImage(file: $file) { url } }';
  const refused = await upload(QUERY, {}, PNG, 'a.png', await loginWith('no.uploads', ['MANAGE_USERS']));
  assert.equal(refused.status, 403);
});

test('announcement views are only skipped for people who can manage announcements', async () => {
  const VIEW = 'mutation ($id: ID!) { recordAnnouncementView(id: $id) }';
  const { id } = (await gql('mutation { saveAnnouncement(title: "人次", content: "c") { id } }')).data.saveAnnouncement;
  const other = await loginWith('views.albums', ['MANAGE_ALBUMS']);
  assert.equal((await gql(VIEW, { id }, other)).data.recordAnnouncementView, 1);
  assert.equal((await gql(VIEW, { id })).data.recordAnnouncementView, 1);

  const scheduled = (await gql('mutation { saveAnnouncement(title: "排程", content: "c", publishedAt: "2999-01-01T00:00:00Z") { id } }')).data.saveAnnouncement;
  assert.equal((await gql(VIEW, { id: scheduled.id }, other)).data.recordAnnouncementView, null);

  await gql('mutation ($id: ID!) { deleteAnnouncement(id: $id) }', { id });
  await gql('mutation ($id: ID!) { deleteAnnouncement(id: $id) }', { id: scheduled.id });
});

test('permission changes apply to existing sessions, and nobody can change their own', async () => {
  const headers = await loginWith('second.admin', ALL_PERMISSIONS);
  assert.ok((await gql('{ users { username } }', {}, headers)).data.users);

  const changed = await gql(SET_PERMISSIONS, { u: 'second.admin', r: ['MANAGE_PAGES'] });
  assert.deepEqual(changed.data.setUserPermissions.permissions, ['MANAGE_PAGES']);
  assert.equal((await gql('{ users { username } }', {}, headers)).errors[0].extensions.code, 'FORBIDDEN');

  assert.match((await gql(SET_PERMISSIONS, { u: USER.username, r: [] })).errors[0].message, /自己/);
  assert.match((await gql(SET_PERMISSIONS, { u: 'nobody.here', r: [] })).errors[0].message, /找不到/);
});

test('two people removing each other from user management at once leave one who can manage users', async () => {
  await saveUser(app.db, 'race.one', PASSWORD);
  await saveUser(app.db, 'race.two', PASSWORD);
  const one = await login('race.one', PASSWORD);
  const two = await login('race.two', PASSWORD);
  await Promise.all([
    gql(SET_PERMISSIONS, { u: 'race.two', r: [] }, one.headers),
    gql(SET_PERMISSIONS, { u: 'race.one', r: [] }, two.headers),
  ]);
  const users = await app.db.prepare("SELECT permissions FROM users WHERE username LIKE 'race.%'").all();
  assert.equal(users.filter((user) => user.permissions.includes('MANAGE_USERS')).length, 1);
});

test('accounts from before permissions keep full access', async () => {
  const database = await createDatabase();
  try {
    await (await openDb(database.url)).close();
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    await client.query('ALTER TABLE users DROP COLUMN permissions');
    await client.query("INSERT INTO users (username, password_hash) VALUES ('older', 'h')");
    await client.end();

    const db = await openDb(database.url);
    assert.deepEqual((await db.prepare('SELECT permissions FROM users').get()).permissions, ALL_PERMISSIONS);
    await db.close();
  } finally {
    await dropDatabase(database.name);
  }
});

test('drafts, empty albums and page source need the matching permission, not just a login', async () => {
  const draft = (await gql('mutation { saveAnnouncement(title: "未來的公告", content: "c", publishedAt: "2999-01-01T00:00:00Z") { id } }')).data.saveAnnouncement;
  const album = await newAlbum('空相簿');
  await gql(SAVE_PAGE, { slug: 'source-test', title: 't', format: 'MARKDOWN', content: '原文' });
  const DRAFT = 'query ($id: ID!) { announcement(id: $id) { id } }';
  const DRAFTS = '{ announcements(search: "未來的公告") { id } }';
  const ALBUMS = '{ albums(search: "空相簿") { id } }';
  const SOURCE = '{ page(slug: "source-test") { source } }';

  const none = await loginWith('reads.none', ['MANAGE_DOCUMENTS']);
  assert.equal((await gql(DRAFT, { id: draft.id }, none)).data.announcement, null);
  assert.equal((await gql(DRAFTS, {}, none)).data.announcements.length, 0);
  assert.equal((await gql(ALBUMS, {}, none)).data.albums.length, 0);
  assert.equal((await gql(SOURCE, {}, none)).errors[0].extensions.code, 'FORBIDDEN');

  assert.equal((await gql(DRAFT, { id: draft.id }, await loginWith('reads.news', ['MANAGE_ANNOUNCEMENTS']))).data.announcement.id, draft.id);
  assert.equal((await gql(ALBUMS, {}, await loginWith('reads.albums', ['MANAGE_ALBUMS']))).data.albums.length, 1);
  assert.equal((await gql(SOURCE, {}, await loginWith('reads.pages', ['MANAGE_PAGES']))).data.page.source, '原文');

  await gql('mutation ($id: ID!) { deleteAnnouncement(id: $id) }', { id: draft.id });
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
  await gql('mutation { deletePage(slug: "source-test") }');
});

test('changing a password needs the current one and signs out other devices', async () => {
  await saveUser(app.db, 'pw.changer', PASSWORD);
  const here = await login('pw.changer', PASSWORD);
  const elsewhere = await login('pw.changer', PASSWORD);
  const NEW = 'brand-new-password-1';

  assert.equal((await gql(CHANGE_PASSWORD, { c: PASSWORD, n: NEW }, {})).errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.match((await gql(CHANGE_PASSWORD, { c: 'wrong-password-000', n: NEW }, here.headers)).errors[0].message, /不正確/);
  assert.match((await gql(CHANGE_PASSWORD, { c: PASSWORD, n: 'short' }, here.headers)).errors[0].message, /12/);
  assert.ok((await login('pw.changer', PASSWORD)).user, 'rejected attempts keep the old password');

  const changed = await post(app.base, CHANGE_PASSWORD, { c: PASSWORD, n: NEW }, here.headers);
  assert.equal((await changed.json()).data.changePassword, true);
  const renewed = { Cookie: changed.headers.get('set-cookie').split(';')[0] };
  assert.notEqual(renewed.Cookie, here.headers.Cookie);
  assert.equal((await gql('{ me { username } }', {}, renewed)).data.me.username, 'pw.changer');
  assert.equal((await gql('{ me { username } }', {}, here.headers)).data.me, null, 'the old token no longer works');
  assert.equal((await gql('{ me { username } }', {}, elsewhere.headers)).data.me, null);
  assert.equal((await login('pw.changer', PASSWORD)).user, undefined);
  assert.ok((await login('pw.changer', NEW)).user);
});

test('guessing the current password is rate limited', async () => {
  await saveUser(app.db, 'pw.guesser', PASSWORD);
  const { headers } = await login('pw.guesser', PASSWORD);
  const NEW = 'brand-new-password-1';
  for (let i = 0; i < 10; i += 1) {
    assert.match((await gql(CHANGE_PASSWORD, { c: 'wrong-password-000', n: NEW }, headers)).errors[0].message, /不正確/);
  }
  assert.equal((await gql(CHANGE_PASSWORD, { c: PASSWORD, n: NEW }, headers)).errors[0].extensions.code, 'TOO_MANY_REQUESTS');
});

test('user managers can disable and re-enable other accounts', async () => {
  const SET_DISABLED = 'mutation ($u: String!, $d: Boolean!) { setUserDisabled(username: $u, disabled: $d) { username disabled permissions } }';
  const victim = await loginWith('to.disable', ['MANAGE_PAGES']);
  assert.equal((await gql(SET_DISABLED, { u: USER.username, d: true }, victim)).errors[0].extensions.code, 'FORBIDDEN');
  assert.match((await gql(SET_DISABLED, { u: USER.username, d: true })).errors[0].message, /自己/);
  assert.match((await gql(SET_DISABLED, { u: 'nobody.here', d: true })).errors[0].message, /找不到/);

  // 停用：立刻登出，不能再登入；密碼錯誤時的訊息和一般失敗相同
  const disabled = (await gql(SET_DISABLED, { u: 'to.disable', d: true })).data.setUserDisabled;
  assert.deepEqual(disabled, { username: 'to.disable', disabled: true, permissions: ['MANAGE_PAGES'] });
  assert.equal((await gql('{ me { username } }', {}, victim)).data.me, null);
  const refused = await login('to.disable', PASSWORD);
  assert.equal(refused.errors[0].extensions.code, 'ACCOUNT_DISABLED');
  assert.equal(refused.setCookie, null);
  assert.equal((await login('to.disable', 'wrong-password-000')).errors[0].extensions.code, 'BAD_CREDENTIALS');
  const listed = (await gql('{ users { username disabled } }')).data.users;
  assert.equal(listed.find((u) => u.username === 'to.disable').disabled, true);

  // 再啟用：權限保留，可以登入
  assert.equal((await gql(SET_DISABLED, { u: 'to.disable', d: false })).data.setUserDisabled.disabled, false);
  const again = await login('to.disable', PASSWORD);
  assert.deepEqual((await gql('{ me { permissions } }', {}, again.headers)).data.me.permissions, ['MANAGE_PAGES']);

  // CLI 重設密碼也會重新啟用，作為找回帳號的方法
  await gql(SET_DISABLED, { u: 'to.disable', d: true });
  await saveUser(app.db, 'to.disable', PASSWORD);
  assert.ok((await login('to.disable', PASSWORD)).user);
  await gql(DELETE_USER, { u: 'to.disable' });
});

test('user managers can set a new password for another account, which signs them out', async () => {
  const SET = 'mutation ($u: String!, $p: String!) { setUserPassword(username: $u, password: $p) { username } }';
  await gql('mutation { createUser(username: "forgot.one", password: "forgot-password-1", permissions: []) { username } }');
  const before = (await login('forgot.one', 'forgot-password-1')).headers;

  assert.equal((await gql(SET, { u: USER.username, p: 'whatever-password-1' })).errors[0].message, '請用「更改密碼」改自己的密碼');
  assert.match((await gql(SET, { u: 'forgot.one', p: 'short' })).errors[0].message, /密碼/);
  assert.equal((await gql(SET, { u: 'nobody.here', p: 'reset-password-123' })).errors[0].message, '找不到帳號「nobody.here」');
  assert.equal((await gql(SET, { u: 'forgot.one', p: 'reset-password-123' }, before)).errors[0].extensions.code, 'FORBIDDEN');

  assert.equal((await gql(SET, { u: 'forgot.one', p: 'reset-password-123' })).errors, undefined);
  assert.equal((await gql('{ me { username } }', {}, before)).data.me, null); // 被登出
  assert.ok((await login('forgot.one', 'forgot-password-1')).errors);
  assert.equal((await login('forgot.one', 'reset-password-123')).user.username, 'forgot.one');
});

test('behind a trusted reverse proxy, login limits are per visitor IP, not shared through the proxy', async (t) => {
  const site = await start({ trustProxy: 1 });
  t.after(() => site.stop());
  await saveUser(site.db, 'proxied', PASSWORD);
  const LOGIN = 'mutation ($u: String!, $p: String!) { login(username: $u, password: $p) { username } }';
  const attempt = async (ip, password) => (await post(site.base, LOGIN, { u: 'proxied', p: password }, { 'X-Forwarded-For': ip })).json();
  for (let i = 0; i < 10; i += 1) assert.equal((await attempt('198.51.100.1', 'wrong-password-000')).errors[0].extensions.code, 'BAD_CREDENTIALS');
  assert.equal((await attempt('198.51.100.1', PASSWORD)).errors[0].extensions.code, 'TOO_MANY_REQUESTS');
  // 同一個代理後面的另一位訪客不受影響；訪客自己在前面加的假位址不算
  assert.equal((await attempt('6.6.6.6, 198.51.100.2', PASSWORD)).data.login.username, 'proxied');
  assert.equal((await attempt('198.51.100.1, 198.51.100.3', PASSWORD)).data.login.username, 'proxied');
});
