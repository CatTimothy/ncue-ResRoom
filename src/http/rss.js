// 擴充功能的 RSS（<網址>/rss.xml）。內容由各擴充功能 static.js 的 feed 提供，見 docs/extensions.md
import { escape, localizeHtml } from '../static-site/template.js';

/** 跳脫並拿掉 XML 不允許的控制字元 */
const xml = (text) => escape(String(text).replace(/(?![\t\n\r])[\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]/gu, ''));

/** 內文的站內連結與圖片（/ 開頭）補上網站的網址，閱讀器才找得到 */
const absoluteUrls = (markup, origin) => localizeHtml(markup, { local: (url) => (url.startsWith('//') ? url : origin + url) }).value;

const itemXml = ({ title, route, published, summary, html }, origin) => [
  '    <item>',
  `      <title>${xml(title)}</title>`,
  `      <link>${xml(origin + route)}</link>`,
  `      <guid isPermaLink="true">${xml(origin + route)}</guid>`,
  `      <pubDate>${new Date(published).toUTCString()}</pubDate>`,
  `      <description>${xml(summary)}</description>`,
  ...(html ? [`      <content:encoded>${xml(absoluteUrls(html, origin))}</content:encoded>`] : []),
  '    </item>',
].join('\n');

/** 網站沒有這個 RSS（不存在、已關閉或擴充功能停用）時回傳 null */
export function rssXml({ site }, origin, pathname) {
  const feed = site.feeds.find(({ path }) => path === pathname);
  if (!feed) return null;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">',
    '  <channel>',
    `    <title>${xml(feed.title)}</title>`,
    `    <link>${xml(origin + feed.route)}</link>`,
    `    <atom:link href="${xml(origin + feed.path)}" rel="self" type="application/rss+xml" />`,
    `    <description>${xml(feed.description)}</description>`,
    '    <language>zh-TW</language>',
    ...feed.items.map((item) => itemXml(item, origin)),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
