// 內建的 Artalk：擴充功能啟用、而且「執行方式」是內建時，由本網站下載（./install.js）、啟動並管理 Artalk 的程式。
// Artalk 只聽 127.0.0.1，瀏覽器經過 ./proxy.js 的 /artalk 存取，和網站同一個網域。
// 留言存在網站的 PostgreSQL（資料表前綴 atk_）；APP_KEY 與同步帳號用的管理員在第一次啟動時隨機產生，存在 DATA_DIR/artalk/secrets.json
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { extensionStates } from '../state.js';
import { getLimits } from '../../lib/limits.js';
import { EMBEDDED_SITE } from '../../../web/src/extensions/artalk/meta.js';
import { artalkBinary, artalkDir, installArtalk, isInstalled, unsupportedReason } from './install.js';

/** 代理轉給 Artalk 的 Origin：./proxy.js 先自己檢查來源，再換成這個值，Artalk 只信任它 */
export const PROXY_ORIGIN = 'http://resroom.internal';
/** 瀏覽器存取內建 Artalk 的網址前綴 */
export const PUBLIC_PREFIX = '/artalk';

const RECHECK_MS = 15_000; // 定期確認設定（啟用、執行方式、連接埠）有沒有改變
const READY_TIMEOUT_MS = 20_000;
const MAX_LOG_LINES = 20;

/** 每個網站（資料庫連線）的內建 Artalk，給 ./sync.js、./status.js 使用 */
const managers = new WeakMap();
export const embeddedArtalkOf = (db) => managers.get(db) ?? null;

/**
 * 同步帳號用的設定：內建時換成內建 Artalk 的內部網址與管理員；內建的還沒準備好時 server 是空字串（不同步）。
 * 外部時原樣回傳
 */
export function resolveArtalkSettings(db, settings) {
  if (settings.mode !== 'embedded') return settings;
  const manager = embeddedArtalkOf(db);
  if (!manager?.isRunning()) return { ...settings, server: '' };
  return { ...settings, server: manager.internalUrl(), ...manager.adminSettings() };
}

/** 讀取或第一次產生 APP_KEY 與管理員；權限 0600 */
function loadSecrets(dir) {
  const file = join(dir, 'secrets.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const secrets = {
    appKey: randomBytes(32).toString('base64url'),
    admin: { name: '網站同步', email: 'sync@resroom.local', password: randomBytes(24).toString('base64url') },
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
  return secrets;
}

/** DATABASE_URL → Artalk 的資料庫設定 */
export function databaseEnv(databaseUrl) {
  const url = new URL(databaseUrl);
  const ssl = ['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode'));
  return {
    ATK_DB_TYPE: 'pgsql',
    ATK_DB_HOST: url.hostname || 'localhost',
    ATK_DB_PORT: url.port || '5432',
    ATK_DB_USER: decodeURIComponent(url.username),
    ATK_DB_PASSWORD: decodeURIComponent(url.password),
    ATK_DB_NAME: decodeURIComponent(url.pathname.slice(1)),
    ATK_DB_SSL: String(ssl),
    // 不用 artalk_，以免和網站自己的 artalk_badges 撞名
    ATK_DB_TABLE_PREFIX: 'atk_',
  };
}

/**
 * Artalk 的設定全部用環境變數傳入（對應 artalk.yml 的欄位，前綴 ATK_），不寫設定檔。
 * 只傳必要的環境變數，網站自己的 DATABASE_URL 等不會帶過去
 */
