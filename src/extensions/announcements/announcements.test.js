import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import {
  createDatabase, dropDatabase, app, gql, SAVE_ANNOUNCEMENT, start, auth, USER, login, SET_EXTENSION, siteClient,
} from '../../../test/helpers.js';
import { openDb } from '../../db/index.js';

test('announcements have the expected columns', async () => {
  const columns = await app.db.prepare(`
    SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'announcements' ORDER BY ordinal_position
  `).all();
  assert.deepEqual(columns.map((c) => c.columnName), [
    'id', 'title', 'content', 'created_at', 'modified_at', 'published_at', 'unit', 'views', 'deadline', 'contact_person', 'extension',
  ]);
  assert.equal(columns[2].dataType, 'text');
  assert.equal(columns[3].dataType, 'timestamp with time zone');
  assert.equal(columns[4].dataType, 'timestamp with time zone');
  assert.equal(columns[5].dataType, 'timestamp with time zone');
});

test('old announcements table is upgraded without losing data', async () => {
  const database = await createDatabase();
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`
    CREATE TABLE announcements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT announcements_title_check CHECK (title ~ '\\S' AND char_length(title) <= 200),
      CONSTRAINT announcements_text_check CHECK (octet_length(text) <= 2097152)
    );
    INSERT INTO announcements (title, text, created_at) VALUES ('舊公告', '舊內容', '2020-01-02T03:04:05Z');
  `);
  await client.end();

  try {
    // 開兩次，確認重複套用 schema 不會出錯
    await (await openDb(database.url)).close();
    const db = await openDb(database.url);
    try {
      const row = await db.prepare('SELECT * FROM announcements').get();
      assert.equal(row.content, '舊內容');
      assert.equal(row.text, undefined);
      assert.equal(row.modifiedAt, row.createdAt);
      assert.equal(row.createdAt, '2020-01-02T03:04:05.000Z');
      assert.equal(row.publishedAt, row.createdAt);
      // 約束改名後仍然有效，modified_at 有預設值
      const added = await db.prepare("INSERT INTO announcements (title, content) VALUES ('  新  ', 'c') RETURNING *").get();
      assert.ok(added.modifiedAt);
      assert.equal(added.title, '新', 'the trim trigger survives applying the schema twice');
      await assert.rejects(
        db.prepare('INSERT INTO announcements (title, content) VALUES ($1, $2)').run('t', 'x'.repeat(2097153)),
        /2 MB/,
      );
    } finally {
      await db.close();
    }
  } finally {
    await dropDatabase(database.name);
  }
});

