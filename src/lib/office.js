// Word 文件轉成 PDF，給內文的文件預覽用（瀏覽器只能直接顯示 PDF）。
// 需要伺服器安裝 LibreOffice；不在預設位置時用環境變數 SOFFICE_PATH 指定 soffice 的路徑
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, parse } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CANDIDATES = [
  process.env.SOFFICE_PATH,
  'soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
].filter(Boolean);
// 同一個設定資料夾同時只能有一個 LibreOffice 使用，所以一次只轉一份
const PROFILE = pathToFileURL(join(tmpdir(), 'resroom-libreoffice')).href;
let queue = Promise.resolve();

const runnable = (path) => access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK).then(() => true, () => false);

/** 候選的完整路徑：不是完整路徑的（soffice）到 PATH 裡找 */
async function resolveCandidate(candidate) {
  if (isAbsolute(candidate)) return (await runnable(candidate)) ? candidate : null;
  const names = process.platform === 'win32' ? [`${candidate}.exe`, candidate] : [candidate];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) if (await runnable(join(dir, name))) return join(dir, name);
  }
  return null;
}

/**
 * 找 soffice 的完整路徑，沒有安裝時是 null。只看檔案在不在，不執行它（Windows 上 soffice --version 不會結束）。
 * 只找一次：之後安裝 LibreOffice 要重新啟動伺服器
 */
let located = null;
const locate = () => (located ??= (async () => {
  for (const candidate of CANDIDATES) {
    const path = await resolveCandidate(candidate);
    if (path) return path;
  }
  return null;
})());

/** 啟動時檢查用：回傳找到的 soffice，沒有安裝時回傳 null */
export const findOffice = locate;

async function convert(input, dir) {
  const soffice = await locate();
  if (!soffice) throw new Error('伺服器沒有安裝 LibreOffice');
  await run(soffice, ['--headless', '--norestore', `-env:UserInstallation=${PROFILE}`, '--convert-to', 'pdf', '--outdir', dir, input], { timeout: 120_000, windowsHide: true });
}

/** 沒有安裝 LibreOffice 時，啟動訊息裡的安裝說明 */
export const OFFICE_HINT = process.platform === 'linux'
  ? 'Debian／Ubuntu 可執行：sudo apt install --no-install-recommends libreoffice-writer-nogui fonts-noto-cjk'
  : '請到 https://www.libreoffice.org/ 下載安裝';

/** 把 input 轉成 PDF 存到 output；沒有安裝 LibreOffice 或轉換失敗時丟出錯誤 */
export function convertToPdf(input, output) {
  const job = queue.then(async () => {
    // 轉在 output 旁邊的暫存資料夾，完成後才搬過去：同時有人在看時不會讀到寫到一半的檔案
    const dir = await mkdtemp(join(dirname(output), '.convert-'));
    try {
      await convert(input, dir);
      await rename(join(dir, `${parse(input).name}.pdf`), output);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  queue = job.catch(() => {});
  return job;
}
