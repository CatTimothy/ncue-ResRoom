// 網站登入狀態與 Artalk 的同步：登入網站時伺服器用同一組密碼取得 Artalk 的權杖（src/extensions/artalk/sync.js），
// 這裡把它存進 localStorage 的 ArtalkUser（Artalk 的前端從那裡讀出登入狀態，見 Artalk 文件的 SSO 一節），再重新載入留言區。
// 拿不到權杖時把名稱與 Email 預填進留言欄位；登出時一起登出
import { ref } from 'vue';
import { artalkName } from './meta.js';

export const STORAGE_KEY = 'ArtalkUser';

/** 登入狀態改變時遞增，留言區依此重新載入 */
export const artalkSession = ref(0);
/** 同時登入失敗的原因，顯示在留言區上方；成功或登出時清除 */
export const artalkLoginError = ref('');

/** 瀏覽器裡 Artalk 的登入狀態（ArtalkUser）；沒有或格式不對時是 null */
export function storedArtalkUser(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null');
    return value && typeof value.token === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** 沒辦法以 Artalk 帳號登入時預填名稱與 Email（ArtalkUser 不含權杖就是訪客）；已經登入 Artalk 時不覆蓋 */
export function prefillArtalkUser(user, storage = globalThis.localStorage) {
  if (storedArtalkUser(storage)) return;
  storage.setItem(STORAGE_KEY, guestOf(user));
}

/** 訪客：名稱與 Email 預填在留言欄位，沒有權杖 */
const guestOf = (user) => JSON.stringify({ name: artalkName(user), email: user.email ?? '', link: '' });

/**
 * 處理網站的帳號事件（lib/authEvents.js），讓 Artalk 的登入狀態和網站一致。session 是伺服器交給這個擴充功能的資料：
 * { token, user } 是 Artalk 的登入狀態，{ error } 是沒有登入成功的原因，{} 是帳號沒有 Email。
 * - login：登入或改密碼後；拿不到權杖時預填名稱與 Email 並說明原因
 * - restore：開啟網頁時，換成伺服器保存的狀態；沒有保存的權杖時改成訪客（不留下別人或過期的權杖）
 * - logout：一起登出
 * 狀態真的改變時才重新載入留言區
 */
export function handleAuthChange(event, { enabled, storage = globalThis.localStorage }) {
  const before = storage.getItem(STORAGE_KEY);
  const session = event.sessions?.ARTALK;
  if (event.type === 'logout') {
    storage.removeItem(STORAGE_KEY);
    artalkLoginError.value = '';
  } else if (!enabled || (event.type === 'login' && !session)) {
    return;
  } else if (typeof session?.token === 'string') {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...session.user, token: session.token }));
    artalkLoginError.value = '';
  } else if (event.type === 'login') {
    prefillArtalkUser(event.user, storage);
    artalkLoginError.value = session.error
      ? `無法同時登入留言系統（${session.error}），已用你的名稱與 Email 預填留言欄位，可以直接以訪客身分留言。`
      : '';
  } else if (event.type === 'restore') {
    if (storedArtalkUser(storage) || !before) storage.setItem(STORAGE_KEY, guestOf(event.user));
  } else {
    return;
  }
  if (storage.getItem(STORAGE_KEY) !== before) artalkSession.value++;
}
