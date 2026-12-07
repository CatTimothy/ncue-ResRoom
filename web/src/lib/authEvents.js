// 帳號事件的通知：擴充功能（例如留言系統同步 Artalk 的帳號）在自己的 index.js 註冊，核心不用知道有哪些擴充功能。
// 密碼只在事件裡傳這一次，擴充功能不要保存
const listeners = new Set();

/**
 * 註冊；回傳取消註冊的函式。listener 收到其中一種事件：
 * - { type: 'login', user, password }：在登入視窗登入（重新整理頁面恢復登入狀態時沒有，拿不到密碼）
 * - { type: 'logout' }：登出或登入過期
 * - { type: 'passwordChange', user, currentPassword, newPassword }：更改自己的密碼之後
 * - { type: 'userCreate', user, password }：帳號管理員新增帳號之後，user 是新的帳號
 * listener 可以回傳（或 Promise 完成時是）一段說明，例如「留言系統的密碼沒有一起更改：…」，顯示給操作的人看
 */
export function onAuthChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 通知所有擴充功能並等它們處理完，回傳說明的清單；某個失敗不影響其他擴充功能，也不影響網站本身的操作 */
export async function emitAuthChange(event) {
  const results = await Promise.allSettled([...listeners].map(async (listener) => listener(event)));
  return results.flatMap((result) => {
    if (result.status === 'rejected') {
      console.error(result.reason);
      return [result.reason?.message ?? String(result.reason)];
    }
    return typeof result.value === 'string' && result.value ? [result.value] : [];
  });
}
