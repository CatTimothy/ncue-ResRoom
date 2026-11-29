import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { EMBED_HOSTNAMES } from '../../web/src/shared/embed.js';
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
  // 僅允許影片與地圖嵌入，以及站內 PDF 的預覽；不允許的 iframe 直接拿掉
  allowedIframeHostnames: EMBED_HOSTNAMES,
  allowIframeRelativeUrls: true,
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

export function renderAnnouncement({ content }) {
  return sanitizeHtml(markdownOnly.parse(content), ANNOUNCEMENT_OPTIONS);
}
