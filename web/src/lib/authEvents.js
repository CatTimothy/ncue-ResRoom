// 帳號事件的通知：擴充功能（例如留言系統）在自己的 index.js 註冊，核心不用知道有哪些擴充功能。
// 帳號的同步（建立、改密碼）在伺服器上進行（src/lib/auth-sync.js），這裡只收到結果，網站不經手密碼
const listeners = new Set();

/**
 * 註冊；回傳取消註冊的函式。listener 收到其中一種事件：
 * - { type: 'login', user, sessions }：登入後，sessions 是伺服器上各擴充功能交給網站的資料 { 代號: 資料 }，
 *   例如留言系統的權杖。重新整理頁面恢復登入狀態時沒有這個事件
 * - { type: 'restore', user, sessions }：重新整理頁面或開新分頁時確認登入狀態，sessions 是登入時保存的資料
 * - { type: 'logout' }：登出、登入過期，或開啟網頁時已經沒有登入
 */
export function onAuthChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 通知所有擴充功能；某個失敗不影響其他擴充功能，也不影響網站本身的操作 */
export function emitAuthChange(event) {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.error(error);
    }
  }
}
