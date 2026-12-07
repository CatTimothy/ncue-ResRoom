// /artalk/*：轉給內建的 Artalk（./embedded.js）。網址去掉 /artalk 後原樣轉送，方法、內容與回應都用串流，
// 所以 Artalk 自己的 PUT、DELETE 與上傳圖片都能用；不經過 GraphQL 的 request-guard。
// 來源先由這裡檢查（和網站的 GraphQL 一樣），再把 Origin 換成 Artalk 唯一信任的 PROXY_ORIGIN
import { request as httpRequest } from 'node:http';
import { isAllowedOrigin } from '../../http/request-guard.js';
import { respond } from '../../http/respond.js';
import { PROXY_ORIGIN, PUBLIC_PREFIX } from './embedded.js';

// 不轉給 Artalk 的標頭：網站的登入 cookie 不給它；逐跳的標頭由 Node 自己處理
const DROPPED = new Set(['cookie', 'host', 'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host']);
const DROPPED_RESPONSE = new Set(['connection', 'keep-alive', 'transfer-encoding', 'set-cookie']);

/** manager 是 createEmbeddedArtalk 的回傳值；回傳 (req, res, path, search) => void */
export function createArtalkProxy({ manager, allowedOrigins = [] }) {
  return function proxy(req, res, path, search) {
    if (!manager.isRunning()) {
      const { status, message } = manager.status();
      return respond(res, 503, `留言系統還沒有準備好（${message || status}）`);
    }
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, allowedOrigins)) return respond(res, 403, 'Forbidden origin');

    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !DROPPED.has(name)));
    if (headers.origin) headers.origin = PROXY_ORIGIN;
    if (headers.referer) headers.referer = `${PROXY_ORIGIN}/`;
    // 訪客真正的 IP（src/lib/client-ip.js：有 TRUST_PROXY 時取可信任的代理看到的位址），Artalk 依此記錄留言的 IP；
    // 不直接轉送瀏覽器送來的 X-Forwarded-For，以免被偽造
    headers['x-forwarded-for'] = req.clientIp ?? req.socket.remoteAddress ?? '';
    headers['x-forwarded-proto'] = req.clientProto ?? (req.socket.encrypted ? 'https' : 'http');

    const upstream = httpRequest({
      host: '127.0.0.1',
      port: manager.port(),
      method: req.method,
      path: `${path}${search}`,
      headers,
    }, (response) => {
      const out = Object.fromEntries(Object.entries(response.headers).filter(([name]) => !DROPPED_RESPONSE.has(name)));
      // Artalk 的轉址（例如 /sidebar → /sidebar/）要加回 /artalk
      if (typeof out.location === 'string' && out.location.startsWith('/') && !out.location.startsWith('//')) {
        out.location = `${PUBLIC_PREFIX}${out.location}`;
      }
      res.writeHead(response.statusCode ?? 502, out);
      response.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) respond(res, 502, '無法連線到留言系統');
      else res.destroy();
    });
    // 瀏覽器中斷時也中斷給 Artalk 的請求
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
    return undefined;
  };
}
