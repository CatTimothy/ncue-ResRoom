import { defaultColors } from '../../lib/theme.js';

/** 網站設定裡兩種主題的欄位名稱 */
export const THEMES = {
  lightTheme: { mode: 'light', label: '淺色主題' },
  darkTheme: { mode: 'dark', label: '深色主題' },
};

export const DEFAULT_COLORS = Object.fromEntries(Object.entries(THEMES).map(([field, { mode }]) => [field, defaultColors(mode)]));

/** 顏色欄位要有值，沒有設定的填入內建顏色；儲存時再用 changedColors 把和內建相同的改回 null */
export const withDefaultColors = (field, colors) => Object.fromEntries(
  Object.entries(DEFAULT_COLORS[field]).map(([name, color]) => [name, colors[name] ?? color]),
);

export const changedColors = (field, colors) => Object.fromEntries(
  Object.entries(colors).map(([name, color]) => [name, color === DEFAULT_COLORS[field][name] ? null : color]),
);
