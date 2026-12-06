import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { gql, uploadJson, SAVE_PAGE } from './helpers.js';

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
