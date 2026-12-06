// 網站設定「網站限制」裡可以調整的數值，伺服器與網站共用。存在 site_config.limits（JSON），沒有存的項目用預設值。
// 新增一項時加在這裡：GraphQL 的型別、網站設定的表單與檢查都會自動跟著出現。
// 只屬於某個擴充功能的數值放在該擴充功能 meta.js 的 settings（擴充功能的設定），不放這裡

/** 依網站設定畫面上的順序分組 */
export const LIMIT_GROUPS = [
  { key: 'uploads', label: '上傳' },
  { key: 'photos', label: '照片' },
  { key: 'accounts', label: '登入' },
];

export const LIMITS = {
  uploadMaxMb: { group: 'uploads', label: '每個檔案的大小上限', unit: 'MB', default: 1024, min: 1, max: 10240, unlimited: true, hint: '登入後上傳照片、文件時，每次請求的大小上限。檔案會整個讀進伺服器的記憶體，請依伺服器的記憶體設定。分享上傳連結與文件另有各自的上限（擴充功能的設定），以較小的為準。' },

  displayMaxSide: { group: 'photos', label: '網頁顯示版的長邊', unit: '像素', default: 1600, min: 320, max: 4096, hint: '網頁上顯示的壓縮版最長的一邊。變更後所有照片的壓縮版會重新產生。' },
  displayQuality: { group: 'photos', label: '網頁顯示版的畫質', unit: '', default: 80, min: 30, max: 100, hint: 'WebP 畫質 30 到 100，越高越清楚，檔案也越大。變更後所有照片的壓縮版會重新產生。' },
  convertJpegQuality: { group: 'photos', label: '轉成 JPG 下載的畫質', unit: '', default: 92, min: 30, max: 100, hint: '照片轉成 JPG 下載時的畫質。' },

  sessionDays: { group: 'accounts', label: '登入有效天數', unit: '天', default: 7, min: 1, max: 90, hint: '登入後多久沒有重新登入就要再登入一次。只影響之後的登入。' },
  loginMaxAttempts: { group: 'accounts', label: '登入嘗試次數上限', unit: '次', default: 10, min: 3, max: 100, hint: '同一個來源對同一個帳號，在下面的時間內最多可以嘗試幾次。' },
  loginWindowMinutes: { group: 'accounts', label: '登入嘗試次數的計算時間', unit: '分鐘', default: 15, min: 1, max: 1440, hint: '超過嘗試次數後要等這段時間才能再試。' },
};

/** 標示 unlimited 的項目可以設成 UNLIMITED（0），表示不限 */
export const UNLIMITED = 0;

export const LIMIT_KEYS = Object.keys(LIMITS);

export const DEFAULT_LIMITS = Object.fromEntries(LIMIT_KEYS.map((key) => [key, LIMITS[key].default]));

const isUnlimited = (key, value) => Boolean(LIMITS[key].unlimited) && value === UNLIMITED;
const valid = (key, value) => isUnlimited(key, value) || (Number.isInteger(value) && value >= LIMITS[key].min && value <= LIMITS[key].max);

/** 存著的值（可能是舊版或匯入的資料）加上預設值；不合法的項目用預設值 */
export function normalizeLimits(stored) {
  const source = stored && typeof stored === 'object' ? stored : {};
  return Object.fromEntries(LIMIT_KEYS.map((key) => [key, valid(key, source[key]) ? source[key] : LIMITS[key].default]));
}

/** 數值的範圍錯誤：「不可小於…」或「不可大於…」，帶單位；在範圍內時回傳 null */
export function rangeError(label, value, min, max, unit = '') {
  const withUnit = (number) => `${number}${unit ? ` ${unit}` : ''}`;
  if (!Number.isInteger(value)) return `「${label}」須為整數`;
  if (value < min) return `「${label}」不可小於 ${withUnit(min)}`;
  if (value > max) return `「${label}」不可大於 ${withUnit(max)}`;
  return null;
}

/** 檢查要儲存的數值，回傳第一個錯誤的說明；都正確時回傳 null */
export function limitsError(limits) {
  for (const key of LIMIT_KEYS) {
    if (isUnlimited(key, limits[key])) continue;
    const { label, min, max, unit } = LIMITS[key];
    const error = rangeError(label, limits[key], min, max, unit);
    if (error) return error;
  }
  return null;
}
