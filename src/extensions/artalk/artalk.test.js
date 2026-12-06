// 留言（Artalk）：伺服器網址等文字設定的檢查，以及沒有 JavaScript 時的最新留言頁
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, gql } from '../../../test/helpers.js';

const SAVE = 'mutation ($settings: String!) { setExtensionSettings(key: "ARTALK", settings: $settings) { settings } }';
const save = (settings) => gql(SAVE, { settings: JSON.stringify(settings) });

test('the Artalk server must be an http(s) URL; empty means comments are off', async () => {
  const defaults = JSON.parse((await gql('{ extensions { key settings } }', {}, {})).data.extensions.find((item) => item.key === 'ARTALK').settings);
  assert.equal(defaults.server, '');
  assert.equal(defaults.onPage, true);
  assert.equal(defaults.onHome, false);

  assert.equal((await save({ server: 'javascript:alert(1)' })).errors[0].message, '「Artalk 伺服器網址」須為 http:// 或 https:// 開頭的網址');
  assert.equal((await save({ server: 'artalk.example.edu.tw' })).errors[0].message, '「Artalk 伺服器網址」須為 http:// 或 https:// 開頭的網址');
  assert.equal((await save({ site: 'x'.repeat(101) })).errors[0].message, '「Artalk 站點名稱」的值不正確');

  const saved = await save({ server: 'https://artalk.example.edu.tw/', site: '資源教室' });
  assert.equal(saved.errors, undefined);
  assert.deepEqual(
    (({ server, site }) => ({ server, site }))(JSON.parse(saved.data.setExtensionSettings.settings)),
    { server: 'https://artalk.example.edu.tw/', site: '資源教室' },
  );
  assert.equal((await save({ server: '' })).errors, undefined);
});

test('the latest comments page explains that comments need JavaScript', async () => {
  const { page } = await app.noscript.get('/comments');
  assert.match(page.body, /<h1[^>]*>最新留言<\/h1>/);
  assert.match(page.body, /需要啟用瀏覽器的 JavaScript/);
});
