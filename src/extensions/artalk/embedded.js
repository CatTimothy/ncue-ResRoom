// 內建的 Artalk：擴充功能啟用、而且「執行方式」是內建時，由本網站下載（./install.js）、啟動並管理 Artalk 的程式。
// Artalk 只聽 127.0.0.1，瀏覽器經過 ./proxy.js 的 /artalk 存取，和網站同一個網域。
// 留言存在網站的 PostgreSQL（資料表前綴 atk_）；APP_KEY 與同步帳號用的管理員在第一次啟動時隨機產生，存在 DATA_DIR/artalk/secrets.json
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { extensionStates } from '../state.js';
import { getLimits } from '../../lib/limits.js';
import { artalkSiteName } from '../../../web/src/extensions/artalk/meta.js';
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
/**
 * IP 屬地的資料庫檔案（設定的 ipRegionFile）：沒有設定時是 DATA_DIR/artalk/ip2region.xdb；
 * 檔名或相對路徑從 DATA_DIR/artalk 算起，絕對路徑照用
 */
export function ipRegionFile(dataDir, file = '') {
  const name = file.trim() || 'ip2region.xdb';
  return isAbsolute(name) ? name : resolve(artalkDir(resolve(dataDir)), name);
}

/** 這些設定改變時要重新啟動 Artalk（它們以環境變數傳入） */
const restartKey = (settings) => JSON.stringify([settings.port, artalkSiteName(settings), settings.ipRegion, settings.ipRegionFile, settings.ipRegionPrecision, settings.captcha, settings.requestLog]);

export function artalkEnv({ port, secrets, databaseUrl, siteUrl, sessionDays, imageDir, workdir, logFile, settings = {}, ipRegionPath = '' }) {
  return {
    PATH: process.env.PATH ?? '',
    // Artalk 找不到資料夾時會用家目錄（~/.local、~/.config）；主機的其他位置可能是唯讀的，所以都指到 DATA_DIR 裡
    HOME: workdir,
    XDG_CONFIG_HOME: join(workdir, '.config'),
    XDG_DATA_HOME: join(workdir, '.local', 'share'),
    XDG_CACHE_HOME: join(workdir, '.cache'),
    ATK_HOST: '127.0.0.1',
    ATK_PORT: String(port),
    ATK_APP_KEY: secrets.appKey,
    ATK_LOCALE: 'zh-TW',
    ATK_TIMEZONE: 'Asia/Taipei',
    // 預設站點：設定的站點名稱，沒有填時是「本站」
    ATK_SITE_DEFAULT: artalkSiteName({ ...settings, mode: 'embedded' }),
    // IP 屬地：資料庫檔案放在 DATA_DIR/artalk/ip2region.xdb，Artalk 找不到時自己關閉這個功能
    ATK_IP_REGION_ENABLED: String(Boolean(settings.ipRegion)),
    ATK_IP_REGION_DB_PATH: ipRegionPath,
    ATK_IP_REGION_PRECISION: settings.ipRegionPrecision ?? 'province',
    // 驗證碼：Artalk 預設開啟，這裡預設關閉（設定的 captcha）
    ATK_CAPTCHA_ENABLED: String(Boolean(settings.captcha)),
    ATK_SITE_URL: siteUrl ?? '',
    ATK_TRUSTED_DOMAINS: PROXY_ORIGIN,
    // Artalk 的登入和網站的登入一樣久，同步的權杖不會先過期
    ATK_LOGIN_TIMEOUT: String(sessionDays * 24 * 60 * 60),
    ATK_HTTP_PROXY_HEADER: 'X-Forwarded-For',
    // 關閉時 Artalk 完全不記錄（連請求與錯誤都不會輸出）。開啟時同時輸出到網站的紀錄（journalctl）與 DATA_DIR/artalk/artalk.log
    ATK_LOG_ENABLED: 'true',
    ATK_LOG_FILENAME: logFile,
    // Artalk 平常只記錄警告與錯誤；除錯模式才會記錄每個請求（含訪客 IP，也包含 SQL，很多）
    ATK_DEBUG: String(Boolean(settings.requestLog)),
    // 上傳的圖片網址要加上 /artalk 才會經過代理
    // 留言者上傳的圖片存在 DATA_DIR/artalk/images，跟著 DATA_DIR 備份
    ATK_IMG_UPLOAD_PATH: imageDir,
    ATK_IMG_UPLOAD_PUBLIC_PATH: `${PUBLIC_PREFIX}/static/images/`,
    ...databaseEnv(databaseUrl),
  };
}

/** 127.0.0.1 的這個連接埠能不能用（沒有其他程式在用） */
export function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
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
 * install、spawnImpl、fetchImpl 讓測試可以換成假的；autoInstall 為 false 時不自動下載；onReady 在 Artalk 開始服務後呼叫
 */
