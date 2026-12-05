import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import pg from 'pg';
import { openDb } from '../src/db/index.js';
import {
  createDatabase, dropDatabase, app, gql, uploadJson, newAlbum, SAVE_PAGE, SAVE_ANNOUNCEMENT, SAVE_ALBUM,
} from './helpers.js';

test('new albums default to today in Taiwan, and editing keeps the event date', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(Date.now());
  const QUERY = 'query ($id: ID!) { album(id: $id) { eventDate } }';
  const album = await newAlbum('今天的活動');
  assert.equal((await gql(QUERY, { id: album.id })).data.album.eventDate, today);

  await gql(SAVE_ALBUM, { id: album.id, name: '改過的名稱', eventDate: '2020-01-02' });
  await gql(SAVE_ALBUM, { id: album.id, name: '再改一次' });
  assert.equal((await gql(QUERY, { id: album.id })).data.album.eventDate, '2020-01-02');
  await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
});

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

test('daily visits are counted without logging in', async () => {
  const before = (await gql('{ todayVisits }', {}, {})).data.todayVisits;
  assert.equal((await gql('mutation { recordVisit }', {}, {})).data.recordVisit, before + 1);
  assert.equal((await gql('mutation { recordVisit }', {}, {})).data.recordVisit, before + 2);
  assert.equal((await gql('{ todayVisits }', {}, {})).data.todayVisits, before + 2);
});

test('inline HTML pages are sanitized but keep allowed embeds', async () => {
  const content = `<h1 class="x">標題</h1><script>alert(1)</script><img src="a.png" alt="圖" onerror="alert(1)">
    <a href="javascript:alert(1)">x</a>
    <iframe src="https://www.youtube.com/embed/abc" title="影片"></iframe>
    <iframe src="https://forms.example/x"></iframe>
    <iframe src="http://evil.example/x"></iframe>
    <iframe src="/graphql"></iframe>`;
  const { data, errors } = await gql(SAVE_PAGE, { slug: 'about', title: '簡介', content, format: 'HTML' });
  assert.equal(errors, undefined);
  const { html, source } = data.savePage;
  assert.ok(html.includes('<h1 class="x">標題</h1>'));
  assert.ok(html.includes('https://www.youtube.com/embed/abc'));
  assert.ok(html.includes('https://forms.example/x'));
  for (const bad of ['<script', 'onerror', 'javascript:', 'evil.example', '/graphql', '<iframe></iframe>']) {
    assert.ok(!html.includes(bad), `html should not contain ${bad}`);
  }
  assert.equal(source, content);
});

test('pages accept .md and .html uploads and overwrite by slug', async () => {
  const md = await uploadJson(SAVE_PAGE, { slug: 'services', title: '服務' }, '# 服務項目\n\n<script>x</script>', 'p.MD');
  assert.equal(md.data.savePage.format, 'MARKDOWN');
  assert.equal(md.data.savePage.title, '服務');
  assert.ok(md.data.savePage.html.includes('<h1>服務項目</h1>'));
  assert.ok(!md.data.savePage.html.includes('<script'));

  const html = await uploadJson(SAVE_PAGE, { slug: 'services', title: '服務' }, '<p>新內容</p>', 'p.html');
  assert.equal(html.data.savePage.format, 'HTML');

  const { data } = await gql('{ page(slug: "services") { html } pages { slug } }');
  assert.equal(data.page.html, '<p>新內容</p>');
  assert.equal(data.pages.filter((p) => p.slug === 'services').length, 1);
});

test('page source is only readable after login', async () => {
  const anonymous = await gql('{ page(slug: "services") { source } }', {}, {});
  assert.equal(anonymous.errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.ok((await gql('{ page(slug: "services") { html } }', {}, {})).data.page.html);
});

test('pages reject bad input', async () => {
  assert.match((await gql(SAVE_PAGE, { slug: 'a', title: 't' })).errors[0].message, /擇一/);
  assert.match((await gql(SAVE_PAGE, { slug: 'a', title: 't', content: 'x' })).errors[0].message, /format/);
  assert.match((await gql(SAVE_PAGE, { slug: '../x', title: 't', content: 'x', format: 'HTML' })).errors[0].message, /slug/);
  assert.match((await uploadJson(SAVE_PAGE, { slug: 'a', title: 't' }, 'x', 'p.exe')).errors[0].message, /\.md/);
});