export function artalkEnv({ port, secrets, databaseUrl, siteUrl, sessionDays }) {
  return {
    PATH: process.env.PATH ?? '',
    ATK_HOST: '127.0.0.1',
    ATK_PORT: String(port),
    ATK_APP_KEY: secrets.appKey,
    ATK_LOCALE: 'zh-TW',
    ATK_TIMEZONE: 'Asia/Taipei',
    ATK_SITE_DEFAULT: EMBEDDED_SITE,
    ATK_SITE_URL: siteUrl ?? '',
    ATK_TRUSTED_DOMAINS: PROXY_ORIGIN,
    // Artalk 的登入和網站的登入一樣久，同步的權杖不會先過期
    ATK_LOGIN_TIMEOUT: String(sessionDays * 24 * 60 * 60),
    ATK_HTTP_PROXY_HEADER: 'X-Forwarded-For',
    ATK_LOG_ENABLED: 'false', // 輸出由網站接收
    // 上傳的圖片網址要加上 /artalk 才會經過代理
    ATK_IMG_UPLOAD_PUBLIC_PATH: `${PUBLIC_PREFIX}/static/images/`,
    ...databaseEnv(databaseUrl),
  };
}

/** 執行一次 Artalk 的指令並等它結束；失敗時丟出含輸出的錯誤 */
function runOnce(spawnImpl, binary, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(binary, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout?.on('data', (chunk) => { output += chunk; });
    child.stderr?.on('data', (chunk) => { output += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(output) : reject(new Error(output.trim().split('\n').slice(-3).join(' ') || `結束代碼 ${code}`))));
  });
}

/**
 * 建立並開始管理內建的 Artalk。
 * install、spawnImpl、fetchImpl 讓測試可以換成假的；autoInstall 為 false 時不自動下載
 */
