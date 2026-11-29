// 內容裡可以嵌入的 <iframe>：網站顯示時（src/lib/content.js）和文字編輯器的「嵌入」按鈕共用
/** 僅允許影片與地圖嵌入 */
export const EMBED_HOSTNAMES = ['www.youtube.com', 'www.youtube-nocookie.com', 'www.google.com'];

const YOUTUBE_ALLOW = 'accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';

/** YouTube 影片網址（watch、youtu.be、shorts、embed）的影片 ID；不是時回傳 null */
function youtubeId(url) {
  if (url.hostname === 'youtu.be') return url.pathname.slice(1).split('/')[0] || null;
  if (!/^(www\.|m\.)?youtube(-nocookie)?\.com$/.test(url.hostname)) return null;
  if (url.pathname === '/watch') return url.searchParams.get('v');
  return url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1] ?? null;
}

/** 讀出 <iframe ...> 的屬性；屬性值的 &amp; 等字元會還原 */
export function parseIframeAttributes(tag) {
  const attrs = {};
  const body = tag.replace(/^<iframe\b/i, '').replace(/>[\s\S]*$/, '');
  for (const [, name, double, single, bare] of body.matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const value = double ?? single ?? bare;
    attrs[name.toLowerCase()] = value === undefined ? '' : decodeEntities(value);
  }
  return attrs;
}

const decodeEntities = (text) => text
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * 使用者貼上的網址或嵌入程式碼 → iframe 的屬性；不支援的網址丟出錯誤。
 * YouTube 的一般影片網址會換成嵌入網址；Google 地圖要用「分享 → 嵌入地圖」的程式碼或網址
 */
export function embedFromInput(input) {
  const text = input.trim();
  const fromCode = /^<iframe\b/i.test(text) ? parseIframeAttributes(text) : null;
  let url;
  try {
    url = new URL(fromCode ? fromCode.src ?? '' : text);
  } catch {
    throw new Error('請貼上 YouTube 影片網址，或 Google 地圖「分享 → 嵌入地圖」的程式碼。');
  }
  const video = youtubeId(url);
  if (video) {
    const start = url.searchParams.get('t') ?? url.searchParams.get('start');
    const embed = new URL(`https://www.youtube.com/embed/${encodeURIComponent(video)}`);
    if (start && /^\d+s?$/.test(start)) embed.searchParams.set('start', start.replace('s', ''));
    return { src: embed.href, title: fromCode?.title || 'YouTube 影片', allow: YOUTUBE_ALLOW, allowfullscreen: true };
  }
  if (url.protocol === 'https:' && url.hostname === 'www.google.com' && url.pathname.startsWith('/maps/embed')) {
    return { src: url.href, title: fromCode?.title || 'Google 地圖', allow: null, allowfullscreen: true };
  }
  throw new Error('只能嵌入 YouTube 影片和 Google 地圖。Google 地圖請用「分享 → 嵌入地圖」複製的程式碼。');
}
