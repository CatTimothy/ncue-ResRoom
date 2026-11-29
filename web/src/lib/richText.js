// 文字編輯器（RichTextEditor.vue）的內容格式：畫面上像文書處理器，存檔仍是 Markdown。
// 只用 Markdown 寫得出來、網站也會顯示的格式（src/lib/content.js 會清掉大部分內嵌 HTML，所以沒有底線、顏色）
// 例外是嵌入的網頁（影片、地圖等）：存成一行 <iframe>，網站只顯示 https 網址
// PDF、Word 文件是自成一段的連結，網站預設會顯示預覽（文件下載擴充功能，見 ../extensions/documents/preview.js）
import { Node } from '@tiptap/core';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import { DocumentPreview, withDocumentPreviews } from '../extensions/documents/DocumentPreview.js';
import { parseIframeAttributes } from '../shared/embed.js';

/** 和網站顯示一致：單一換行也會換行（src/lib/content.js 的 breaks） */
export const MARKED_OPTIONS = { breaks: true, gfm: true };

const IFRAME_ATTRIBUTES = ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen'];
const escapeAttribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** 嵌入的網頁（影片、地圖等）：自成一段的 <iframe ...></iframe> */
export const Embed = Node.create({
  name: 'embed',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => Object.fromEntries(IFRAME_ATTRIBUTES.map((name) => [name, {
    default: null,
    // allowfullscreen 沒有值：有寫就是 true
    parseHTML: name === 'allowfullscreen' ? (element) => element.hasAttribute(name) : (element) => element.getAttribute(name),
    renderHTML: (attrs) => (attrs[name] === null || attrs[name] === false ? {} : { [name]: attrs[name] === true ? '' : attrs[name] }),
  }])),
  parseHTML: () => [{ tag: 'iframe[src]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { class: 'embed' }, ['iframe', { ...HTMLAttributes, loading: 'lazy' }]],
  markdownTokenName: 'embed',
  markdownTokenizer: {
    name: 'embed',
    level: 'block',
    start: (src) => src.search(/^ {0,3}<iframe\b/im),
    tokenize: (src) => {
      const match = src.match(/^ {0,3}(<iframe\b[^>]*>)\s*<\/iframe>[ \t]*(?:\r?\n|$)/i);
      if (match) return { type: 'embed', raw: match[0], attrs: parseIframeAttributes(match[1]) };
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode('embed', Object.fromEntries(IFRAME_ATTRIBUTES.map((name) => [
    name, name === 'allowfullscreen' ? name in token.attrs : token.attrs[name] ?? null,
  ]))),
  renderMarkdown: (node) => {
    const attrs = IFRAME_ATTRIBUTES.flatMap((name) => {
      const value = node.attrs[name];
      if (value === null || value === false || value === '') return [];
      return [value === true ? ` ${name}` : ` ${name}="${escapeAttribute(value)}"`];
    });
    return `<iframe${attrs.join('')}></iframe>`;
  },
});

/** previewView：編輯畫面顯示文件預覽的 Vue 元件；不提供時（測試）只處理內容格式 */
export const richTextExtensions = ({ previewView } = {}) => [
  StarterKit.configure({
    underline: false,
    heading: { levels: [1, 2, 3, 4] },
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    dropcursor: { color: 'currentColor', width: 2 },
  }),
  // 圖片放在段落裡，和 Markdown 的 ![說明](網址) 一樣
  Image.configure({ inline: true }),
  TableKit.configure({ table: { resizable: false } }),
  Embed,
  previewView ? DocumentPreview.extend({ addNodeView: () => VueNodeViewRenderer(previewView) }) : DocumentPreview,
  Markdown.configure({ markedOptions: MARKED_OPTIONS }),
];

const manager = new MarkdownManager({ extensions: richTextExtensions(), markedOptions: MARKED_OPTIONS });

/** Markdown → 編輯器的內容（JSON），文件連結換成 documentPreview */
export const markdownToContent = (markdown) => withDocumentPreviews(manager.parse(markdown));

/** 不開編輯器也能轉換（測試用）：Markdown 讀進來再寫回去 */
export const roundTrip = (markdown) => manager.serialize(markdownToContent(markdown));