test('announcement CRUD, ordering and paging', async () => {
  const older = (await gql(SAVE_ANNOUNCEMENT, { title: '  舊  ', content: 'a' })).data.saveAnnouncement;
  assert.equal(older.title, '舊');
  assert.match(older.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(older.modifiedAt, older.createdAt, 'a new announcement starts unmodified');
  const newer = (await gql(SAVE_ANNOUNCEMENT, { title: '新', content: 'b' })).data.saveAnnouncement;

  assert.deepEqual((await gql('{ announcements(limit: 1) { id } }')).data.announcements, [{ id: newer.id }]);

  const updated = (await gql(SAVE_ANNOUNCEMENT, { id: older.id, title: '改', content: 'c' })).data.saveAnnouncement;
  assert.equal(updated.title, '改');
  assert.equal(updated.content, 'c');
  assert.equal(updated.createdAt, older.createdAt, 'editing must keep created_at');
  assert.ok(updated.modifiedAt > older.modifiedAt, 'editing must update modified_at');

  assert.match((await gql(SAVE_ANNOUNCEMENT, { id: '99999', title: 'x', content: 'y' })).errors[0].message, /找不到/);
  // 長度以去除頭尾空白後計算
  const paddedResult = await gql(SAVE_ANNOUNCEMENT, { id: older.id, title: ` ${'長'.repeat(200)}
`, content: 'c' });
  const padded = paddedResult.data.saveAnnouncement;
  assert.equal(padded.title, '長'.repeat(200));
  assert.match((await gql(SAVE_ANNOUNCEMENT, { id: older.id, title: '長'.repeat(201), content: 'c' })).errors[0].message, /200/);
  assert.equal((await gql(`mutation { deleteAnnouncement(id: ${newer.id}) }`)).data.deleteAnnouncement, true);
  assert.equal((await gql(`mutation { deleteAnnouncement(id: ${newer.id}) }`)).data.deleteAnnouncement, false);
  await gql(`mutation { deleteAnnouncement(id: ${older.id}) }`);
});

test('announcements render Markdown and pictures, and drop raw HTML', async () => {
  const content = [
    '# 標題',
    '',
    '**粗體** [連結](https://example.com)',
    '',
    '![合照](https://example.com/a.jpg)',
    '![本站](/files/x.png)',
    '',
    '<script>alert(1)</script>',
    '',
    '<iframe src="https://www.youtube.com/embed/abc"></iframe>',
    '',
    '行內 <b onclick="alert(1)">文字</b>',
    '',
    '[壞連結](javascript:alert(1))',
    '![壞圖](javascript:alert(1))',
    '![壞圖](data:image/svg+xml;base64,AAAA)',
  ].join('\n');
  const { data } = await gql(SAVE_ANNOUNCEMENT, { title: 't', content });
  const { html, content: stored, id } = data.saveAnnouncement;

  assert.equal(stored, content);
  assert.ok(html.includes('<h1>標題</h1>'));
  assert.ok(html.includes('<strong>粗體</strong>'));
  assert.ok(html.includes('<a href="https://example.com">連結</a>'));
  assert.ok(html.includes('<img src="https://example.com/a.jpg" alt="合照"'));
  assert.ok(html.includes('<img src="/files/x.png" alt="本站"'));
  assert.ok(html.includes('文字'));
  for (const bad of ['<script', '<iframe', '<b ', '<b>', 'onclick', 'javascript:', 'data:image']) {
    assert.ok(!html.includes(bad), `html should not contain ${bad}: ${html}`);
  }
  await gql(`mutation { deleteAnnouncement(id: ${id}) }`);
});

test('announcements store the school announcement fields', async () => {
  const SAVE = `mutation ($id: ID, $title: String!, $content: String!, $unit: String, $deadline: String, $contactPerson: String, $extension: String) {
    saveAnnouncement(id: $id, title: $title, content: $content, unit: $unit, deadline: $deadline, contactPerson: $contactPerson, extension: $extension) {
      id html unit views deadline contactPerson extension
    }
  }`;
  const content = '本校師資培育中心專案行政助理甄選--公告錄取結果\n正　取：洪○全\n備　取：施○宜';
  const { saveAnnouncement: saved } = (await gql(SAVE, {
    title: '📣公告錄取結果', content, unit: ' 師資培育中心 ', deadline: '2026-11-10', contactPerson: '巫孟橙', extension: '1135',
  })).data;
  assert.equal(saved.unit, '師資培育中心');
  assert.equal(saved.deadline, '2026-11-10');
  assert.equal(saved.contactPerson, '巫孟橙');
  assert.equal(saved.extension, '1135');
  assert.equal(saved.views, 0);
  assert.match(saved.html, /正　取：洪○全<br\s*\/?>\s*備　取：施○宜/, 'a single newline stays a line break');

  const VIEW = 'mutation ($id: ID!) { recordAnnouncementView(id: $id) }';
  assert.equal((await gql(VIEW, { id: saved.id }, {})).data.recordAnnouncementView, 1);
  assert.equal((await gql(VIEW, { id: saved.id }, {})).data.recordAnnouncementView, 2);
  assert.equal((await gql(VIEW, { id: saved.id })).data.recordAnnouncementView, 2, 'admins are not counted');
  assert.equal((await gql(VIEW, { id: '99999' }, {})).data.recordAnnouncementView, null);

  const edited = (await gql(SAVE, { id: saved.id, title: 't', content: 'c' })).data.saveAnnouncement;
  assert.equal(edited.views, 2, 'editing keeps the view count');
  assert.equal(edited.deadline, '2026-11-10', 'omitted fields stay as they were');
  assert.equal(edited.unit, '師資培育中心');
  const cleared = (await gql(SAVE, { id: saved.id, title: 't', content: 'c', deadline: null, unit: '' })).data.saveAnnouncement;
  assert.equal(cleared.deadline, null, 'an explicit null clears the deadline');
  assert.equal(cleared.unit, '');
  assert.equal(cleared.contactPerson, '巫孟橙');

  assert.match((await gql(SAVE, { title: 't', content: 'c', deadline: 'x' })).errors[0].message, /時間格式/);
  assert.match((await gql(SAVE, { title: 't', content: 'c', unit: 'x'.repeat(101) })).errors[0].message, /公告單位/);
  await gql('mutation ($id: ID!) { deleteAnnouncement(id: $id) }', { id: saved.id });
});

test('scheduled announcements do not count or reveal views to visitors', async () => {
  const future = new Date(Date.now() + 86400000).toISOString();
  const { id } = (await gql(`mutation { saveAnnouncement(title: "未來", content: "c", publishedAt: "${future}") { id } }`)).data.saveAnnouncement;
  const VIEW = 'mutation ($id: ID!) { recordAnnouncementView(id: $id) }';
  assert.equal((await gql(VIEW, { id }, {})).data.recordAnnouncementView, null);
  assert.equal((await gql(VIEW, { id })).data.recordAnnouncementView, 0);
  await gql('mutation ($id: ID!) { deleteAnnouncement(id: $id) }', { id });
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
