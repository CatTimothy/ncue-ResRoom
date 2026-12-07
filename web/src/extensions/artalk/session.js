// 網站帳號與 Artalk 同步：登入網站時用同一組帳號密碼同時登入 Artalk（POST /api/v2/user/access_token），登出時一起登出；
// 改密碼、新增帳號時用 Artalk 管理員的權杖一起更改或建立（PUT /api/v2/users/:id、POST /api/v2/users）。
// Artalk 的前端從 localStorage 的 ArtalkUser 讀出登入狀態（見 Artalk 文件的 SSO 一節），所以存在那裡，再重新載入留言區
import { ref } from 'vue';
import { serverUrl } from './client.js';

export const STORAGE_KEY = 'ArtalkUser';

/** 登入狀態改變時遞增，留言區依此重新載入 */
export const artalkSession = ref(0);
/** 同時登入失敗的原因，顯示在留言區上方；成功或登出時清除 */
export const artalkLoginError = ref('');

/** Artalk 上的名稱：顯示名稱，沒有時用帳號。Artalk 依名稱與 Email 判斷是不是管理員 */
export const artalkName = (user) => user.displayName || user.username;

/** 向 Artalk 取得權杖並存起來；失敗時丟出說明原因的錯誤 */
export async function loginArtalk({ server, user, password, fetchImpl = globalThis.fetch, storage = globalThis.localStorage }) {
  let response;
  try {
    response = await fetchImpl(`${serverUrl(server)}/api/v2/user/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: artalkName(user), email: user.email, password }),
    });
  } catch {
    throw new Error('無法連線到留言伺服器，請確認 Artalk 的信任網域（ATK_TRUSTED_DOMAINS）有加上這個網站');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.token !== 'string') {
    throw new Error(typeof body.msg === 'string' && body.msg ? body.msg : `留言伺服器拒絕登入（${response.status}）`);
  }
  storage.setItem(STORAGE_KEY, JSON.stringify({ ...body.user, token: body.token }));
  return body.user ?? null;
}

/**
 * 沒辦法以 Artalk 帳號登入時，把名稱與 Email 預填進留言欄位（ArtalkUser 不含權杖就是訪客），留言時不用自己輸入。
 * 已經登入 Artalk（有權杖）時不覆蓋
 */
export function prefillArtalkUser(user, storage = globalThis.localStorage) {
  if (storedArtalkUser(storage)) return;
  storage.setItem(STORAGE_KEY, JSON.stringify({ name: artalkName(user), email: user.email ?? '', link: '' }));
}

export function logoutArtalk(storage = globalThis.localStorage) {
  storage.removeItem(STORAGE_KEY);
}

/** 送出 Artalk 的 API 請求，回傳 JSON；失敗時丟出 Artalk 的說明（msg） */
async function artalkRequest(server, path, { method = 'GET', token = null, body, fetchImpl = globalThis.fetch }) {
  let response;
  try {
    response = await fetchImpl(`${serverUrl(server)}${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('無法連線到留言伺服器');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.msg === 'string' && data.msg ? data.msg : `留言伺服器回應錯誤（${response.status}）`);
  return data;
}

/** 瀏覽器裡 Artalk 的登入狀態（ArtalkUser）；沒有或格式不對時是 null */
export function storedArtalkUser(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null');
    return value && typeof value.token === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** 依 Email 找 Artalk 的使用者（需要管理員權杖）；找不到時是 null */
async function findArtalkUser(server, token, email, fetchImpl) {
  const params = new URLSearchParams({ search: email, limit: '100' });
  const data = await artalkRequest(server, `/api/v2/users/all?${params}`, { token, fetchImpl });
  const users = data.users ?? data.data?.users ?? [];
  return users.find((item) => String(item.email).toLowerCase() === email.toLowerCase()) ?? null;
}

/**
 * 新增帳號時一起建立 Artalk 的使用者；有「網站設定」權限的帳號是 Artalk 的管理員。
 * 建立管理員失敗時改建一般使用者。Artalk 只有管理員能替別人建立帳號（自行註冊要 Email 驗證碼），
 * 所以目前沒有以 Artalk 管理員登入時不建立，請對方自己在留言區註冊
 */
async function createArtalkUser({ settings, user, password, fetchImpl, storage }) {
  const admin = storedArtalkUser(storage);
  if (!admin?.is_admin) {
    return '沒有一起建立留言系統的帳號：只有 Artalk 管理員能替別人建立帳號，你目前沒有以管理員的身分登入留言系統。請重新登入網站後再試，或請對方在留言區用這個 Email 自行註冊。';
  }
  const create = (isAdmin) => artalkRequest(settings.server, '/api/v2/users', {
    method: 'POST',
    token: admin.token,
    fetchImpl,
    body: {
      name: artalkName(user), email: user.email, password, link: '', is_admin: isAdmin, receive_email: false, badge_name: '', badge_color: '',
    },
  });
  if (user.permissions.includes('MANAGE_SITE_CONFIG')) {
    try {
      await create(true);
      return '已一起建立留言系統的管理員帳號。';
    } catch (error) {
      try {
        await create(false);
      } catch {
        return `沒有一起建立留言系統的帳號：${error.message}`;
      }
      return `留言系統的管理員帳號沒有建立成功（${error.message}），已改建一般使用者帳號，需要時請到 Artalk 後台設為管理員。`;
    }
  }
  try {
    await create(false);
  } catch (error) {
    return `沒有一起建立留言系統的帳號：${error.message}`;
  }
  return '已一起建立留言系統的帳號。';
}

/**
 * 更改自己的密碼後，把 Artalk 的密碼改成一樣的。Artalk 只有管理員能改使用者的密碼：
 * 先用瀏覽器裡的管理員權杖，沒有時用舊密碼登入 Artalk 取得；改完再用新密碼登入一次
 */
async function changeArtalkPassword({ settings, user, currentPassword, newPassword, fetchImpl, storage }) {
  try {
    let admin = storedArtalkUser(storage);
    if (!admin?.is_admin) {
      await loginArtalk({ server: settings.server, user, password: currentPassword, fetchImpl, storage });
      admin = storedArtalkUser(storage);
    }
    if (!admin?.is_admin) return '留言系統的密碼沒有一起更改：你不是 Artalk 的管理員，請到留言系統自行更改。';
    const target = await findArtalkUser(settings.server, admin.token, user.email, fetchImpl);
    if (!target) return `留言系統的密碼沒有一起更改：留言系統裡找不到 Email 是 ${user.email} 的使用者。`;
    // 其他欄位沒有送出時會被清空，所以帶上原本的值
    await artalkRequest(settings.server, `/api/v2/users/${target.id}`, {
      method: 'PUT',
      token: admin.token,
      fetchImpl,
      body: {
        name: target.name,
        email: target.email,
        link: target.link ?? '',
        is_admin: Boolean(target.is_admin),
        receive_email: Boolean(target.receive_email),
        badge_name: target.badge_name ?? '',
        badge_color: target.badge_color ?? '',
        password: newPassword,
      },
    });
    await loginArtalk({ server: settings.server, user, password: newPassword, fetchImpl, storage });
    return target.is_in_conf
      ? '留言系統的密碼已一起更改。這個帳號寫在 Artalk 的設定檔（ATK_ADMIN_USERS），請一併更新設定檔裡的密碼，以免 Artalk 重新啟動後恢復成舊密碼。'
      : '留言系統的密碼已一起更改。';
  } catch (error) {
    return `留言系統的密碼沒有一起更改：${error.message}`;
  } finally {
    artalkSession.value++;
  }
}

/**
 * 處理網站的帳號事件（lib/authEvents.js）：登入時一起登入、登出時一起登出、改密碼時一起改、新增帳號時一起建立。
 * settings 是擴充功能的設定，enabled 是否啟用；帳號沒有 Email、沒有設定伺服器或停用時不處理。
 * 改密碼與新增帳號回傳給操作的人看的說明
 */
export async function handleAuthChange(event, { settings, enabled, fetchImpl, storage }) {
  if (event.type === 'logout') {
    logoutArtalk(storage);
    artalkLoginError.value = '';
    artalkSession.value++;
    return undefined;
  }
  if (!enabled || !settings.server) return undefined;
  if (event.type === 'login' && !event.user?.email) {
    // 沒有 Email 不能登入 Artalk，只預填名稱
    prefillArtalkUser(event.user, storage);
    artalkSession.value++;
    return undefined;
  }
  if (!event.user?.email) return undefined;
  if (event.type === 'passwordChange') return changeArtalkPassword({ settings, ...event, fetchImpl, storage });
  if (event.type === 'userCreate') return createArtalkUser({ settings, ...event, fetchImpl, storage });
  if (event.type !== 'login') return undefined;
  try {
    await loginArtalk({ server: settings.server, user: event.user, password: event.password, fetchImpl, storage });
    artalkLoginError.value = '';
  } catch (error) {
    prefillArtalkUser(event.user, storage);
    artalkLoginError.value = `無法同時登入留言系統（${error.message}），已用你的名稱與 Email 預填留言欄位，可以直接以訪客身分留言。`;
  }
  artalkSession.value++;
  return undefined;
}
