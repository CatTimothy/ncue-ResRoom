// 文字編輯器裡的 PDF 文件（規則見 ./pdf.js），存檔是一段 Markdown 連結。
// 編輯畫面（預覽與「取消預覽」按鈕）是 ./PdfDocumentView.vue，由 RichTextEditor.vue 加上，測試不用載入 .vue
import { Node } from '@tiptap/core';
import { markdownLink } from '../../shared/format.js';
import { isPdfUrl, NO_PREVIEW_TITLE } from './pdf.js';

export const PdfDocument = Node.create({
  name: 'pdfDocument',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    href: { default: null, parseHTML: (element) => element.getAttribute('data-href') },
    name: { default: '', parseHTML: (element) => element.textContent },
    preview: { default: true, parseHTML: (element) => element.getAttribute('data-preview') !== 'false' },
  }),
  parseHTML: () => [{ tag: 'div[data-pdf-document]' }],
  renderHTML: ({ node }) => ['div', { 'data-pdf-document': '', 'data-href': node.attrs.href, 'data-preview': String(node.attrs.preview) }, node.attrs.name],
  renderMarkdown: ({ attrs }) => markdownLink(attrs.name || 'PDF', attrs.preview ? attrs.href : `${attrs.href} "${NO_PREVIEW_TITLE}"`),
});

/** 上傳或選好的文件要插入的內容：PDF 預設顯示預覽，其他文件是一段下載連結 */
export const documentNode = ({ title, url }, preview = true) => (isPdfUrl(url)
  ? { type: 'pdfDocument', attrs: { href: url, name: title, preview } }
  : { type: 'paragraph', content: [{ type: 'text', text: title, marks: [{ type: 'link', attrs: { href: url } }] }] });

/** 最外層只有一個 PDF 連結（純文字）的段落 → pdfDocument，和網站顯示預覽的規則一致 */
function fromParagraph(node) {
  const [text, extra] = node.type === 'paragraph' ? node.content ?? [] : [];
  const link = !extra && text?.type === 'text' && text.marks?.length === 1 && text.marks[0].type === 'link' ? text.marks[0].attrs : null;
  if (!link || !isPdfUrl(link.href) || (link.title && link.title !== NO_PREVIEW_TITLE)) return node;
  return documentNode({ title: text.text, url: link.href }, !link.title);
}

/** 剛從 Markdown 讀進來的文件（JSON）套用上面的轉換 */
export const withPdfDocuments = (doc) => ({ ...doc, content: (doc.content ?? []).map(fromParagraph) });
