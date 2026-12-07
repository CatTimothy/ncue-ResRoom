import { createServer } from 'node:http';
import { openDb } from './db/index.js';
import { createGraphQLHandler } from './graphql/index.js';
import { createFileHandler, fileFromPath } from './http/files.js';
import { createNoscriptPages } from './http/noscript.js';
import { createPhotoZipHandler, PHOTO_ZIP_PATH } from './http/photo-zip.js';
import { createSeoHandler } from './http/seo.js';
import { createRequestGuard } from './http/request-guard.js';
import { createSiteDataHandler, SITE_DATA_PATH } from './http/site-data.js';
import { createStaticHandler } from './http/static.js';
import { createStaticSiteHandler, STATIC_SITE_PATH } from './http/static-site.js';
import { respond } from './http/respond.js';
import { clientIp, clientProto } from './lib/client-ip.js';
import { createSessions } from './lib/sessions.js';
import { createStorage } from './lib/storage.js';
import { EXTENSIONS } from './extensions/index.js';
import { isExtensionEnabled } from './extensions/state.js';

/**
 * services：啟動擴充功能的背景程式（例如內建的 Artalk）；src/server.js 會開啟，測試預設不開。
 * trustProxy：網站前面可信任的反向代理層數，clientIpHeader：代理放訪客 IP 的標頭（src/lib/client-ip.js）；訪客的 IP 存在 req.clientIp。
 * restart：整個網站的重新啟動 { method, run() }（src/graphql/system.js），由 src/server.js 提供；null 表示不能重新啟動
 */
export async function createApp({ databaseUrl, dataDir, publicDir = null, production = false, allowedOrigins = [], siteUrl = null, services = false, restart = null, trustProxy = 0, clientIpHeader = '' }) {
  const db = await openDb(databaseUrl);
  const storage = createStorage({ db, dataDir });
  const sessions = createSessions({ db, production });

  // 沒有 JavaScript 時看到的頁面：啟動時先產生，內容改變後自動重新產生
  const noscript = createNoscriptPages({ db, storage });
  // 擴充功能自己處理的網址（index.js 的 http 欄位），例如 /artalk
  const extensionHttp = EXTENSIONS.filter((extension) => extension.http).map((extension) => ({
    extension,
    prefix: extension.http.prefix,
    ...extension.http.create({ db, dataDir, databaseUrl, siteUrl, allowedOrigins, services }),
  }));
  // 設定（例如啟用、停用擴充功能）也算內容改變，擴充功能的背景程式依新的設定調整
  const onContentChange = () => {
    noscript.invalidate();
    for (const handler of extensionHttp) handler.refresh?.();
  };
  if (publicDir) noscript.refresh();

  const graphql = createGraphQLHandler({ db, storage, sessions, production, allowedOrigins, restart, onContentChange });
  const serveFile = createFileHandler({ db, storage });
  const servePhotoZip = createPhotoZipHandler({ db, storage, sessions });
  const checkRequest = createRequestGuard({ db, sessions, allowedOrigins });
  const siteData = createSiteDataHandler({ db, storage, sessions, allowedOrigins, onContentChange });
  const staticSite = createStaticSiteHandler({ db, storage, sessions, publicDir });
  const serveStatic = publicDir && createStaticHandler(publicDir, { noscript, siteUrl });
  const serveSeo = createSeoHandler({ noscript, siteUrl });

  async function handle(req, res) {
    // 訪客真正的 IP 與協定（網站在反向代理後面時，連線的位址是代理本身）
    req.clientIp = clientIp(req, trustProxy, clientIpHeader);
    req.clientProto = clientProto(req, trustProxy);
    const { pathname, search, searchParams } = new URL(req.url, 'http://localhost');
    for (const { extension, prefix, handle: handleExtension } of extensionHttp) {
      if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) continue;
      if (!(await isExtensionEnabled(db, extension.key))) return respond(res, 404, 'Not found');
      return handleExtension(req, res, pathname.slice(prefix.length) || '/', search);
    }
    // 輸出與匯入的檔案很大，自己檢查權限與來源，不經過一般請求的大小限制
    if (pathname === SITE_DATA_PATH) return siteData(req, res);
    if (pathname === STATIC_SITE_PATH) return staticSite(req, res);
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === PHOTO_ZIP_PATH) return servePhotoZip(req, res, searchParams);
      const file = fileFromPath(pathname, searchParams);
      if (file) return serveFile(res, file);
      if (pathname === '/favicon.png' && await serveFile.favicon(res)) return undefined;
      if (await serveSeo(req, res, pathname)) return undefined;
      if (serveStatic && await serveStatic(req, res, pathname)) return undefined;
    }
    if (await checkRequest(req, res)) return graphql(req, res);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(error);
      res.destroy();
    });
  });

  // 照片不限大小，預設的 5 分鐘不夠上傳大檔
  server.requestTimeout = 60 * 60 * 1000;

  server.on('close', () => {
    noscript.stop();
    for (const handler of extensionHttp) handler.stop?.();
  });

  /** 停止擴充功能的背景程式（例如內建的 Artalk），等它們結束 */
  const stopServices = () => Promise.all(extensionHttp.map((handler) => handler.stop?.()));

  return { server, db, noscript, stopServices };
}
