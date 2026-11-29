// 文件預覽（文件下載擴充功能）：內文最外層自成一段、只有一個站內 PDF 或 Word 文件連結的段落，網站上顯示預覽。
// PDF 用瀏覽器內建的檢視器；Word 由伺服器用 LibreOffice 轉成 PDF（src/lib/office.js）。
// 預覽預設展開，連結標題是 NO_PREVIEW_TITLE 時預設收起：[報名表](/files/….pdf "不預覽")。
// 網站顯示（src/lib/content.js）與文字編輯器（./DocumentPreview.js）用同一套規則
export const NO_PREVIEW_TITLE = '不預覽';

const FILE_PATH = '/files/[0-9a-f-]{36}\\.(?:pdf|docx?)';
const FILE_URL = new RegExp(`^${FILE_PATH}$`);
const PREVIEW_URL = new RegExp(`^${FILE_PATH}\\?inline$`);

/** 可以預覽的文件網址 */
export const isPreviewable = (url) => FILE_URL.test(url ?? '');
/** 加上 ?inline，伺服器才會讓瀏覽器直接開啟（Word 轉成 PDF），而不是下載（src/http/files.js） */
export const previewUrl = (url) => `${url}?inline`;
export const isPreviewUrl = (url) => PREVIEW_URL.test(url ?? '');

/** marked 最外層的段落 token → { href, name, preview }；不是只有一個純文字的文件連結時回傳 null */
export function previewFromToken(token) {
  if (token.type !== 'paragraph' || token.tokens?.length !== 1) return null;
  const [link] = token.tokens;
  if (link.type !== 'link' || !isPreviewable(link.href) || (link.title && link.title !== NO_PREVIEW_TITLE)) return null;
  if (!link.tokens.every((part) => part.type === 'text' || part.type === 'escape')) return null;
  return { href: link.href, name: link.tokens.map((part) => part.text).join(''), preview: !link.title };
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * 網站上的預覽：上方是下載連結，下方用 <details> 包住預覽，訪客可以自己收起或展開（不需要 JavaScript）。
 * 收起時瀏覽器不會載入預覽。是否能切換、預覽的高度是擴充功能的設定，見 ./meta.js
 */
export const previewHtml = ({ href, name, preview }) => `<figure class="doc-preview"><figcaption><a href="${href}">${escape(name)}</a></figcaption><details${preview ? ' open' : ''}><summary>預覽</summary><iframe src="${previewUrl(href)}" title="${escape(name)}" loading="lazy"></iframe></details></figure>\n`;
