import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artalkLoginError, artalkSession, handleAuthChange, STORAGE_KEY } from './session.js';

/** 假的 localStorage */
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const user = { username: 'admin', displayName: '資源教室', email: 'admin@example.edu.tw' };

test('登入網站時存下伺服器取得的 Artalk 權杖；登出時清除', () => {
  const storage = memoryStorage();
  const version = artalkSession.value;
  const sessions = { ARTALK: { token: 't0k', user: { name: '資源教室', email: user.email, is_admin: true } } };
  handleAuthChange({ type: 'login', user, sessions }, { enabled: true, storage });
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), { name: '資源教室', email: user.email, is_admin: true, token: 't0k' });
  assert.equal(artalkLoginError.value, '');
  assert.equal(artalkSession.value, version + 1);

  handleAuthChange({ type: 'logout' }, { enabled: true, storage });
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('拿不到權杖時預填名稱與 Email 並說明原因；沒有 Email 時只預填、不顯示錯誤', () => {
  const storage = memoryStorage();
  handleAuthChange({ type: 'login', user, sessions: { ARTALK: { error: '密碼錯誤' } } }, { enabled: true, storage });
  assert.equal(artalkLoginError.value, '無法同時登入留言系統（密碼錯誤），已用你的名稱與 Email 預填留言欄位，可以直接以訪客身分留言。');
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), { name: '資源教室', email: user.email, link: '' });

  const other = memoryStorage();
  handleAuthChange({ type: 'login', user: { username: 'staff', displayName: '', email: '' }, sessions: { ARTALK: {} } }, { enabled: true, storage: other });
  assert.equal(artalkLoginError.value, '');
  assert.deepEqual(JSON.parse(other.getItem(STORAGE_KEY)), { name: 'staff', email: '', link: '' });
});

test('停用或伺服器沒有交給這個擴充功能資料時不處理', () => {
  const storage = memoryStorage();
  const version = artalkSession.value;
  handleAuthChange({ type: 'login', user, sessions: { ARTALK: { token: 'x' } } }, { enabled: false, storage });
  handleAuthChange({ type: 'login', user, sessions: {} }, { enabled: true, storage });
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(artalkSession.value, version);
});

test('開啟網頁時換成伺服器保存的登入狀態；沒有保存的權杖時改成訪客，不留下舊的權杖', () => {
  const storage = memoryStorage();
  handleAuthChange({ type: 'restore', user, sessions: { ARTALK: { token: 'saved', user: { name: '資源教室' } } } }, { enabled: true, storage });
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).token, 'saved');

  const version = artalkSession.value;
  handleAuthChange({ type: 'restore', user, sessions: { ARTALK: { token: 'saved', user: { name: '資源教室' } } } }, { enabled: true, storage });
  assert.equal(artalkSession.value, version); // 沒有改變時不重新載入留言區

  handleAuthChange({ type: 'restore', user, sessions: {} }, { enabled: true, storage });
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), { name: '資源教室', email: user.email, link: '' });
});
