import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settingAttributes, settingsOf } from './extensionSettings.js';

const META = {
  key: 'MY_DOCS',
  settings: {
    preview: { label: '切換', default: true },
    previewHeight: { label: '高度', default: 'normal', options: { short: '矮', normal: '標準' } },
  },
};

test('細項設定只留下定義過、值正確的，其他用預設值', () => {
  assert.deepEqual(settingsOf(META, { preview: false, previewHeight: 'huge', other: 1 }), { preview: false, previewHeight: 'normal' });
  assert.deepEqual(settingsOf(META, undefined), { preview: true, previewHeight: 'normal' });
  assert.deepEqual(settingsOf({ key: 'X' }, { a: 1 }), {});
});

test('細項設定寫成 <html> 的屬性', () => {
  assert.deepEqual(settingAttributes([META], () => ({ previewHeight: 'short' })), [
    ['data-my-docs-preview', 'true'],
    ['data-my-docs-preview-height', 'short'],
  ]);
});
