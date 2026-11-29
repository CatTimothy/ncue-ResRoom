import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderAnnouncement, renderPage } from '../../../src/lib/content.js';
import { roundTrip } from './richText.js';

const seed = new URL('../../../seed/', import.meta.url);
const body = (text) => text.replace(/^---[\s\S]*?\n---[ \t]*\r?\n/, '');
/** 比較顯示結果時忽略標籤之間的空白 */
const shown = (html) => html.replace(/>\s+</g, '><').trim();
const samePage = (source) => assert.equal(
  shown(renderPage({ format: 'MARKDOWN', source: roundTrip(source) })),
  shown(renderPage({ format: 'MARKDOWN', source })),
);

test('文字編輯器開啟再存檔，seed 的頁面顯示起來不變', () => {
  for (const name of readdirSync(new URL('pages/', seed)).filter((file) => file.endsWith('.md'))) {
    samePage(body(readFileSync(new URL(`pages/${name}`, seed), 'utf8')));
  }
});

test('文字編輯器支援的格式存成 Markdown 後顯示不變', () => {
  samePage([
    '## 標題', '', '第一行\n第二行', '', '![說明](/files/display/x.webp)', '',
    '| a | b |\n|---|---|\n| 1 | 2 |', '', '> 引言', '', '1. 一\n2. 二', '', '- 甲\n- 乙', '',
    '**粗** *斜* ~~刪~~ [連結](https://example.com/a?b=1&c=2)', '', '---', '', '```\ncode\n```',
  ].join('\n'));
});

test('公告也一樣：單一換行維持換行', () => {
  const content = '第一行\n第二行\n\n[申請表.doc](/files/00000000-0000-0000-0000-000000000000.doc)';
  assert.equal(shown(renderAnnouncement({ content: roundTrip(content) })), shown(renderAnnouncement({ content })));
});

test('嵌入的影片與地圖存成 <iframe> 後顯示不變', () => {
  const source = [
    '介紹影片', '',
    '<iframe src="https://www.youtube.com/embed/abc?start=5&amp;rel=0" title="影片" allow="encrypted-media" allowfullscreen></iframe>', '',
    '<iframe src="https://www.google.com/maps/embed?pb=1" width="600" height="450"></iframe>', '',
    '結尾',
  ].join('\n');
  samePage(source);
  assert.match(roundTrip(source), /<iframe src="https:\/\/www\.youtube\.com\/embed\/abc\?start=5&amp;rel=0" title="影片" allow="encrypted-media" allowfullscreen><\/iframe>/);
});

test('PDF、Word 文件預設展開預覽，"不預覽" 的預設收起；存檔後顯示不變', () => {
  const pdf = '/files/0e2a6c1e-1111-4222-8333-444455556666.pdf';
  const word = '/files/0e2a6c1e-1111-4222-8333-444455556666.docx';
  const source = [`[報名表](${pdf})`, '', `[簡章](${word} "不預覽")`, '', `- [清單裡](${pdf})`, '', `> [引言裡](${pdf})`, '', `前面有字 [連結](${pdf})`].join('\n');
  samePage(source);
  const html = renderPage({ format: 'MARKDOWN', source });
  assert.equal(html.match(/<iframe/g).length, 2);
  assert.ok(html.includes(`<details open><summary>預覽</summary><iframe src="${pdf}?inline" title="報名表"`));
  assert.ok(html.includes(`<a href="${word}">簡章</a></figcaption><details><summary>`));
  assert.ok(!html.includes('不預覽'));
  assert.equal(roundTrip(source), source);
});

test('其他網站的 <iframe> 存檔後顯示不變', () => {
  samePage('<iframe src="https://forms.example/x" title="表單" allow="fullscreen"></iframe>');
});
