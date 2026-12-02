// 更新到 GitHub 上最新的版本，說明見 docs/release.md
//
//   npm run update             下載、檢查 GPG 簽章、安裝；設定了 UPDATE_RESTART 時接著執行它來重新啟動
//   npm run update -- --check  只檢查有沒有新版本
//
// 只信任這裡已經安裝的 release-key.asc：下載的檔案不會取代它，所以就算 GitHub 帳號或發布流程被入侵，沒有私鑰也無法更新這個網站
import { execFileSync, execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LATEST = 'https://api.github.com/repos/CatTimothy/ncue-ResRoom/releases/latest';
const KEY = 'release-key.asc';
/** 會被新版本取代的項目；.env、data 與 release-key.asc 不動 */
const MANAGED = ['docs', 'node_modules', 'public', 'seed', 'src', 'web', 'LICENSE', 'README.md', 'package-lock.json', 'package.json'];

const versionOf = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;

function isNewer(next, current) {
  const [a, b] = [next, current].map((version) => version.split('.').map(Number));
  const index = a.findIndex((part, i) => part !== b[i]);
  return index >= 0 && a[index] > b[index];
}

async function download(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'resroom-updater' } });
  if (!response.ok) throw new Error(`下載失敗（${response.status}）：${url}`);
  return response;
}

/** 在 dir 裡用 key 檢查 archive 的簽章；不使用這台電腦的 GPG 鑰匙圈 */
function verifySignature({ dir, key, archive, signature }) {
  const home = mkdtempSync(join(tmpdir(), 'resroom-gpg-'));
  // 用相對路徑執行，Windows 的 gpg 才不會看不懂磁碟機代號
  const gpg = (...args) => execFileSync('gpg', ['--homedir', '.', '--batch', '--status-fd', '1', ...args], { cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    copyFileSync(key, join(home, 'key.asc'));
    copyFileSync(join(dir, archive), join(home, 'archive'));
    copyFileSync(join(dir, signature), join(home, 'archive.asc'));
    gpg('--import', 'key.asc');
    const status = gpg('--verify', 'archive.asc', 'archive');
    // 過期或撤銷的金鑰是 EXPKEYSIG、REVKEYSIG，不是 GOODSIG
    if (!/^\[GNUPG:\] GOODSIG /m.test(status) || !/^\[GNUPG:\] VALIDSIG /m.test(status)) throw new Error('簽章無效');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('找不到 gpg，請先安裝 GnuPG');
    throw new Error(`GPG 簽章檢查失敗，沒有更新。${error.stderr?.trim() || error.message}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** 這裡有、新版本沒有的擴充功能：更新會刪掉它們，public/ 也不包含它們的畫面 */
const customExtensions = (root, staging) => readdirSync(join(root, 'src/extensions'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !existsSync(join(staging, 'src/extensions', entry.name)))
  .map((entry) => entry.name);

/** 換上新版本；中途失敗時全部還原。原本的檔案留在 previous */
function swap(root, staging, previous) {
  rmSync(previous, { recursive: true, force: true });
  mkdirSync(previous, { recursive: true });
  const undo = [];
  const move = (from, to) => {
    if (!existsSync(from)) return;
    renameSync(from, to);
    undo.unshift(() => renameSync(to, from));
  };
  try {
    for (const name of MANAGED) {
      move(join(root, name), join(previous, name));
      move(join(staging, name), join(root, name));
    }
  } catch (error) {
    for (const step of undo) step();
    throw new Error(`無法取代檔案，已還原：${error.message}。Windows 請先停止伺服器再更新`);
  }
}

/** 回傳安裝的版本；沒有新版本（或只檢查）時是 null */
export async function update({ root = ROOT, latestUrl = LATEST, check = false, log = console.log } = {}) {
  const current = versionOf(root);
  const release = await (await download(latestUrl)).json();
  const version = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
  if (!version) throw new Error(`看不懂的版本：${release.tag_name}`);
  if (!isNewer(version, current)) {
    log(`已是最新版本 ${current}`);
    return null;
  }
  log(`有新版本 ${version}（目前 ${current}）`);
  if (check) return null;

  if (existsSync(join(root, '.git'))) throw new Error('這是 git 的工作目錄，請改用 git pull 更新');
  const key = join(root, KEY);
  if (!existsSync(key)) throw new Error(`找不到 ${KEY}，無法檢查簽章`);

  const work = join(root, '.update');
  const staging = join(work, 'staging');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const archive = `ncue-resroom-v${version}.tar.gz`;
    for (const name of [archive, `${archive}.asc`]) {
      const asset = release.assets.find((item) => item.name === name);
      if (!asset) throw new Error(`這個版本沒有 ${name}`);
      writeFileSync(join(work, name), Buffer.from(await (await download(asset.browser_download_url)).arrayBuffer()));
    }
    verifySignature({ dir: work, key, archive, signature: `${archive}.asc` });
    log('GPG 簽章正確');

    execFileSync('tar', ['-xzf', `../${archive}`], { cwd: staging });
    // 簽過章的舊版本換個名字重新上傳，也不能拿來降級
    if (versionOf(staging) !== version) throw new Error(`檔案裡的版本是 ${versionOf(staging)}，不是 ${version}`);
    const custom = customExtensions(root, staging);
    if (custom.length) throw new Error(`這個網站有自己的擴充功能（${custom.join('、')}），請改用 git 更新並重新建置`);

    // 由 npm run 執行時才有 npm_execpath；直接執行 npm 在 Windows 需要 shell
    if (!process.env.npm_execpath) throw new Error('請用 npm run update 執行');
    execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: staging, stdio: ['ignore', 'ignore', 'inherit'] });

    swap(root, staging, join(work, 'previous'));
  } finally {
    rmSync(staging, { recursive: true, force: true });
    for (const name of readdirSync(work)) if (name.startsWith('ncue-resroom-')) rmSync(join(work, name));
  }
  log(`已更新到 ${version}，原本的檔案在 .update/previous`);
  return version;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const version = await update({ check: process.argv.includes('--check') });
    if (version && process.env.UPDATE_RESTART) execSync(process.env.UPDATE_RESTART, { stdio: 'inherit' });
    else if (version) console.log('請重新啟動伺服器');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