export function createEmbeddedArtalk({
  db, dataDir, databaseUrl, siteUrl = null,
  autoInstall = true, install = installArtalk, spawnImpl = spawn, fetchImpl = globalThis.fetch,
  log = (line) => console.log(`[artalk] ${line}`),
}) {
  // DATA_DIR 可能是相對路徑（./data）；Artalk 以 run 資料夾為工作目錄執行，相對路徑會找不到執行檔
  const dataRoot = resolve(dataDir);
  const dir = artalkDir(dataRoot);
  const binary = artalkBinary(dataRoot);
  const workdir = join(dir, 'run');
  const state = { status: 'stopped', message: '', lines: [] };
  let child = null;
  let port = null;
  let stopping = false;
  let closed = false;
  let restartDelay = 1000;
  let restartTimer = null;
  let installing = null;
  let busy = Promise.resolve();
  let secrets = null;

  const setStatus = (status, message = '') => Object.assign(state, { status, message });
  const remember = (line) => {
    if (!line.trim()) return;
    state.lines.push(line);
    if (state.lines.length > MAX_LOG_LINES) state.lines.shift();
    log(line);
  };

  /** 依目前的設定，內建的 Artalk 該不該執行；該執行時回傳設定 */
  async function desired() {
    const artalk = (await extensionStates(db)).find(({ extension }) => extension.key === 'ARTALK');
    return artalk?.enabled && artalk.settings.mode === 'embedded' ? artalk.settings : null;
  }

  async function waitReady(expectedChild) {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline && child === expectedChild) {
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}/api/v2/version`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) return true;
      } catch {
        // 還沒開始接受連線
      }
      await new Promise((resolve) => { setTimeout(resolve, 300); });
    }
    return false;
  }

  async function start(settings) {
    secrets ??= loadSecrets(dir);
    mkdirSync(workdir, { recursive: true });
    // 設定都用環境變數；給一個空的設定檔，Artalk 才不會到使用者的家目錄產生預設的設定檔
    const configFile = join(workdir, 'artalk.yml');
    if (!existsSync(configFile)) writeFileSync(configFile, '# 設定由網站用 ATK_ 環境變數傳入，見 src/extensions/artalk/embedded.js\n');
    const common = ['-w', workdir, '-c', configFile];
    port = settings.port;
    const env = artalkEnv({ port, secrets, databaseUrl, siteUrl, sessionDays: (await getLimits(db)).sessionDays });
    setStatus('starting');
    // 每次啟動都把同步用的管理員設成 secrets.json 的資料（不存在時建立）
    try {
      const { name, email, password } = secrets.admin;
      await runOnce(spawnImpl, binary, ['admin', ...common, '--name', name, '--email', email, '--password', password], { cwd: workdir, env });
    } catch (error) {
      setStatus('failed', `無法建立同步用的 Artalk 管理員：${error.message}`);
      scheduleRestart();
      return;
    }
    if (closed || stopping) return;

    const current = spawnImpl(binary, ['server', ...common], { cwd: workdir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child = current;
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(remember);
    };
    current.stdout?.on('data', onData);
    current.stderr?.on('data', onData);
    current.on('error', (error) => remember(`無法執行：${error.message}`));
    current.on('exit', (code, signal) => {
      if (child !== current) return;
      child = null;
      if (stopping || closed) {
        setStatus('stopped');
        return;
      }
      setStatus('failed', `Artalk 意外結束（${signal ?? `結束代碼 ${code}`}），${restartDelay / 1000} 秒後重新啟動`);
      scheduleRestart();
    });

    if (await waitReady(current)) {
      setStatus('running');
      restartDelay = 1000;
    } else if (child === current) {
      setStatus('failed', `Artalk 在 ${READY_TIMEOUT_MS / 1000} 秒內沒有開始服務，請看下方的輸出`);
      current.kill();
    }
  }

  function scheduleRestart() {
    if (closed || restartTimer) return;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      reconcile();
    }, restartDelay);
    restartTimer.unref?.();
    restartDelay = Math.min(restartDelay * 2, 60_000);
  }

  function stopChild() {
    if (!child) return Promise.resolve();
    const current = child;
    stopping = true;
    return new Promise((resolve) => {
      current.once('exit', () => {
        stopping = false;
        resolve();
      });
      current.kill('SIGTERM');
      setTimeout(() => current.kill('SIGKILL'), 5000).unref?.();
    });
  }

  /** 讓實際的狀態符合設定；同時只會有一個在進行 */
  function reconcile() {
    busy = busy.then(async () => {
      if (closed) return;
      const settings = await desired();
      if (!settings) {
        await stopChild();
        setStatus('stopped');
        return;
      }
      if (child && port === settings.port) return;
      if (child) await stopChild();
      const unsupported = unsupportedReason();
      if (unsupported) {
        setStatus('unsupported', unsupported);
        return;
      }
      if (!isInstalled(dataRoot)) {
        if (!autoInstall) {
          setStatus('missing', '還沒有下載 Artalk，請在網站主機執行 npm run artalk:install');
          return;
        }
        setStatus('installing', '正在下載 Artalk…');
        installing ??= install({ dataDir: dataRoot, log: remember }).finally(() => { installing = null; });
        try {
          await installing;
        } catch (error) {
          setStatus('missing', `${error.message}。也可以在網站主機執行 npm run artalk:install`);
          scheduleRestart();
          return;
        }
      }
      await start(settings);
    }).catch((error) => {
      setStatus('failed', error.message);
      console.error(error);
    });
    return busy;
  }

  const timer = setInterval(reconcile, RECHECK_MS);
  timer.unref?.();

  const manager = {
    /** 設定改變後呼叫（網站內容改變時也會呼叫），立刻檢查要不要啟動、停止或重新啟動 */
    refresh: reconcile,
    isRunning: () => state.status === 'running',
    internalUrl: () => `http://127.0.0.1:${port}`,
    port: () => port,
    adminSettings: () => ({ adminName: secrets.admin.name, adminEmail: secrets.admin.email, adminPassword: secrets.admin.password }),
    status: () => ({ ...state, lines: [...state.lines] }),
    async stop() {
      closed = true;
      clearInterval(timer);
      clearTimeout(restartTimer);
      await busy.catch(() => {});
      await stopChild();
    },
  };
  managers.set(db, manager);
  reconcile();
  return manager;
}
