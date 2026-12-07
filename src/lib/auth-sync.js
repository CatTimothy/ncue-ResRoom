// 帳號事件交給擴充功能（例如留言系統同步 Artalk 的帳號）：擴充功能在伺服器的 index.js 寫 onAuthChange(event, { db, settings })。
// 結果放在 context.authSync，由 src/graphql/index.js 加到 GraphQL 回應的 extensions.authSync 交給網站。說明見 docs/extensions.md
import { extensionStates } from '../extensions/state.js';

/**
 * event 是其中一種（密碼只在事件裡傳這一次，擴充功能不要保存）：
 * - { type: 'login', user, password }：登入
 * - { type: 'passwordChange', user, password }：更改自己的密碼，password 是新密碼
 * - { type: 'passwordReset', user, password }：帳號管理員替別人設定新密碼（session 不會交給網站，因為瀏覽器是管理員的）
 * - { type: 'userCreate', user, password }：帳號管理員新增帳號，user 是新的帳號
 * - { type: 'profileChange', user, previous }：顯示名稱或 Email 改了，previous 是修改前的帳號
 * 擴充功能回傳 { note, session }：note 顯示給操作的人看；session 交給網站上同一個擴充功能（網站的 onAuthChange 的 sessions[代號]）；
 * 登入與改密碼時的 session 跟著網站的登入狀態保存（sessions.extension_sessions），重新整理頁面時由 me 交還，登出時一起刪除。
 * 某個擴充功能失敗不影響其他擴充功能，也不影響網站本身的操作
 */
const OWN_SESSION_EVENTS = ['login', 'passwordChange'];

export async function syncAuth(db, context, event) {
  const sync = (context.authSync ??= { notes: [], sessions: {} });
  const states = (await extensionStates(db)).filter(({ extension, enabled }) => enabled && extension.onAuthChange);
  await Promise.all(states.map(async ({ extension, settings }) => {
    try {
      const { note, session } = (await extension.onAuthChange(event, { db, settings })) ?? {};
      if (note) sync.notes.push(note);
      // 只有本人登入、改自己的密碼時才交給網站，其他事件的瀏覽器不是那個帳號的
      if (session !== undefined && OWN_SESSION_EVENTS.includes(event.type)) sync.sessions[extension.key] = session;
    } catch (error) {
      console.error(error);
      sync.notes.push(`「${extension.label}」沒有一起處理：${error.message}`);
    }
  }));
  return sync;
}

