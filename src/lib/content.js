import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { isPdfPreviewUrl, pdfFromToken, pdfPreviewHtml } from '../../web/src/extensions/documents/pdf.js';

const { allowedTags, allowedAttributes } = sanitizeHtml.defaults;

const PAGE_OPTIONS = {
  allowedTags: [...allowedTags, 'img', 'iframe'],
  allowedAttributes: {
    ...allowedAttributes,
    '*': ['class', 'id', 'lang', 'dir', 'title', 'aria-*'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading'],
  },
  // 內容由有權限的管理員編輯，可以嵌入任何 https 網頁（影片、地圖、表單等）；站內的只有 PDF 預覽。不允許的 iframe 直接拿掉
  exclusiveFilter: (frame) => frame.tag === 'iframe' && !/^https:\/\//i.test(frame.attribs.src ?? '') && !isPdfPreviewUrl(frame.attribs.src),
};

const ANNOUNCEMENT_OPTIONS = {
  allowedTags: [...allowedTags, 'img'],
  allowedAttributes: { ...allowedAttributes, img: ['src', 'alt', 'title'] },
  allowedSchemesByTag: { img: ['http', 'https'] },
};

// 單一換行也會換行：學校公告貼上後才會維持原本的分行
const markdown = new Marked({ breaks: true });
// 公告只支援 Markdown：直接略過內嵌的 HTML
const markdownOnly = new Marked({ breaks: true, renderer: { html: () => '' } });

/** Markdown 頁面：最外層只有 PDF 連結的段落換成預覽（規則見 web/src/extensions/documents/pdf.js） */
function parsePage(source) {
  const tokens = markdown.lexer(source);
  tokens.forEach((token, index) => {
    const pdf = pdfFromToken(token);
    if (!pdf) return;
    if (pdf.preview) tokens[index] = { type: 'html', block: true, raw: token.raw, text: pdfPreviewHtml(pdf) };
    else pdf.link.title = null; // 不預覽的標記不用顯示
  });
  return markdown.parser(tokens);
}

export function renderPage({ format, source }) {
  return sanitizeHtml(format === 'MARKDOWN' ? parsePage(source) : source, PAGE_OPTIONS);
}

/** 事件屬性與 javascript: 等網址，iframe 的 sandbox 本來就不會執行，這裡再移除一次 */
const UNSAFE_URL = /^\s*(?:javascript|vbscript|data:text\/html)/i;
const DOCUMENT_OPTIONS = {
  allowedTags: false,
  allowedAttributes: false,
  allowVulnerableTags: true,
  exclusiveFilter: (frame) => ['script', 'noscript', 'object', 'embed', 'base'].includes(frame.tag)
    || (frame.tag === 'meta' && /refresh/i.test(frame.attribs['http-equiv'] ?? '')),
  transformTags: {
    '*': (tagName, attribs) => ({
      tagName,
      attribs: Object.fromEntries(Object.entries(attribs).filter(([name, value]) => !/^on/i.test(name) && !UNSAFE_URL.test(value))),
    }),
  },
};

/**
 * HTML 格式的頁面放在 iframe 裡顯示的整份網頁：保留 <style> 與 style 屬性，移除程式碼。
 * 網站用 sandbox（不含 allow-scripts）的 iframe 顯示，見 web/src/components/HtmlFrame.vue
 */
export function renderPageDocument({ format, source }) {
  return format === 'HTML' ? sanitizeHtml(source, DOCUMENT_OPTIONS) : null;
}

export function renderAnnouncement({ content }) {
  return sanitizeHtml(markdownOnly.parse(content), ANNOUNCEMENT_OPTIONS);
}
