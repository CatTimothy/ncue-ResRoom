import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  USER, PNG, start, gql, login, SAVE_PAGE, SAVE_ANNOUNCEMENT, UPLOAD_PHOTO, SAVE_ALBUM, UPLOAD_DOCUMENT,
  CONFIG_FIELDS, SAVE_CONFIG, NO_COLORS, CONFIG, NAVIGATION, slugsOf, siteClient, unzip, until,
} from './helpers.js';

test('the static site download contains public content as linked HTML files', async () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'resroom-public-'));
  mkdirSync(join(publicDir, 'assets'));
  writeFileSync(join(publicDir, 'index.html'), '<link rel="stylesheet" crossorigin href="/assets/index-abc.css">');
  writeFileSync(join(publicDir, 'assets', 'index-abc.css'), 'body{font-family:x;src:url(/assets/font-1.woff2)}');
  writeFileSync(join(publicDir, 'assets', 'font-1.woff2'), 'font');
  for (const name of ['logo.webp', 'favicon.png', 'campus.jpg']) writeFileSync(join(publicDir, name), name);
  const site = await start({ publicDir });
  try {
    const headers = (await login(USER.username, USER.password, site.base)).headers;
    const client = siteClient(site, headers);
    assert.equal((await fetch(`${site.base}/static-site`)).status, 401);

    await client.gql(SAVE_PAGE, { slug: 'about', title: '簡介', content: '[公告](/announcements) ![地圖](/files/display/00000000-0000-0000-0000-000000000000.webp)', format: 'MARKDOWN', root: true });
    await client.gql(SAVE_PAGE, { slug: 'extra', title: '其他 & 更多', content: '<p>x</p>', format: 'HTML' });
    const published = (await client.gql(SAVE_ANNOUNCEMENT, { title: '已發布<公告>', content: '內容' })).data.saveAnnouncement;
    const scheduled = (await client.gql(
      'mutation { saveAnnouncement(title: "未來的公告", content: "x", publishedAt: "2999-01-01T00:00:00Z") { id } }',
    )).data.saveAnnouncement;
    const album = (await client.gql(SAVE_ALBUM, { name: '110(1)參訪' })).data.saveAlbum;
    const photo = (await client.upload(UPLOAD_PHOTO, { alt: '合照', albumId: album.id }, PNG, 'a.png')).data.uploadPhoto;
    const empty = (await client.gql(SAVE_ALBUM, { name: '空相簿' })).data.saveAlbum;
    const document = (await client.upload(UPLOAD_DOCUMENT, { title: '申請表' }, 'document body', '申請表.pdf')).data.uploadDocument;

    const res = await fetch(`${site.base}/static-site`, { headers });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="static-site-\d{4}-\d{2}-\d{2}\.zip"$/);
    const zip = Buffer.from(await res.arrayBuffer());
    assert.equal(zip.length, Number(res.headers.get('content-length')));
    const files = unzip(zip);
    const text = (name) => files.get(name)?.toString('utf8');

    assert.ok(files.has(`announcements/${published.id}/index.html`));
    assert.ok(!files.has(`announcements/${scheduled.id}/index.html`));
    assert.ok(!text('announcements/index.html').includes('未來的公告'));
    assert.ok(text('announcements/index.html').includes('已發布&#60;公告&#62;'));
    assert.ok(files.has(`photos/${album.id}/index.html`));
    assert.ok(!files.has(`photos/${empty.id}/index.html`));
    assert.deepEqual(files.get(photo.url.slice(1)).subarray(0, 4).toString('latin1'), 'RIFF'); // 壓縮版是 WebP
    assert.ok(!files.has(photo.originalUrl.slice(1)));
    assert.equal(text(document.url.slice(1)), 'document body');
    assert.match(text('documents/index.html'), new RegExp(`href="../${document.url.slice(1)}" download="申請表.pdf"`));

    // 網址都是相對路徑，直接開啟檔案也能瀏覽
    const about = text('about/index.html');
    assert.match(about, /href="..\/announcements\/index.html"/);
    assert.match(about, /href="..\/assets\/index-abc.css"/);
    assert.match(about, /src="..\/logo.webp"/);
    assert.match(about, /src="..\/site.js"/);
    assert.ok(text('pages/extra/index.html').includes('<title>其他 &#38; 更多｜'));
    assert.match(text('pages/extra/index.html'), /href="..\/..\/announcements\/index.html"/);
    assert.match(text('index.html'), /href="announcements\/index.html"/);
    assert.equal(text('assets/index-abc.css'), 'body{font-family:x;src:url(./font-1.woff2)}');
    assert.equal(text('assets/font-1.woff2'), 'font');
    assert.equal(text('logo.webp'), 'logo.webp');
    assert.ok(files.has('site.js'));
  } finally {
    await site.stop();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('pages go under /pages or at the top level, join the main menu when created and can change their URL', async () => {
  const PAGE = '{ page(slug: "url-test") { slug root path createdAt updatedAt } }';
  const mainSlugs = async () => slugsOf((await gql(NAVIGATION)).data.navigation.main);

  // 網站功能用掉的網址只有放在第一層時不行
  const { errors } = await gql(SAVE_PAGE, { slug: 'photos', title: '照片', content: 'x', format: 'MARKDOWN', root: true });
  assert.match(errors[0].message, /網址「\/photos」已經用於網站功能/);
  assert.equal((await gql('{ page(slug: "photos") { slug } }')).data.page, null);

  await gql(SAVE_PAGE, { slug: 'url-test', title: '網址', content: 'x', format: 'MARKDOWN' });
  const created = (await gql(PAGE)).data.page;
  assert.deepEqual([created.root, created.path], [false, '/pages/url-test']);
  assert.equal(created.createdAt, created.updatedAt);
  assert.equal((await mainSlugs()).at(-1), 'url-test', 'a new page is added to the end of the main menu');

  // 再存一次是覆蓋，不會重複加進選單；建立時間不變
  await gql(SAVE_PAGE, { slug: 'url-test', title: '網址', content: 'y', format: 'MARKDOWN', root: true });
  const saved = (await gql(PAGE)).data.page;
  assert.deepEqual([saved.root, saved.path, saved.createdAt], [true, '/url-test', created.createdAt]);
  assert.equal((await mainSlugs()).filter((slug) => slug === 'url-test').length, 1);

  // 修改網址：選單跟著改
  await gql(SAVE_PAGE, { slug: 'url-test-2', previousSlug: 'url-test', title: '網址', content: 'y', format: 'MARKDOWN' });
  assert.equal((await gql(PAGE)).data.page, null);
  assert.equal((await gql('{ page(slug: "url-test-2") { path } }')).data.page.path, '/pages/url-test-2');
  assert.ok((await mainSlugs()).includes('url-test-2'));
  assert.ok(!(await mainSlugs()).includes('url-test'));

  // 改成已經有頁面的網址會被拒絕
  await gql(SAVE_PAGE, { slug: 'url-test-3', title: '另一頁', content: 'z', format: 'MARKDOWN' });
  const taken = await gql(SAVE_PAGE, { slug: 'url-test-3', previousSlug: 'url-test-2', title: '網址', content: 'y', format: 'MARKDOWN' });
  assert.equal(taken.errors[0].message, '這個網址已經有頁面了，請換一個');

  for (const slug of ['url-test-2', 'url-test-3']) await gql('mutation ($s: String!) { deletePage(slug: $s) }', { s: slug });
});

test('pages work without JavaScript: the server puts pre-rendered content in <noscript> and refreshes it after changes', async () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'resroom-public-'));
  writeFileSync(join(publicDir, 'index.html'), '<html lang="zh-Hant-TW"><head><title>網站</title></head><body><div id="app"></div></body></html>');
  const site = await start({ publicDir });
  try {
    const headers = (await login(USER.username, USER.password, site.base)).headers;
    const client = siteClient(site, headers);
    const page = async (path) => (await fetch(site.base + path)).text();
    const noscriptOf = (text) => /<noscript>([\s\S]*?)<\/noscript><div id="app">/.exec(text)?.[1];

    // 啟動時就產生好
    const home = await page('/');
    assert.match(home, /<title>示範學校資源教室<\/title>/);
    assert.ok(noscriptOf(home).includes('class="hero"'));
    assert.ok(!noscriptOf(home).includes('menu-toggle'), 'no buttons that need JavaScript');
    assert.ok(noscriptOf(home).includes('site-header__menus site-header__menus--static'));

    // 修改內容後自動重新產生
    await client.gql(SAVE_PAGE, { slug: 'no-js', title: '不用 JS 的頁面', content: '一段 **內容** $& $1', format: 'MARKDOWN', root: true });
    const album = (await client.gql(SAVE_ALBUM, { name: '活動' })).data.saveAlbum;
    const photo = (await client.upload(UPLOAD_PHOTO, { alt: '合照', albumId: album.id }, PNG, 'a.png')).data.uploadPhoto;
    await until(async () => (await page('/no-js')).includes('<strong>內容</strong>'));
    const noJs = await page('/no-js');
    assert.match(noJs, /<title>不用 JS 的頁面｜示範學校資源教室<\/title>/);
    assert.ok(noscriptOf(noJs).includes('$&amp; $1') || noscriptOf(noJs).includes('$& $1'), 'replacement patterns stay as text');
    assert.match(noscriptOf(noJs), /<a href="\/no-js" class="is-current" aria-current="page">不用 JS 的頁面<\/a>/, 'the new page is in the menu');
    await until(async () => (await page(`/photos/${album.id}`)).includes(photo.url));
    assert.match(await page(`/photos/${album.id}`), new RegExp(`<a class="photo-grid__open" href="${photo.url}"`));

    // 不是公開頁面的網址：說明需要 JavaScript，標題不變
    const settings = await page('/settings');
    assert.match(settings, /<title>網站<\/title>/);
    assert.ok(noscriptOf(settings).includes('需要開啟 JavaScript'));

    // 網站設定的主題顏色
    const config = (await client.gql(`{ siteConfig { ${CONFIG_FIELDS} } }`)).data.siteConfig;
    await client.gql(SAVE_CONFIG, { input: { ...config, lightTheme: { ...NO_COLORS, primary: '#123456' } } });
    await until(async () => (await page('/')).includes('<noscript><style>:root { --primary: #123456; }</style></noscript></head>'));

    // 預約發布的公告到了時間會自動出現
    const publishAt = new Date(Date.now() + 1500).toISOString();
    await client.gql('mutation ($t: String!) { saveAnnouncement(title: "預約的公告", content: "x", publishedAt: $t) { id } }', { t: publishAt });
    await new Promise((resolve) => { setTimeout(resolve, 1300); });
    assert.ok(!(await page('/announcements')).includes('預約的公告'), 'not public yet');
    await until(async () => (await page('/announcements')).includes('預約的公告'));
  } finally {
    await site.stop();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('search engines and AI tools get page metadata, structured data, a sitemap, robots.txt and llms.txt', async () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'resroom-public-'));
  writeFileSync(join(publicDir, 'index.html'), '<html lang="zh-Hant-TW"><head><meta name="description" content="通用的描述" /><title>網站</title></head><body><div id="app"></div></body></html>');
  const ORIGIN = 'https://resroom.example.edu.tw';
  const site = await start({ publicDir, siteUrl: `${ORIGIN}/` });
  try {
    const headers = (await login(USER.username, USER.password, site.base)).headers;
    const client = siteClient(site, headers);
    await client.gql(SAVE_PAGE, { slug: 'seo-page', title: '服務說明', content: '# 標題\n\n提供**課業輔導**與生活協助，歡迎同學申請。', format: 'MARKDOWN', root: true });
    const announcement = (await client.gql(SAVE_ANNOUNCEMENT, { title: '期末聚餐', content: '時間是 12 月 20 日中午，地點在資源教室。' })).data.saveAnnouncement;
    await client.gql(SAVE_PAGE, { slug: 'seo-links', title: '相關連結', content: '詳見[服務說明](/seo-page)與[教育部](https://www.edu.tw/)，或 <https://example.com/a>', format: 'MARKDOWN', root: true });
    const album = (await client.gql(SAVE_ALBUM, { name: '110(1)參訪', eventDate: '2021-10-01' })).data.saveAlbum;
    const photo = (await client.upload(UPLOAD_PHOTO, { alt: '合照', albumId: album.id }, PNG, 'a.png')).data.uploadPhoto;
    const document = (await client.upload(UPLOAD_DOCUMENT, { title: '申請表', category: '115學年度第一學期' }, 'x', 'a.pdf')).data.uploadDocument;
    await site.noscript.refresh();
    const text = async (path) => (await fetch(site.base + path)).text();
    const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

    // 每頁的描述、canonical、Open Graph；通用的描述被取代
    const page = await text('/seo-page');
    assert.ok(!page.includes('通用的描述'));
    assert.ok(page.includes('<meta name="description" content="標題 提供課業輔導與生活協助，歡迎同學申請。" />'));
    assert.ok(page.includes(`<link rel="canonical" href="${ORIGIN}/seo-page" />`));
    assert.ok(page.includes('<meta property="og:title" content="服務說明" />'));
    assert.ok(page.includes(`<meta property="og:url" content="${ORIGIN}/seo-page" />`));
    const pageData = jsonLd(page);
    assert.equal(pageData[0]['@type'], 'WebPage');
    assert.deepEqual(pageData[1].itemListElement.map((item) => item.item), [`${ORIGIN}/`, `${ORIGIN}/seo-page`]);

    // 公告是 NewsArticle
    const article = jsonLd(await text(`/announcements/${announcement.id}`))[0];
    assert.equal(article['@type'], 'NewsArticle');
    assert.equal(article.headline, '期末聚餐');
    assert.equal(new Date(article.datePublished).getTime(), new Date(announcement.publishedAt).getTime());
    assert.ok(article.description.includes('12 月 20 日'));

    // 相簿是 ImageGallery，首頁有 WebSite 與 Organization
    const gallery = jsonLd(await text(`/photos/${album.id}`))[0];
    assert.equal(gallery['@type'], 'ImageGallery');
    assert.deepEqual(gallery.image, [{ '@type': 'ImageObject', contentUrl: ORIGIN + photo.url, caption: '合照' }]);
    assert.deepEqual(jsonLd(await text('/')).map((item) => item['@type']), ['WebSite', 'Organization']);

    // 管理畫面不收錄
    assert.ok((await text('/settings')).includes('<meta name="robots" content="noindex" />'));

    const robots = await fetch(`${site.base}/robots.txt`);
    assert.equal(robots.headers.get('content-type'), 'text/plain; charset=utf-8');
    const robotsText = await robots.text();
    assert.ok(robotsText.includes('Disallow: /settings'));
    assert.ok(robotsText.includes('User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n'));
    assert.ok(robotsText.includes(`# Site summary: ${ORIGIN}/llms.txt\n# Full content: ${ORIGIN}/llms-full.txt\n`));
    assert.ok(robotsText.includes(`Sitemap: ${ORIGIN}/sitemap.xml`));

    // 網站設定可以改 Content-Signal；不表態的不列出，全部不表態時沒有這一行
    const saveSignals = async (signals) => {
      assert.ok((await client.gql(SAVE_CONFIG, { input: { ...CONFIG, siteTitle: '示範學校資源教室', ...signals } })).data);
      await site.noscript.refresh();
      return text('/robots.txt');
    };
    assert.match(await saveSignals({ signalAiInput: 'UNSET', signalAiTrain: 'NO' }), /^Content-Signal: search=yes, ai-train=no$/m);
    assert.doesNotMatch(await saveSignals({ signalSearch: 'UNSET', signalAiInput: 'UNSET', signalAiTrain: 'UNSET' }), /^Content-Signal:/m);

    // 阻擋 AI 爬蟲；預設不阻擋
    assert.ok(!robotsText.includes('GPTBot'));
    assert.match(await saveSignals({ blockAiCrawlers: true }), /^User-agent: GPTBot$(\nUser-agent: .+)*\nDisallow: \/$/m);

    // 不提供 llms.txt：網址是 404，robots.txt 與 <head> 也不提到
    assert.ok(page.includes('/llms.txt'));
    assert.ok(!(await saveSignals({ serveLlmsTxt: false })).includes('llms'));
    for (const path of ['/llms.txt', '/llms-full.txt']) assert.equal((await fetch(site.base + path)).status, 404);
    assert.ok(!(await text('/seo-page')).includes('/llms.txt'));
    await saveSignals({});

    const sitemap = await text('/sitemap.xml');
    for (const path of ['/', '/announcements', `/announcements/${announcement.id}`, '/photos', `/photos/${album.id}`, '/documents', '/seo-page']) {
      assert.ok(sitemap.includes(`<loc>${ORIGIN}${path}</loc>`), path);
    }
    assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}T[\d:.]+Z<\/lastmod>/);

    const llms = await text('/llms.txt');
    assert.ok(llms.startsWith('# 示範學校資源教室\n\n> '));
    assert.ok(llms.includes(`- [服務說明](${ORIGIN}/seo-page): 標題 提供課業輔導與生活協助，歡迎同學申請。`));
    assert.ok(llms.includes(`- [期末聚餐](${ORIGIN}/announcements/${announcement.id})`));
    assert.ok(llms.includes(`- [申請表](${ORIGIN}${document.url}): 115學年度第一學期，a.pdf`));
    const full = await text('/llms-full.txt');
    assert.ok(full.includes('## 服務說明') && full.includes('提供課業輔導與生活協助，歡迎同學申請。'));
    assert.ok(full.includes('時間是 12 月 20 日中午，地點在資源教室。'));
    // 內文的連結保留網址，站內連結補上網站的網址；描述不含網址
    assert.ok(full.includes(`詳見[服務說明](${ORIGIN}/seo-page)與[教育部](https://www.edu.tw/)，或 https://example.com/a`));
    assert.ok(llms.includes('詳見服務說明與教育部，或 https://example.com/a'));
  } finally {
    await site.stop();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('/favicon.png returns the icon set in site config, or the built-in one when none is set', async () => {
  const publicDir = mkdtempSync(join(tmpdir(), 'resroom-public-'));
  writeFileSync(join(publicDir, 'index.html'), '<html><head></head><body><div id="app"></div></body></html>');
  writeFileSync(join(publicDir, 'favicon.png'), 'built-in icon');
  const site = await start({ publicDir });
  try {
    const client = siteClient(site, (await login(USER.username, USER.password, site.base)).headers);
    const favicon = () => fetch(`${site.base}/favicon.png`);

    const builtIn = await favicon();
    assert.equal(builtIn.headers.get('content-type'), 'image/png');
    assert.equal(await builtIn.text(), 'built-in icon');

    const { url } = (await client.upload('mutation ($file: File!) { uploadContentImage(file: $file) { url } }', {}, PNG, 'icon.png')).data.uploadContentImage;
    const config = (await client.gql(`{ siteConfig { ${CONFIG_FIELDS} } }`)).data.siteConfig;
    await client.gql(SAVE_CONFIG, { input: { ...config, faviconUrl: url } });
    const custom = await favicon();
    assert.equal(custom.status, 200);
    assert.equal(custom.headers.get('content-type'), 'image/webp');
    assert.equal(custom.headers.get('cache-control'), 'no-cache', 'a changed icon shows up without waiting for the cache');
    const expected = Buffer.from(await (await fetch(site.base + url)).arrayBuffer());
    assert.deepEqual(Buffer.from(await custom.arrayBuffer()), expected);

    await client.gql(SAVE_CONFIG, { input: { ...config, faviconUrl: null } });
    assert.equal(await (await favicon()).text(), 'built-in icon');
  } finally {
    await site.stop();
    rmSync(publicDir, { recursive: true, force: true });
  }
});
