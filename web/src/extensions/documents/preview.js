// PDF 預覽（文件下載擴充功能）：內文最外層自成一段、只有一個網站 PDF 連結的段落，預設用瀏覽器內建的 PDF 檢視器預覽。
// 連結標題是 NO_PREVIEW_TITLE 時不預覽：[報名表](/files/….pdf "不預覽")。
// 網站顯示（src/lib/content.js）與文字編輯器（./PdfDocument.js）用同一套規則
export const NO_PREVIEW_TITLE = '不預覽';

const PDF_PATH = '/files/[0-9a-f-]{36}\\.pdf';
const PDF_URL = new RegExp(`^${PDF_PATH}$`);
const PREVIEW_URL = new RegExp(`^${PDF_PATH}\\?inline$`);

export const isPdfUrl = (url) => PDF_URL.test(url ?? '');
/** 加上 ?inline，伺服器才會讓瀏覽器直接開啟，而不是下載（src/http/files.js） */
export const pdfPreviewUrl = (url) => `${url}?inline`;
export const isPdfPreviewUrl = (url) => PREVIEW_URL.test(url ?? '');

/** marked 最外層的段落 token → { href, name, preview, link }；不是只有一個純文字的 PDF 連結時回傳 null */
export function pdfFromToken(token) {
  if (token.type !== 'paragraph' || token.tokens?.length !== 1) return null;
  const [link] = token.tokens;
  if (link.type !== 'link' || !isPdfUrl(link.href) || (link.title && link.title !== NO_PREVIEW_TITLE)) return null;
  if (!link.tokens.every((part) => part.type === 'text' || part.type === 'escape')) return null;
  return { href: link.href, name: link.tokens.map((part) => part.text).join(''), preview: !link.title, link };
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** 網站上顯示的預覽，下方是給要下載的人的連結 */
export const pdfPreviewHtml = ({ href, name }) => `<figure class="pdf-embed"><iframe src="${pdfPreviewUrl(href)}" title="${escape(name)}" loading="lazy"></iframe><figcaption><a href="${href}">${escape(name)}</a></figcaption></figure>\n`;
