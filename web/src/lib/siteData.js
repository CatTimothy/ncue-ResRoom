// 網站資料的 ZIP（src/site-files，和 seed/ 同樣的資料夾結構）。匯入前先在瀏覽器讀出內容摘要，讓管理員確認
import { EXTENSION_METAS } from '../extensions/meta.js';
import { includedParts, MANIFEST, SITE_DATA_PARTS } from '../shared/siteDataParts.js';
import { readZipEntry, readZipIndex, siteFilePaths, siteSummary } from '../shared/zipIndex.js';

/** 輸出與匯入網站資料的網址（src/http/site-data.js） */
export const SITE_DATA_URL = '/site-data';

/** 輸出網站資料的網址，例如 /site-data?parts=pages,announcements */
export const siteDataUrl = (parts) => `${SITE_DATA_URL}?parts=${parts.join(',')}`;

/** 和 src/lib/permissions.js 的 SITE_DATA_PERMISSIONS 一致：系統擴充功能的權限，加上頁面與網站設定 */
export const SITE_DATA_PERMISSIONS = [
  ...EXTENSION_METAS.filter((meta) => meta.system).flatMap((meta) => Object.keys(meta.permissions ?? {})),
  'MANAGE_PAGES',
  'MANAGE_SITE_CONFIG',
];

// 有數量的項目：[項目, 數量的欄位, 名稱, 單位]
const COUNTED = {
  pages: [['pages', '頁面', '個']],
  announcements: [['announcements', '公告', '則']],
  albums: [['albums', '相簿', '本'], ['photos', '相簿照片', '張']],
  documents: [['documents', '文件', '份']],
};

/** 瀏覽器內建的 DecompressionStream 解開壓縮過的檔案 */
const inflate = async (data) => new Uint8Array(
  await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(),
);

/**
 * 讀出 ZIP 的內容摘要：{ parts: 包含的項目, counts: 各類內容的數量 }；不是網站資料時丟出錯誤。
 * 包含哪些項目寫在 site-data.json（見 siteDataParts.js），沒有時用檔案判斷
 */
export async function readSiteData(file) {
  const readAt = async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  const entries = await readZipIndex(file.size, readAt);
  const paths = siteFilePaths(entries.map((entry) => entry.name));
  let manifest = null;
  if (paths.has(MANIFEST)) {
    const bytes = await readZipEntry(entries.find((entry) => entry.name === paths.get(MANIFEST)), readAt, inflate);
    try {
      manifest = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error(`「${MANIFEST}」不是正確的 JSON。`);
    }
  }
  return { parts: includedParts(manifest, paths.keys()), counts: siteSummary(paths.keys()) };
}

/** 包含的項目，例如「3 個頁面、0 則公告、網站設定與頁首選單」 */
export const partsText = ({ parts, counts }) => parts
  .flatMap((part) => COUNTED[part]?.map(([key, label, unit]) => `${counts[key] ?? 0} ${unit}${label}`) ?? [SITE_DATA_PARTS[part]])
  .join('、');

/** 匯入前的確認文字 */
export function importQuestion(summary) {
  const kept = Object.keys(SITE_DATA_PARTS).filter((part) => !summary.parts.includes(part)).map((part) => SITE_DATA_PARTS[part]);
  return `這份網站資料包含：${partsText(summary)}。\n\n`
    + `匯入後，目前網站的這些項目會被取代，無法復原${kept.length ? `；沒有包含的項目（${kept.join('、')}）維持原狀` : ''}。建議先輸出目前的網站資料留存。\n\n`
    + (summary.parts.includes('users') ? '不在這份資料裡的帳號會被刪除；密碼不同的帳號（包括你自己的）要用資料裡的密碼重新登入。\n\n' : '')
    + '確定要匯入嗎？';
}
