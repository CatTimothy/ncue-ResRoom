import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { EMBED_HOSTNAMES } from '../../web/src/shared/embed.js';

const { allowedTags, allowedAttributes } = sanitizeHtml.defaults;

const PAGE_OPTIONS = {
  allowedTags: [...allowedTags, 'img', 'iframe'],
  allowedAttributes: {
    ...allowedAttributes,
    '*': ['class', 'id', 'lang', 'dir', 'title', 'aria-*'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading'],
  },
  allowedIframeHostnames: EMBED_HOSTNAMES,
  allowIframeRelativeUrls: false,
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

export function renderPage({ format, source }) {
  return sanitizeHtml(format === 'MARKDOWN' ? markdown.parse(source) : source, PAGE_OPTIONS);
}

export function renderAnnouncement({ content }) {
  return sanitizeHtml(markdownOnly.parse(content), ANNOUNCEMENT_OPTIONS);
}
