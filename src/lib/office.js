// Word 文件轉成 PDF，給內文的文件預覽用（瀏覽器只能直接顯示 PDF）。
// 需要伺服器安裝 LibreOffice；不在預設位置時用環境變數 SOFFICE_PATH 指定 soffice 的路徑
import { execFile } from 'node:child_process';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const COMMANDS = [
  process.env.SOFFICE_PATH,
  'soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
].filter(Boolean);
// 同一個設定資料夾同時只能有一個 LibreOffice 使用，所以一次只轉一份
const PROFILE = pathToFileURL(join(tmpdir(), 'resroom-libreoffice')).href;
let queue = Promise.resolve();
/** 找到的 soffice；找過都沒有時是 false */
let command = null;

async function convert(input, dir) {
  const args = ['--headless', '--norestore', `-env:UserInstallation=${PROFILE}`, '--convert-to', 'pdf', '--outdir', dir, input];
  for (const candidate of command ? [command] : COMMANDS) {
    try {
      await run(candidate, args, { timeout: 120_000, windowsHide: true });
      command = candidate;
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  command = false;
}

/** 把 input 轉成 PDF 存到 output；沒有安裝 LibreOffice 或轉換失敗時丟出錯誤 */
export function convertToPdf(input, output) {
  const job = queue.then(async () => {
    if (command === false) throw new Error('伺服器沒有安裝 LibreOffice');
    // 轉在 output 旁邊的暫存資料夾，完成後才搬過去：同時有人在看時不會讀到寫到一半的檔案
    const dir = await mkdtemp(join(dirname(output), '.convert-'));
    try {
      await convert(input, dir);
      if (command === false) throw new Error('伺服器沒有安裝 LibreOffice');
      await rename(join(dir, `${parse(input).name}.pdf`), output);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  queue = job.catch(() => {});
  return job;
}
