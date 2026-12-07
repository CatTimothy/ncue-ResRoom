// 內建的 Artalk：程式管理（./embedded.js）與 /artalk 的反向代理（./proxy.js）。用假的 Artalk 執行檔，不需要網路
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { app, gql } from '../../../test/helpers.js';
import { artalkEnv, createEmbeddedArtalk, databaseEnv, ipRegionFile, PROXY_ORIGIN } from './embedded.js';
import { ARTALK_VERSION, artalkBinary, installArtalk } from './install.js';
import { createArtalkProxy } from './proxy.js';

const SAVE = 'mutation ($settings: String!) { setExtensionSettings(key: "ARTALK", settings: $settings) { settings } }';
const save = (settings) => gql(SAVE, { settings: JSON.stringify(settings) });

/** 假的 Artalk：admin 指令把參數寫到 ATK_ 工作目錄的 admin.json；server 指令在 ATK_PORT 回應 /api/v2/version */
const FAKE_ARTALK = `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
// 前面是 -w <資料夾> -c <設定檔>，接著是指令
const [, , , , command, ...args] = process.argv.slice(2);
if (command === 'gen') {
  writeFileSync(args[1], 'login_timeout: 259200\\n');
  process.exit(0);
}
if (command === 'admin') {
  writeFileSync('admin.json', JSON.stringify({ args, port: process.env.ATK_PORT, db: process.env.ATK_DB_NAME }));
  process.exit(0);
}
console.log('fake artalk started');
console.log('\\x1b[31mERROR\\x1b[0m colored line');
createServer((req, res) => res.end(JSON.stringify({ version: 'fake' }))).listen(Number(process.env.ATK_PORT), '127.0.0.1');
`;

function fakeInstall(dataDir) {
  mkdirSync(join(dataDir, 'artalk', 'bin'), { recursive: true });
  writeFileSync(artalkBinary(dataDir), FAKE_ARTALK);
  chmodSync(artalkBinary(dataDir), 0o755);
  writeFileSync(join(dataDir, 'artalk', 'bin', 'VERSION'), `${ARTALK_VERSION}\n`);
}

/** 空著的連接埠 */
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  await new Promise((resolve) => { server.close(resolve); });
  return port;
}

