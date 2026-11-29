// 擴充功能的細項設定：各擴充功能的 meta.js 用 settings 定義每一項 { label, description, default, options }。
// 有 options（{ 值: 名稱 }）時是選單，沒有時是開關（true / false）。伺服器（儲存、匯入）與網站共用

export const isValidSetting = (definition, value) => (definition.options
  ? typeof value === 'string' && Object.hasOwn(definition.options, value)
  : typeof value === 'boolean');

/** 只留下有定義、值正確的設定，其他用預設值 */
export const settingsOf = (meta, values) => Object.fromEntries(Object.entries(meta?.settings ?? {})
  .map(([name, definition]) => [name, isValidSetting(definition, values?.[name]) ? values[name] : definition.default]));

/**
 * 細項設定寫成 <html> 的屬性 [[名稱, 值]]，例如 ['data-documents-preview-height', 'tall']，樣式可以依設定調整。
 * metas 是擴充功能的基本資料，valuesOf(key) 回傳儲存的值
 */
export const settingAttributes = (metas, valuesOf) => metas.flatMap((meta) => Object.entries(settingsOf(meta, valuesOf(meta.key)))
  .map(([name, value]) => [
    `data-${meta.key.toLowerCase().replace(/_/g, '-')}-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    String(value),
  ]));
