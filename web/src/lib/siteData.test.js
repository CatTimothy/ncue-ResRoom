import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createZip } from '../../../src/lib/zip.js';
import { SITE_DATA_PERMISSIONS as SERVER_PERMISSIONS } from '../../../src/lib/permissions.js';
import { importQuestion, partsText, readSiteData, SITE_DATA_PERMISSIONS, siteDataUrl } from './siteData.js';

async function zipFile(names, data = {}) {
  const chunks = [];
  const entries = names.map((name) => ({ name, data: Buffer.from(data[name] ?? 'x') }));
  for await (const chunk of (await createZip(entries)).stream()) chunks.push(chunk);
  return new Blob(chunks);
}

test('site data permissions match the server', () => {
  assert.deepEqual(SITE_DATA_PERMISSIONS, SERVER_PERMISSIONS);
});

test('readSiteData counts the content of a site data zip without site-data.json, also inside one folder', async () => {
  const summary = await readSiteData(await zipFile([
    'seed/site-config.json', 'seed/pages/about.md', 'seed/pages/map.html', 'seed/announcements/2026-11-04-1.md',
    'seed/albums/2021-10-01 參訪/album.json', 'seed/albums/2021-10-01 參訪/a.jpg', 'seed/albums/2021-10-01 參訪/b.png',
    'seed/documents/documents.json', 'seed/documents/111學年度第一學期/申請表.doc', 'seed/images/map.png',
    '__MACOSX/seed/._about.md',
  ]));
  assert.deepEqual(summary.counts, { pages: 2, announcements: 1, albums: 1, photos: 2, documents: 1 });
  // 沒有 site-data.json：所有內容，沒有 visits.json、users.json 就不包含訪問統計與帳號
  assert.deepEqual(summary.parts, ['pages', 'announcements', 'albums', 'documents', 'config', 'extensions']);
  assert.equal(partsText(summary), '2 個頁面、1 則公告、1 本相簿、2 張相簿照片、1 份文件、網站設定與頁首選單、擴充功能的啟用狀態');
  const question = importQuestion(summary);
  assert.match(question, /^這份網站資料包含：2 個頁面/);
  assert.match(question, /沒有包含的項目（訪問統計、帳號與密碼）維持原狀/);
  assert.doesNotMatch(question, /帳號會被刪除/);
});

test('readSiteData reads the parts from a compressed site-data.json', async () => {
  const manifest = JSON.stringify({ parts: ['announcements', 'users', 'unknown'], padding: 'x'.repeat(500) });
  const summary = await readSiteData(await zipFile(['site-data.json', 'users.json', 'pages/about.md'], { 'site-data.json': manifest }));
  assert.deepEqual(summary.parts, ['announcements', 'users']);
  const question = importQuestion(summary);
  assert.match(question, /^這份網站資料包含：0 則公告、帳號與密碼。/);
  assert.match(question, /（頁面、相簿與照片、文件、網站設定與頁首選單、擴充功能的啟用狀態、訪問統計）維持原狀/);
  assert.match(question, /不在這份資料裡的帳號會被刪除/);
});

test('siteDataUrl lists the chosen parts', () => {
  assert.equal(siteDataUrl(['pages', 'users']), '/site-data?parts=pages,users');
});

test('readSiteData rejects other files', async () => {
  await assert.rejects(readSiteData(new Blob(['hello'])), /不是 ZIP/);
  await assert.rejects(readSiteData(await zipFile(['notes/readme.txt'])), /不是網站資料/);
  await assert.rejects(readSiteData(await zipFile(['site-data.json'], { 'site-data.json': '{' })), /不是正確的 JSON/);
});