async function until(check, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timeout');
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

test('Artalk gets its settings from environment variables, never the site\'s own secrets', () => {
  assert.deepEqual(databaseEnv('postgres://svc:p%40ss@db.local:5433/site?sslmode=require'), {
    ATK_DB_TYPE: 'pgsql', ATK_DB_HOST: 'db.local', ATK_DB_PORT: '5433', ATK_DB_USER: 'svc', ATK_DB_PASSWORD: 'p@ss', ATK_DB_NAME: 'site', ATK_DB_SSL: 'true', ATK_DB_TABLE_PREFIX: 'atk_',
  });
  const env = artalkEnv({ port: 23400, secrets: { appKey: 'k' }, databaseUrl: 'postgres://u:p@h/d', siteUrl: 'https://site.example', sessionDays: 7, imageDir: '/srv/data/artalk/images', workdir: '/srv/data/artalk/run', logFile: '/srv/data/artalk/artalk.log' });
  assert.equal(env.ATK_LOG_FILENAME, '/srv/data/artalk/artalk.log');
  assert.equal(env.HOME, '/srv/data/artalk/run');
  assert.equal(env.ATK_IMG_UPLOAD_PATH, '/srv/data/artalk/images');
  assert.equal(env.ATK_SITE_DEFAULT, '本站');
  assert.equal(env.ATK_IP_REGION_ENABLED, 'false');
  assert.equal(env.ATK_CAPTCHA_ENABLED, 'false'); // 預設關閉
  assert.equal(env.ATK_LOG_ENABLED, 'true'); // 關閉時連錯誤都不會輸出
  assert.equal(env.ATK_DEBUG, 'false'); // 每個請求都記錄要另外開啟
  const custom = artalkEnv({ port: 1, secrets: { appKey: 'k' }, databaseUrl: 'postgres://u:p@h/d', sessionDays: 1, workdir: '/w', ipRegionPath: '/srv/data/artalk/ip2region.xdb', settings: { site: '資源教室', ipRegion: true, ipRegionPrecision: 'city', captcha: true, requestLog: true } });
  assert.equal(custom.ATK_DEBUG, 'true');
  assert.equal(custom.ATK_CAPTCHA_ENABLED, 'true');
  // IP 屬地檔案：預設在 DATA_DIR/artalk；檔名、相對路徑從那裡算起，絕對路徑照用
  assert.equal(ipRegionFile('/srv/data'), '/srv/data/artalk/ip2region.xdb');
  assert.equal(ipRegionFile('/srv/data', 'geo/ip.xdb'), '/srv/data/artalk/geo/ip.xdb');
  assert.equal(ipRegionFile('/srv/data', '/opt/ip2region/ip.xdb'), '/opt/ip2region/ip.xdb');
  assert.deepEqual([custom.ATK_SITE_DEFAULT, custom.ATK_IP_REGION_ENABLED, custom.ATK_IP_REGION_DB_PATH, custom.ATK_IP_REGION_PRECISION], ['資源教室', 'true', '/srv/data/artalk/ip2region.xdb', 'city']);
  assert.equal(env.ATK_HOST, '127.0.0.1');
  assert.equal(env.ATK_TRUSTED_DOMAINS, PROXY_ORIGIN);
  assert.equal(env.ATK_LOGIN_TIMEOUT, String(7 * 24 * 60 * 60));
  assert.equal(env.ATK_IMG_UPLOAD_PUBLIC_PATH, '/artalk/static/images/');
  assert.equal(env.DATABASE_URL, undefined);
});

test('the installer refuses a download whose checksum does not match', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'artalk-install-'));
  try {
    const fetchImpl = async () => new Response('not really artalk');
    await assert.rejects(installArtalk({ dataDir, fetchImpl, platform: 'linux', arch: 'x64' }), /雜湊不符/);
    assert.equal(existsSync(artalkBinary(dataDir)), false);
    await assert.rejects(installArtalk({ dataDir, fetchImpl, platform: 'sunos', arch: 'x64' }), /不支援這台電腦/);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the embedded Artalk is started with a sync admin, proxied under /artalk and stopped when disabled', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'artalk-embedded-'));
  const port = await freePort();
  await save({ mode: 'embedded', port });
  fakeInstall(dataDir);
  // 舊版存在 Artalk 預設位置的圖片會搬到 DATA_DIR/artalk/images
  mkdirSync(join(dataDir, 'artalk', 'run', 'data', 'artalk-img'), { recursive: true });
  writeFileSync(join(dataDir, 'artalk', 'run', 'data', 'artalk-img', 'old.png'), 'png');
  // DATA_DIR 常是相對路徑（./data），Artalk 在別的工作目錄執行也要找得到執行檔
  const manager = createEmbeddedArtalk({
    db: app.db, dataDir: relative(process.cwd(), dataDir), databaseUrl: 'postgres://svc:pw@127.0.0.1:5432/site', autoInstall: false, log: () => {},
  });
  t.after(async () => {
    await manager.stop();
    await save({ mode: 'embedded', port: 23366 });
    await gql('mutation { setExtensionEnabled(key: "ARTALK", enabled: true) { key } }');
    rmSync(dataDir, { recursive: true, force: true });
  });

  await until(() => manager.isRunning());
  assert.equal(readFileSync(join(dataDir, 'artalk', 'images', 'old.png'), 'utf8'), 'png');
  // 設定檔用 Artalk 產生的預設值，網站的設定用環境變數蓋過
  assert.match(readFileSync(join(dataDir, 'artalk', 'run', 'artalk.yml'), 'utf8'), /login_timeout/);
  const secrets = JSON.parse(readFileSync(join(dataDir, 'artalk', 'secrets.json'), 'utf8'));
  // 啟動前先用 artalk admin 設定同步用的管理員，資料庫與連接埠用環境變數傳入
  const admin = JSON.parse(readFileSync(join(dataDir, 'artalk', 'run', 'admin.json'), 'utf8'));
  assert.deepEqual(admin.args, ['--name', secrets.admin.name, '--email', secrets.admin.email, '--password', secrets.admin.password]);
  assert.deepEqual([admin.port, admin.db], [String(port), 'site']);
  assert.deepEqual(manager.adminSettings(), { adminName: secrets.admin.name, adminEmail: secrets.admin.email, adminPassword: secrets.admin.password });
  assert.equal(manager.internalUrl(), `http://127.0.0.1:${port}`);
  assert.match(manager.status().lines.join('\n'), /fake artalk started/);
  // 顏色碼去掉後才寫進網站的紀錄
  assert.ok(manager.status().lines.includes('ERROR colored line'));

  // 經過代理：去掉 /artalk、拿掉網站的 cookie、換掉 Origin；其他網站的來源被擋下
  const proxy = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    createArtalkProxy({ manager })(req, res, url.pathname.replace(/^\/artalk/, '') || '/', url.search);
  });
  await new Promise((resolve) => { proxy.listen(0, '127.0.0.1', resolve); });
  t.after(() => proxy.close());
  const base = `http://127.0.0.1:${proxy.address().port}`;
  const ok = await fetch(`${base}/artalk/api/v2/version`, { headers: { Cookie: 'session=secret' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { version: 'fake' });
  assert.equal((await fetch(`${base}/artalk/api/v2/version`, { headers: { Origin: 'https://evil.example' } })).status, 403);

  // 停用時停止，代理回應 503
  await gql('mutation { setExtensionEnabled(key: "ARTALK", enabled: false) { key } }');
  await manager.refresh();
  assert.equal(manager.status().status, 'stopped');
  assert.equal((await fetch(`${base}/artalk/api/v2/version`)).status, 503);
});

