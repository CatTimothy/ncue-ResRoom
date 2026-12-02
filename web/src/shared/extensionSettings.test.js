import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXTENSION_METAS } from '../extensions/meta.js';
import { metaProblems, settingAttributes, settingsOf, validSettings } from './extensionSettings.js';

const META = {
  key: 'MY_DOCS',
  label: '文件',
  description: '',
  path: '/my-docs',
  order: 1,
  system: false,
  permissions: {},
  settings: {
    preview: { type: 'toggle', label: '切換', description: '', default: true, attribute: true },
    previewHeight: { type: 'select', label: '高度', description: '', default: 'normal', options: { short: '矮', normal: '標準' }, attribute: true },
    limit: { type: 'number', label: '數量', description: '', default: 20, min: 1, max: 50 },
  },
};

test('細項設定只留下定義過、值正確的，其他用預設值', () => {
  assert.deepEqual(
    settingsOf(META, { preview: false, previewHeight: 'huge', limit: 51, other: 1 }),
    { preview: false, previewHeight: 'normal', limit: 20 },
  );
  assert.equal(settingsOf(META, { limit: 50 }).limit, 50);
  assert.equal(settingsOf(META, { limit: '5' }).limit, 20);
  assert.deepEqual(settingsOf(META, undefined), { preview: true, previewHeight: 'normal', limit: 20 });
});

test('匯入時只留下有定義、值正確的設定，不補預設值', () => {
  assert.deepEqual(validSettings(META, { preview: false, limit: 99, toString: true }), { preview: false });
  assert.deepEqual(validSettings(META, undefined), {});
});

test('標示 attribute 的細項設定寫成 <html> 的屬性', () => {
  assert.deepEqual(settingAttributes([META], () => ({ previewHeight: 'short' })), [
    ['data-my-docs-preview', 'true'],
    ['data-my-docs-preview-height', 'short'],
  ]);
});

test('每個擴充功能的 meta.js 格式一致；缺少欄位或設定寫錯時列出問題', () => {
  for (const meta of EXTENSION_METAS) assert.deepEqual(metaProblems(meta), [], meta.key);
  assert.deepEqual(metaProblems(META), []);
  assert.equal(metaProblems(undefined).length, 1);
  const { settings, ...withoutSettings } = META;
  assert.match(metaProblems(withoutSettings).join(), /settings/);
  assert.match(metaProblems({ ...META, permissions: { manage: '管理' } }).join(), /權限 manage/);
  assert.match(metaProblems({ ...META, settings: { a: { label: 'a', default: true } } }).join(), /settings\.a 的 type/);
  assert.match(metaProblems({ ...META, settings: { limit: { ...settings.limit, default: 0 } } }).join(), /default/);
});
