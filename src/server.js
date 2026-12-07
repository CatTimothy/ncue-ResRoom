import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { findOffice, OFFICE_HINT } from './lib/office.js';
import { DEFAULT_USER, defaultPasswordUsers, ensureDefaultUser } from './lib/password.js';

/** 結束網站：停止接受連線、停止背景程式（例如內建的 Artalk）再結束 */
let shutdown = async () => process.exit(0);

/**
 * 網站設定的「重新啟動」（src/graphql/system.js）。Node 不能自己重新啟動，要靠外面的程式：
 * UPDATE_RESTART（例如 systemctl restart resroom）優先；RESTART_ON_EXIT=1 時以結束代碼 75 結束，
 * 由 systemd（Restart=always 或 on-failure）等重新啟動。都沒有設定時不提供
 */
function createRestart() {
  const command = process.env.UPDATE_RESTART?.trim();
  if (command) {
    return {
      method: 'command',
      // 和網站分開執行：重新啟動的指令會結束這個程式
      run: () => spawn(command, { shell: true, detached: true, stdio: 'ignore' }).unref(),
    };
  }
  if (process.env.RESTART_ON_EXIT === '1') return { method: 'exit', run: () => shutdown(75) };
  return null;
}

// 啟動時的檢查（資料庫、上傳資料夾的權限）失敗就直接結束，不要等到使用時才出錯
const { server, db, stopServices } = await createApp({
  databaseUrl: process.env.DATABASE_URL,
  dataDir: process.env.DATA_DIR || './data',
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  production: process.env.NODE_ENV === 'production',
  siteUrl: process.env.SITE_URL || null,
  services: true,
  restart: createRestart(),
  // 網站前面有幾層反向代理（nginx、CDN 等），用來取得訪客真正的 IP；直接面對訪客時是 0
  trustProxy: Number(process.env.TRUST_PROXY) || 0,
  // 代理放訪客 IP 的標頭，例如 Cloudflare 的 CF-Connecting-IP；要和 TRUST_PROXY 一起設定
  clientIpHeader: process.env.CLIENT_IP_HEADER?.trim() || '',
  allowedOrigins: (process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
}).catch((error) => {
  console.error(`無法啟動：${error.message}`);
  process.exit(1);
});

// 還沒有任何使用者時建立預設帳號；預設密碼是公開的，還有帳號在使用時每次啟動都提醒（登入時的提醒在 src/graphql/auth.js）
if (await ensureDefaultUser(db)) console.warn(`已建立預設帳號 ${DEFAULT_USER.username}，密碼是 ${DEFAULT_USER.password}。`);
const unsafeUsers = await defaultPasswordUsers(db);
if (unsafeUsers.length) console.warn(`警告：以下帳號還在使用預設密碼，請立刻登入並在「帳號設定」更改：${unsafeUsers.join('、')}`);

// Word 文件的預覽要用 LibreOffice 轉成 PDF；沒有安裝時網站照常運作，只是 Word 無法預覽。在背景檢查，不拖慢啟動
findOffice().then((found) => {
  if (!found) console.warn(`提醒：找不到 LibreOffice，內文的 Word 文件無法預覽（PDF 不受影響）。${OFFICE_HINT}；安裝在其他位置時用環境變數 SOFFICE_PATH 指定 soffice 的路徑，安裝後重新啟動伺服器。`);
});

// 結束時一起停止背景程式（例如內建的 Artalk），不要留下沒人管的程式
shutdown = async (code = 0) => {
  server.close();
  server.closeAllConnections();
  await stopServices();
  process.exit(code);
};
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown(0));

const port = Number(process.env.PORT) || 4000;
server.listen(port, () => console.log(`網站：http://localhost:${port}/，GraphQL API：http://localhost:${port}/graphql`));
