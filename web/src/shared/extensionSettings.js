// 擴充功能 meta.js 的格式，與細項設定（settings）的值。伺服器（儲存、匯入）、網站與 npm run extensions:sync 共用，說明見 docs/extensions.md

/** 細項設定的種類 → 值是否正確 */
const SETTING_TYPES = {
  toggle: (definition, value) => typeof value === 'boolean',
  select: (definition, value) => typeof value === 'string' && Object.hasOwn(definition.options ?? {}, value),
  // 文字，最多 maxLength（預設 200）字；format: 'url' 時要是 http 或 https 的網址，空白表示沒有設定；'color' 時是 #rrggbb
  text: (definition, value) => typeof value === 'string' && value.length <= (definition.maxLength ?? 200)
    && (definition.format !== 'url' || value === '' || /^https?:\/\/[^\s/?#]+[^\s]*$/.test(value))
    && (definition.format !== 'color' || /^#[0-9a-f]{6}$/i.test(value)),
  // unlimited: true 的數值可以是 0，表示不限
  number: (definition, value) => Number.isInteger(value)
    && ((definition.unlimited && value === 0) || (value >= definition.min && value <= definition.max)),
};

export const isValidSetting = (definition, value) => Boolean(SETTING_TYPES[definition.type]?.(definition, value));

/** 這項設定的定義；沒有這項設定時是 null */
export const settingDefinition = (meta, name) => (Object.hasOwn(meta.settings, name) ? meta.settings[name] : null);

/** 只留下有定義、值正確的設定（匯入用），不補預設值 */
export const validSettings = (meta, values) => Object.fromEntries(Object.entries(values ?? {}).filter(([name, value]) => {
  const definition = settingDefinition(meta, name);
  return definition && isValidSetting(definition, value);
}));

/** 每項設定的值：只採用有定義、值正確的，其他用預設值。標示 atMost 的數值不會超過另一項（例如預設天數不超過天數上限） */
export function settingsOf(meta, values) {
  const settings = Object.fromEntries(Object.entries(meta.settings)
    .map(([name, definition]) => [name, isValidSetting(definition, values?.[name]) ? values[name] : definition.default]));
  for (const [name, { atMost }] of Object.entries(meta.settings)) {
    if (atMost) settings[name] = Math.min(settings[name], settings[atMost]);
  }
  return settings;
}

/** 標示 secret: true 的設定（例如密碼）只存在伺服器：公開的值一律是空字串，另外列出哪些已經設定 */
export function publicSettings(meta, settings) {
  const secrets = Object.keys(meta.settings).filter((name) => meta.settings[name].secret);
  return {
    settings: { ...settings, ...Object.fromEntries(secrets.map((name) => [name, ''])) },
    secretsSet: secrets.filter((name) => settings[name] !== ''),
  };
}

/** 去掉 secret 的設定（匯出網站資料用） */
export const withoutSecrets = (meta, values) => Object.fromEntries(Object.entries(values ?? {})
  .filter(([name]) => !meta?.settings[name]?.secret));

/** 這項設定目前要不要顯示：showWhen 的每一項都和 values 相同時才顯示（值仍然會儲存） */
export const isSettingShown = (definition, values) => Object.entries(definition.showWhen ?? {})
  .every(([name, value]) => values[name] === value);

/**
 * 設定依 group 分區：[{ title, items: [[名稱, 定義]] }]。group 寫在一區的第一項，之後沒有寫的屬於同一區；
 * 第一區沒有 group 時標題是空字串
 */
export function settingGroups(meta) {
  const groups = [];
  for (const [name, definition] of Object.entries(meta.settings)) {
    if (definition.group !== undefined || !groups.length) groups.push({ title: definition.group ?? '', items: [] });
    groups.at(-1).items.push([name, definition]);
  }
  return groups;
}

/** 數值的範圍說明，例如「1 到 365 天，0 表示不限」 */
export const settingRange = ({ min, max, unit = '', unlimited = false }) => `${min} 到 ${max}${unit ? ` ${unit}` : ''}${unlimited ? '，0 表示不限' : ''}`;

/** 全部設定（已合併要儲存的修改）的第一個問題；沒有問題時回傳 null */
export function settingsError(meta, values) {
  for (const [name, definition] of Object.entries(meta.settings)) {
    if (!isValidSetting(definition, values[name])) {
      if (definition.type === 'number') return `「${definition.label}」須為 ${settingRange(definition)}`;
      if (definition.format === 'color') return `「${definition.label}」須為 #rrggbb 格式的顏色`;
      if (definition.format === 'url') return `「${definition.label}」須為 http:// 或 https:// 開頭的網址`;
      return `「${definition.label}」的值不正確`;
    }
    const { atMost } = definition;
    if (atMost && values[name] > values[atMost]) {
      const limit = meta.settings[atMost];
      return `「${definition.label}」不可大於「${limit.label}」${values[atMost]}${limit.unit ? ` ${limit.unit}` : ''}`;
    }
  }
  return null;
}

/**
 * 標示 attribute: true 的設定寫成 <html> 的屬性 [[名稱, 值]]，例如 ['data-documents-preview-height', 'tall']，樣式可以依設定調整。
 * metas 是擴充功能的基本資料，valuesOf(key) 回傳儲存的值
 */
export const settingAttributes = (metas, valuesOf) => metas.flatMap((meta) => Object.entries(settingsOf(meta, valuesOf(meta.key)))
  .filter(([name]) => meta.settings[name].attribute)
  .map(([name, value]) => [
    `data-${meta.key.toLowerCase().replace(/_/g, '-')}-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    String(value),
  ]));

export const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 擴充功能與權限的代號 */
const isKey = (value) => /^[A-Z][A-Z0-9_]*$/.test(value ?? '');

/** meta.js 的欄位 → [檢查, 說明]；每個欄位都要寫，沒有內容時寫 {} */
const META_FIELDS = {
  key: [(value) => isKey(value) && !['HOME', 'PAGES'].includes(value), '要是英文大寫、數字與底線，且不能是 HOME、PAGES'],
  label: [(value) => typeof value === 'string' && value.trim() !== '', '要是名稱'],
  description: [(value) => typeof value === 'string', '要是文字'],
  path: [(value) => /^\/[a-z0-9]+(-[a-z0-9]+)*$/.test(value ?? ''), '要是第一層的網址，例如 /event-signup'],
  order: [Number.isFinite, '要是數字'],
  system: [(value) => typeof value === 'boolean', '要是 true 或 false'],
  permissions: [isObject, '要是 { 權限: 顯示名稱 }，沒有時寫 {}'],
  settings: [isObject, '要是 { 名稱: 定義 }，沒有時寫 {}'],
};

/** 選填的欄位 → [檢查, 說明] */
const OPTIONAL_META_FIELDS = {
  menuLabel: [(value) => typeof value === 'string' && value.trim() !== '', '要是選單上顯示的名稱'],
};

/** 檢查 meta.js 的格式，回傳問題的清單 */
export function metaProblems(meta) {
  if (!isObject(meta)) return ['meta.js 要 export default 一個物件'];
  const problems = Object.entries(META_FIELDS)
    .filter(([field, [isValid]]) => !isValid(meta[field]))
    .map(([field, [, message]]) => `${field} ${message}`);
  for (const [field, [isValid, message]] of Object.entries(OPTIONAL_META_FIELDS)) {
    if (meta[field] !== undefined && !isValid(meta[field])) problems.push(`${field} ${message}`);
  }
  for (const permission of Object.keys(isObject(meta.permissions) ? meta.permissions : {})) {
    if (!isKey(permission)) problems.push(`權限 ${permission} 要是英文大寫、數字與底線`);
  }
  for (const [name, definition] of Object.entries(isObject(meta.settings) ? meta.settings : {})) {
    if (!isObject(definition) || !Object.hasOwn(SETTING_TYPES, definition.type ?? '')) {
      problems.push(`settings.${name} 的 type 要是 ${Object.keys(SETTING_TYPES).join('、')}`);
      continue;
    }
    if (typeof definition.label !== 'string' || typeof definition.description !== 'string') problems.push(`settings.${name} 缺少 label 或 description`);
    if (!isValidSetting(definition, definition.default)) problems.push(`settings.${name} 的 default 不正確`);
    if (definition.secret !== undefined && (definition.secret !== true || definition.type !== 'text')) problems.push(`settings.${name} 的 secret 只能用在 text，值是 true`);
    if (definition.group !== undefined && (typeof definition.group !== 'string' || !definition.group.trim())) problems.push(`settings.${name} 的 group 要是區塊的標題`);
    if (definition.showWhen !== undefined && (!isObject(definition.showWhen)
      || Object.entries(definition.showWhen).some(([other, value]) => !Object.hasOwn(meta.settings, other) || other === name || !isValidSetting(meta.settings[other], value)))) {
      problems.push(`settings.${name} 的 showWhen 要是 { 另一項設定: 那項設定的值 }`);
    }
    if (definition.atMost !== undefined && meta.settings[definition.atMost]?.type !== 'number') problems.push(`settings.${name} 的 atMost 要是另一項數值設定的名稱`);
  }
  return problems;
}
