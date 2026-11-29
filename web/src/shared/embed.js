// 文字編輯器「嵌入」的網頁（影片、地圖、表單等）：貼上的網址或 <iframe> 程式碼 → iframe 的屬性
// 網站顯示時（src/lib/content.js）只保留 https 網址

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
 * 網址或 <iframe> 程式碼 → iframe 的屬性；不能嵌入時丟出錯誤。
 * YouTube 的一般影片網址會換成嵌入網址；videoOnly 時只接受 YouTube（「嵌入 → 影片」）
 */
export function embedFromInput(input, { videoOnly = false } = {}) {
  const text = input.trim();
  const code = /^<iframe\b/i.test(text) ? parseIframeAttributes(text) : null;
  let url;
  try {
    url = new URL(code ? code.src ?? '' : text);
  } catch {
    throw new Error(videoOnly ? '請貼上 YouTube 影片網址。' : '請貼上網址或 <iframe> 嵌入程式碼。');
  }
  const video = youtubeId(url);
  if (video) {
    const start = url.searchParams.get('t') ?? url.searchParams.get('start');
    const embed = new URL(`https://www.youtube.com/embed/${encodeURIComponent(video)}`);
    if (start && /^\d+s?$/.test(start)) embed.searchParams.set('start', start.replace('s', ''));
    return { src: embed.href, title: code?.title || 'YouTube 影片', allow: YOUTUBE_ALLOW, allowfullscreen: true };
  }
  if (videoOnly) throw new Error('只支援 YouTube 影片，其他網頁請用「嵌入 → 其他」。');
  if (url.protocol !== 'https:') throw new Error('只能嵌入 https:// 開頭的網址。');
  return {
    src: url.href,
    title: code?.title || url.hostname,
    allow: code?.allow || null,
    allowfullscreen: code ? 'allowfullscreen' in code : true,
  };
}
