import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream';
import { CONVERSIONS } from '../lib/storage.js';
import { respond } from './respond.js';

/**
 * 從網址路徑判斷要提供的檔案；不是檔案路徑時回傳 null。
 * 原始檔加上 ?inline 時（內文的 PDF 預覽），PDF 文件改在瀏覽器裡開啟；
 * 照片加上 ?as=jpg 或 ?as=png 時，轉成該格式下載
 */
export function fileFromPath(pathname, searchParams = new URLSearchParams()) {
  const display = /^\/files\/display\/([0-9a-f-]{36})\.webp$/.exec(pathname);
  if (display) return { displayId: display[1] };
  const original = /^\/files\/([0-9a-f-]{36}\.[a-z0-9]+)$/.exec(pathname);
  const as = searchParams.get('as');
  return original && { storedName: original[1], inline: searchParams.has('inline'), as: Object.hasOwn(CONVERSIONS, as) ? as : null };
}

export function createFileHandler({ db, storage }) {
  /** 轉換格式後的照片，和原始檔一樣一律下載。網站設定要求去除 EXIF 時不保留中繼資料 */
  async function sendConverted(res, storedName, filename, as) {
    let bytes;
    try {
      bytes = await storage.convertImage(storedName, as, { keepMetadata: !(await storage.stripsExif()) });
    } catch (error) {
      console.error(error);
      return respond(res, 500, '這張照片無法轉換格式，請下載原始檔。');
    }
    res.writeHead(200, {
      'Content-Length': bytes.length,
      'Content-Type': 'application/octet-stream',
      'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${filename.replace(/\.[^.]+$/, '')}.${as}`)}`,
    });
    res.end(bytes);
  }

  async function send(res, path, headers) {
    const info = await stat(path).catch(() => null);
    if (!info) return respond(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Length': info.size,
      'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    });
    // 用 pipeline 才會在連線中斷時關閉檔案；否則檔案會一直被佔用，在 Windows 上無法刪除
    pipeline(createReadStream(path), res, () => {});
  }

  /** 壓縮版不見時（例如只還原了原始檔的備份）重新產生；不屬於任何圖片時不處理 */
  async function regenerateDisplay(id) {
    const image = await db.prepare(`
      SELECT stored_name FROM photos WHERE stored_name LIKE $1 || '.%'
    `).get(id);
    if (image) await storage.createDisplay(image.storedName).catch((error) => console.error(error));
  }

  /** 網頁顯示用的壓縮版。只為了瀏覽順暢才快取，刪除後最多再留 1 小時 */
  async function serveDisplay(res, id, headers = {}) {
    const path = storage.displayPath(id);
    if (!(await stat(path).catch(() => null))) await regenerateDisplay(id);
    return send(res, path, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=3600', ...headers });
  }

  /**
   * 內文的文件預覽（?inline）：在瀏覽器內建的 PDF 檢視器開啟，快取 1 小時，不用每次看頁面都重新下載。
   * Word 文件第一次預覽時轉成 PDF（src/lib/office.js）；伺服器沒有 LibreOffice 時顯示說明
   */
  async function servePreview(res, storedName, filename) {
    const word = !storedName.endsWith('.pdf');
    const path = word ? await storage.previewOf(storedName).catch((error) => console.error(error)) : storage.pathOf(storedName);
    if (!path) return respond(res, 503, '這份文件目前無法預覽，請下載後開啟。');
    return send(res, path, {
      'Content-Type': 'application/pdf',
      'Cache-Control': 'private, max-age=3600',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(word ? `${filename.replace(/\.[^.]+$/, '')}.pdf` : filename)}`,
      // 預覽要能放在網站自己的頁面裡
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'",
    });
  }

  /** 原始檔一律下載，不留在瀏覽器快取佔空間；文件的預覽見 servePreview */
  async function serveOriginal(res, storedName, inline, as) {
    const row = await db.prepare(`
      SELECT COALESCE(filename, stored_name) AS filename, true AS photo FROM photos WHERE stored_name = $1
      UNION ALL
      SELECT filename, false FROM documents WHERE stored_name = $1
    `).get(storedName);
    if (!row) return respond(res, 404, 'Not found');
    if (as && row.photo) return sendConverted(res, storedName, row.filename, as);
    // 照片只會是圖片，所以這些副檔名一定是文件
    if (inline && /\.(?:pdf|docx?)$/.test(storedName)) return servePreview(res, storedName, row.filename);
    return send(res, storage.pathOf(storedName), {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
    });
  }

  function serveFile(res, { displayId, storedName, inline, as }) {
    return displayId ? serveDisplay(res, displayId) : serveOriginal(res, storedName, inline, as);
  }

  /**
   * /favicon.png：網站設定了圖示時回傳設定的圖片，回傳 false 表示沒有設定，改用 web/public 的內建圖示。
   * 圖示隨時可能在網站設定更換，每次都向伺服器確認
   */
  serveFile.favicon = async function serveFavicon(res) {
    const row = await db.prepare('SELECT favicon_url FROM site_config').get();
    const file = row?.faviconUrl && fileFromPath(row.faviconUrl);
    if (!file?.displayId) return false;
    await serveDisplay(res, file.displayId, { 'Cache-Control': 'no-cache' });
    return true;
  };

  return serveFile;
}
