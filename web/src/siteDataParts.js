// 網站資料（src/site-files）可以選擇輸出的項目。前端的輸出視窗與伺服器的輸出、匯入共用
// 匯入時只取代資料裡有的項目，其他的維持原狀；哪些項目有包含寫在 site-data.json

/** 項目代號 → 顯示名稱；順序就是畫面上的順序 */
export const SITE_DATA_PARTS = {
  pages: '頁面',
  announcements: '公告',
  albums: '相簿與照片',
  documents: '文件',
  config: '網站設定與頁首選單',
  extensions: '擴充功能的啟用狀態',
  visits: '訪問統計',
  users: '帳號與密碼',
};

/** 依 SITE_DATA_PARTS 的順序列出 names 裡認得的項目 */
export const orderParts = (names) => Object.keys(SITE_DATA_PARTS).filter((part) => names.includes(part));

/** 預設勾選的項目：帳號（含密碼雜湊）要特別勾選 */
export const DEFAULT_PARTS = Object.keys(SITE_DATA_PARTS).filter((part) => part !== 'users');

/** 記錄包含哪些項目的檔案：{ "parts": ["pages", ...] } */
export const MANIFEST = 'site-data.json';

// 舊版輸出的資料不一定有的項目：有這個檔案才算包含
const OPTIONAL_FILES = { visits: 'visits.json', users: 'users.json' };

/**
 * 這份資料包含的項目。有 site-data.json 時照它寫的；沒有時（seed/、舊版輸出的資料）是所有內容，
 * 訪問統計與帳號則看有沒有 visits.json、users.json
 */
export function includedParts(manifest, paths) {
  if (Array.isArray(manifest?.parts)) return orderParts(manifest.parts);
  const list = [...paths];
  return Object.keys(SITE_DATA_PARTS).filter((part) => !OPTIONAL_FILES[part] || list.includes(OPTIONAL_FILES[part]));
}
