// 訪客真正的 IP。網站在反向代理（nginx、Caddy、CDN）後面時，連線的位址是代理本身，訪客的 IP 在 X-Forwarded-For。
// TRUST_PROXY 是網站前面有幾層可信任的代理：每一層都會把它看到的位址加在 X-Forwarded-For 的最後面，
// 所以從後面數過這幾層，就是可信任的代理看到的訪客位址；再前面的可能是訪客自己偽造的，不採用

/** IPv4 對應的 IPv6（::ffff:1.2.3.4）寫成 1.2.3.4 */
const normalize = (address) => address.trim().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');

/** trustProxy 是網站前面可信任的代理層數（0 表示直接面對訪客） */
export function clientIp(req, trustProxy = 0) {
  const socket = normalize(req.socket?.remoteAddress ?? '');
  if (!trustProxy) return socket;
  const header = req.headers['x-forwarded-for'];
  const forwarded = (Array.isArray(header) ? header.join(',') : header ?? '').split(',').map(normalize).filter(Boolean);
  // 連線的位址是最後一層代理；chain 由遠到近
  const chain = [...forwarded, socket];
  return chain[Math.max(chain.length - 1 - trustProxy, 0)];
}

/** 訪客用的協定：有可信任的代理時採用它的 X-Forwarded-Proto */
export function clientProto(req, trustProxy = 0) {
  if (trustProxy) {
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    if (proto === 'https' || proto === 'http') return proto;
  }
  return req.socket?.encrypted ? 'https' : 'http';
}
