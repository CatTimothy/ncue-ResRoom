// 擴充功能的啟用狀態與細項設定（資料庫的 extensions 資料表）。清單在 ./index.js（自動產生）
import { settingsOf } from '../../web/src/shared/extensionSettings.js';
import { EXTENSIONS } from './index.js';

/** 所有擴充功能，依順序 [{ extension, enabled, settings }]。資料表沒有記錄的視為啟用，沒有儲存的設定用預設值 */
export async function extensionStates(db) {
  const rows = new Map((await db.prepare('SELECT key, enabled, settings FROM extensions').all()).map((row) => [row.key, row]));
  return EXTENSIONS.map((extension) => {
    const row = rows.get(extension.key);
    return { extension, enabled: row?.enabled ?? true, settings: settingsOf(extension, row?.settings) };
  });
}

/** 啟用中的擴充功能的 key */
export const enabledExtensionKeys = async (db) => new Set(
  (await extensionStates(db)).filter(({ enabled }) => enabled).map(({ extension }) => extension.key),
);

export async function isExtensionEnabled(db, key) {
  const row = await db.prepare('SELECT enabled FROM extensions WHERE key = $1').get(key);
  return row?.enabled ?? true;
}

/** 一個擴充功能的細項設定，已補上預設值；每次使用時讀取，修改後立刻生效 */
export async function extensionSettingsOf(db, key) {
  const extension = EXTENSIONS.find((item) => item.key === key);
  const row = await db.prepare('SELECT settings FROM extensions WHERE key = $1').get(key);
  return settingsOf(extension, row?.settings);
}