test('the proxy forwards to the upstream and answers 502 when it is gone', async (t) => {
  const seen = [];
  const upstream = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, cookie: req.headers.cookie, origin: req.headers.origin, forwarded: req.headers['x-forwarded-for'], body });
      if (req.url === '/sidebar') {
        res.writeHead(301, { Location: '/sidebar/' }).end();
        return;
      }
      res.writeHead(200, { 'Set-Cookie': 'x=1', 'Content-Type': 'application/json' }).end('{"ok":true}');
    });
  });
  await new Promise((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
  const port = upstream.address().port;
  const manager = { isRunning: () => true, port: () => port, status: () => ({ status: 'running', message: '' }) };
  const site = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    createArtalkProxy({ manager })(req, res, url.pathname.replace(/^\/artalk/, '') || '/', url.search);
  });
  await new Promise((resolve) => { site.listen(0, '127.0.0.1', resolve); });
  t.after(() => site.close());
  const base = `http://127.0.0.1:${site.address().port}`;

  const put = await fetch(`${base}/artalk/api/v2/users/3?x=1`, {
    method: 'PUT', body: 'hello', headers: { Origin: base, Cookie: 'session=secret', 'X-Forwarded-For': '6.6.6.6' },
  });
  assert.equal(put.status, 200);
  assert.equal(put.headers.get('set-cookie'), null);
  assert.deepEqual(seen.at(-1), { method: 'PUT', url: '/api/v2/users/3?x=1', cookie: undefined, origin: PROXY_ORIGIN, forwarded: '127.0.0.1', body: 'hello' });

  const redirect = await fetch(`${base}/artalk/sidebar`, { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), '/artalk/sidebar/');

  await new Promise((resolve) => { upstream.close(resolve); });
  assert.equal((await fetch(`${base}/artalk/api/v2/version`)).status, 502);
});

test('/artalk is answered by the site, and not found when the extension is disabled', async (t) => {
  t.after(() => gql('mutation { setExtensionEnabled(key: "ARTALK", enabled: true) { key } }'));
  // 測試的網站沒有啟動背景程式
  assert.equal((await fetch(`${app.base}/artalk/api/v2/version`)).status, 503);
  await gql('mutation { setExtensionEnabled(key: "ARTALK", enabled: false) { key } }');
  assert.equal((await fetch(`${app.base}/artalk/api/v2/version`)).status, 404);
});

test('a port already in use is reported instead of starting Artalk', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'artalk-port-'));
  const busy = createServer();
  await new Promise((resolve) => { busy.listen(0, '127.0.0.1', resolve); });
  const { port } = busy.address();
  await save({ mode: 'embedded', port });
  fakeInstall(dataDir);
  const manager = createEmbeddedArtalk({ db: app.db, dataDir, databaseUrl: 'postgres://u:p@127.0.0.1/site', autoInstall: false, log: () => {} });
  t.after(async () => {
    await manager.stop();
    busy.close();
    await save({ mode: 'embedded', port: 23366 });
    rmSync(dataDir, { recursive: true, force: true });
  });
  await until(() => manager.status().status === 'failed');
  assert.match(manager.status().message, new RegExp(`連接埠 ${port} 已經有其他程式在使用`));
  assert.equal(existsSync(join(dataDir, 'artalk', 'run', 'admin.json')), false); // 沒有執行 Artalk
});

test('restarting starts a new Artalk process right away', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'artalk-restart-'));
  const port = await freePort();
  await save({ mode: 'embedded', port });
  fakeInstall(dataDir);
  const manager = createEmbeddedArtalk({ db: app.db, dataDir, databaseUrl: 'postgres://u:p@127.0.0.1/site', autoInstall: false, log: () => {} });
  t.after(async () => {
    await manager.stop();
    await save({ mode: 'embedded', port: 23366 });
    rmSync(dataDir, { recursive: true, force: true });
  });
  await until(() => manager.isRunning());
  const started = manager.status().lines.filter((line) => line.includes('fake artalk started')).length;
  await manager.restart();
  assert.equal(manager.isRunning(), true);
  assert.equal(manager.status().lines.filter((line) => line.includes('fake artalk started')).length, started + 1);
  // 站點名稱、IP 屬地等以環境變數傳入的設定改了，就重新啟動；其他設定不用
  await save({ latestCount: 30 });
  await manager.refresh();
  assert.equal(manager.status().lines.filter((line) => line.includes('fake artalk started')).length, started + 1);
  await save({ site: '資源教室', ipRegion: true });
  await manager.refresh();
  assert.equal(manager.status().lines.filter((line) => line.includes('fake artalk started')).length, started + 2);
  await save({ site: '', ipRegion: false, latestCount: 20 });
  // 測試的網站沒有啟動內建的 Artalk，只能由 MANAGE_SITE_CONFIG 呼叫
  assert.equal((await gql('mutation { restartArtalk { status } }', {}, {})).errors[0].extensions.code, 'UNAUTHENTICATED');
});
