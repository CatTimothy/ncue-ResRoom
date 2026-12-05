// 網站設定裡可以調整的數值，伺服器與網站共用。存在 site_config.limits（JSON），沒有存的項目用預設值。
// 新增一項時加在這裡：GraphQL 的型別、網站設定的表單與檢查都會自動跟著出現

/** 依網站設定畫面上的順序分組 */
export const LIMIT_GROUPS = [
  { key: 'photos', label: '照片' },
  { key: 'uploadLinks', label: '分享上傳連結' },
  { key: 'documents', label: '文件' },
  { key: 'home', label: '首頁與相簿' },
  { key: 'accounts', label: '登入' },
];

export const LIMITS = {
  displayMaxSide: { group: 'photos', label: '網頁顯示版的長邊', unit: '像素', default: 1600, min: 320, max: 4096, hint: '網頁上顯示的壓縮版最長的一邊。變更後所有照片的壓縮版會重新產生。' },
  displayQuality: { group: 'photos', label: '網頁顯示版的畫質', unit: '', default: 80, min: 30, max: 100, hint: 'WebP 畫質 30 到 100，越高越清楚，檔案也越大。變更後所有照片的壓縮版會重新產生。' },
  convertJpegQuality: { group: 'photos', label: '轉成 JPG 下載的畫質', unit: '', default: 92, min: 30, max: 100, hint: '照片轉成 JPG 下載時的畫質。' },

  linkMaxDays: { group: 'uploadLinks', label: '有效天數上限', unit: '天', default: 365, min: 1, max: 365, hint: '建立連結時最多可以設定幾天。' },
  linkDefaultDays: { group: 'uploadLinks', label: '預設有效天數', unit: '天', default: 7, min: 1, max: 365, hint: '不能超過有效天數上限。' },
  linkMaxUploads: { group: 'uploadLinks', label: '張數上限', unit: '張', default: 1000, min: 1, max: 10000, hint: '一個連結最多可以設定上傳幾張。' },
  linkDefaultUploads: { group: 'uploadLinks', label: '預設張數', unit: '張', default: 100, min: 1, max: 10000, hint: '不能超過張數上限。' },
  linkMaxFileMb: { group: 'uploadLinks', label: '每張照片的大小上限', unit: 'MB', default: 100, min: 1, max: 2048, unlimited: true, hint: '用上傳連結上傳時，每張照片的大小上限；有帳號的人上傳不受限制。' },

  documentMaxMb: { group: 'documents', label: '每份文件的大小上限', unit: 'MB', default: 20, min: 1, max: 500, unlimited: true, hint: '上傳文件時每份的大小上限。' },

  homeAnnouncements: { group: 'home', label: '首頁顯示的公告數', unit: '則', default: 5, min: 1, max: 20, hint: '' },
  homeAlbums: { group: 'home', label: '首頁顯示的相簿數', unit: '本', default: 6, min: 1, max: 24, hint: '' },
  albumSectionPhotos: { group: 'home', label: '相簿清單每本先顯示的照片數', unit: '張', default: 24, min: 4, max: 100, hint: '活動剪影頁每本相簿先顯示的張數，其餘在單本相簿頁。' },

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
  const limits = Object.fromEntries(LIMIT_KEYS.map((key) => [key, valid(key, source[key]) ? source[key] : LIMITS[key].default]));
  // 預設值不能超過上限
  limits.linkDefaultDays = Math.min(limits.linkDefaultDays, limits.linkMaxDays);
  limits.linkDefaultUploads = Math.min(limits.linkDefaultUploads, limits.linkMaxUploads);
  return limits;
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
  if (limits.linkDefaultDays > limits.linkMaxDays) return `「預設有效天數」不可大於有效天數上限 ${limits.linkMaxDays} 天`;
  if (limits.linkDefaultUploads > limits.linkMaxUploads) return `「預設張數」不可大於張數上限 ${limits.linkMaxUploads} 張`;
  return null;
}