export function createEmbeddedArtalk({
  db, dataDir, databaseUrl, siteUrl = null,
  autoInstall = true, install = installArtalk, spawnImpl = spawn, fetchImpl = globalThis.fetch, onReady = () => {},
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
  let runningKey = null; // 目前的程式啟動時的 restartKey
  let lastSettings = null; // 最近一次讀到的設定（狀態顯示用）
  let stopping = false;
  let closed = false;
  let restartDelay = 1000;
  let restartTimer = null;
  let installing = null;
  let busy = Promise.resolve();
  let secrets = null;

  const setStatus = (status, message = '') => Object.assign(state, { status, message });
  const remember = (raw) => {
    // 去掉顏色碼，journalctl 裡才不會出現 ␛[31m
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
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
    const configFile = join(workdir, 'artalk.yml');
    // 這兩個參數要放在指令名稱前面：放在 gen config <檔案> 後面時 Artalk 讀不到 -w，會改用家目錄
    const common = ['-w', workdir, '-c', configFile];
    port = settings.port;
    runningKey = restartKey(settings);
    // 最常見的啟動失敗：同一台主機另外架設的 Artalk 已經用了預設的 23366
    if (!(await isPortFree(port))) {
      setStatus('failed', `連接埠 ${port} 已經有其他程式在使用（例如另外架設的 Artalk），請在設定改用其他連接埠，或執行方式改為外部`);
      scheduleRestart();
      return;
    }
    // 舊版沒有指定位置時，圖片存在 Artalk 預設的 run/data/artalk-img，搬到新的位置
    const imageDir = join(dir, 'images');
    const oldImageDir = join(workdir, 'data', 'artalk-img');
    if (!existsSync(imageDir) && existsSync(oldImageDir)) renameSync(oldImageDir, imageDir);
    mkdirSync(imageDir, { recursive: true });
    const env = artalkEnv({ port, secrets, databaseUrl, siteUrl, imageDir, workdir, logFile: join(dir, 'artalk.log'), settings, ipRegionPath: ipRegionFile(dataRoot, settings.ipRegionFile), sessionDays: (await getLimits(db)).sessionDays });
    setStatus('starting');
    // 設定檔用 Artalk 自己產生的預設值（沒有寫到的項目會是 0，例如登入有效時間），網站的設定再用 ATK_ 環境變數蓋過。
    // 給 -c 指定位置，Artalk 才不會到使用者的家目錄產生設定檔。舊版留下的空白設定檔也換掉
    if (!existsSync(configFile) || readFileSync(configFile, 'utf8').startsWith('# 設定由網站')) {
      try {
        await runOnce(spawnImpl, binary, [...common, 'gen', 'config', configFile, '-f'], { cwd: workdir, env });
      } catch (error) {
        setStatus('failed', `無法產生 Artalk 的設定檔：${error.message}`);
        scheduleRestart();
        return;
      }
    }
    // 每次啟動都把同步用的管理員設成 secrets.json 的資料（不存在時建立）
    try {
      const { name, email, password } = secrets.admin;
      await runOnce(spawnImpl, binary, [...common, 'admin', '--name', name, '--email', email, '--password', password], { cwd: workdir, env });
    } catch (error) {
      setStatus('failed', `無法建立同步用的 Artalk 管理員：${error.message}`);
      scheduleRestart();
      return;
    }
    if (closed || stopping) return;

    const current = spawnImpl(binary, [...common, 'server'], { cwd: workdir, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
      // 附上最後一行輸出，通常就是失敗的原因
      const reason = state.lines.at(-1)?.trim();
      setStatus('failed', `Artalk 意外結束（${signal ?? `結束代碼 ${code}`}${reason ? `：${reason}` : ''}），${restartDelay / 1000} 秒後重新啟動`);
      scheduleRestart();
    });

    if (await waitReady(current)) {
      setStatus('running');
      onReady();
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
      if (settings) lastSettings = settings;
      if (!settings) {
        await stopChild();
        setStatus('stopped');
        return;
      }
      if (child && runningKey === restartKey(settings)) return;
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
    /** 立刻重新啟動（設定視窗的按鈕）：停止目前的程式，不等重試的延遲；下載失敗的也會再下載一次 */
    restart() {
      busy = busy.then(async () => {
        clearTimeout(restartTimer);
        restartTimer = null;
        restartDelay = 1000;
        await stopChild();
        setStatus('stopped');
      });
      return reconcile();
    },
    isRunning: () => state.status === 'running',
    internalUrl: () => `http://127.0.0.1:${port}`,
    port: () => port,
    /** 目前設定的 IP 屬地資料庫檔案 */
    ipRegionPath: () => ipRegionFile(dataRoot, lastSettings?.ipRegionFile),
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
