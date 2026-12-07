// 網站帳號與 Artalk 帳號的同步，在伺服器上用擴充功能設定裡的 Artalk 管理員帳號登入，以管理員權杖呼叫 Artalk 的管理 API：
// 新增帳號時建立、改密碼時一起改、改名稱或 Email 時一起改；登入網站時用同一組密碼取得 Artalk 的權杖交給瀏覽器。
// 管理員的密碼與權杖只存在伺服器，不會傳到瀏覽器。Artalk 的 API 見 https://artalk.js.org/http-api.html
import { artalkName, artalkSiteName } from '../../../web/src/extensions/artalk/meta.js';
import { resolveArtalkSettings } from './embedded.js';

const TIMEOUT_MS = 5000; // Artalk 沒有回應時不要拖住網站的登入

const serverUrl = (server) => server.replace(/\/+$/, '');

/** 送出 Artalk 的 API 請求，回傳 JSON；失敗時丟出 Artalk 的說明（msg） */
async function request(settings, path, { method = 'GET', token = null, body, fetchImpl = globalThis.fetch } = {}) {
  let response;
  try {
    response = await fetchImpl(`${serverUrl(settings.server)}${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error('無法連線到留言伺服器');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) throw Object.assign(new Error('Artalk 管理員的權杖無效'), { unauthorized: true });
    throw new Error(typeof data.msg === 'string' && data.msg ? data.msg : `留言伺服器回應錯誤（${response.status}）`);
  }
  return data;
}

// 管理員權杖：用設定的管理員帳號登入取得，存在記憶體裡重複使用；過期（401）時重新登入一次
const adminTokens = new Map(); // `${server} ${name} ${email} ${password}` → 權杖

const hasAdmin = (settings) => Boolean(settings.adminName && settings.adminEmail && settings.adminPassword);

async function adminToken(settings, fetchImpl, renew = false) {
  const key = [settings.server, settings.adminName, settings.adminEmail, settings.adminPassword].join('\n');
  if (!renew && adminTokens.has(key)) return adminTokens.get(key);
  let data;
  try {
    data = await request(settings, '/api/v2/user/access_token', {
      method: 'POST',
      fetchImpl,
      body: { name: settings.adminName, email: settings.adminEmail, password: settings.adminPassword },
    });
  } catch (error) {
    throw new Error(`無法以 Artalk 管理員登入（${error.message}），請檢查擴充功能設定裡的管理員名稱、Email 與密碼`);
  }
  if (typeof data.token !== 'string') throw new Error('留言伺服器沒有回傳權杖');
  if (data.user && !data.user.is_admin) throw new Error('擴充功能設定裡的 Artalk 帳號不是管理員');
  adminTokens.clear(); // 只留目前設定的
  adminTokens.set(key, data.token);
  return data.token;
}

/** 以管理員身分送出請求；權杖過期時重新登入再試一次 */
async function adminRequest(settings, path, options = {}) {
  const token = await adminToken(settings, options.fetchImpl);
  try {
    return await request(settings, path, { ...options, token });
  } catch (error) {
    if (!error.unauthorized) throw error;
    return request(settings, path, { ...options, token: await adminToken(settings, options.fetchImpl, true) });
  }
}

/** 依 Email 找 Artalk 的使用者；找不到時是 null */
async function findUser(settings, email, fetchImpl) {
  const params = new URLSearchParams({ search: email, limit: '100' });
  const data = await adminRequest(settings, `/api/v2/users/all?${params}`, { fetchImpl });
  const users = data.users ?? data.data?.users ?? [];
  return users.find((item) => String(item.email).toLowerCase() === email.toLowerCase()) ?? null;
}

/** 修改 Artalk 的使用者；沒有送出的欄位會被清空，所以帶上原本的值 */
const updateUser = (settings, target, changes, fetchImpl) => adminRequest(settings, `/api/v2/users/${target.id}`, {
  method: 'PUT',
  fetchImpl,
  body: {
    name: target.name,
    email: target.email,
    link: target.link ?? '',
    is_admin: Boolean(target.is_admin),
    receive_email: Boolean(target.receive_email),
    badge_name: target.badge_name ?? '',
    badge_color: target.badge_color ?? '',
    ...changes,
  },
});

// 已經確認存在的站點：`${伺服器} ${名稱}`，不用每次都問 Artalk
const knownSites = new Set();

/**
 * 設定裡的站點在 Artalk 上不存在時自動建立（需要管理員），回傳說明（沒有建立時是空字串）。
 * 外部的 Artalk 沒有填站點名稱時用它的預設站點，不需要建立
 */
export async function ensureArtalkSite(db, rawSettings, { siteUrl = null, fetchImpl } = {}) {
  const settings = resolveArtalkSettings(db, rawSettings);
  const name = artalkSiteName(settings);
  if (!settings.server || !name || !hasAdmin(settings)) return '';
  const key = `${settings.server} ${name}`;
  if (knownSites.has(key)) return '';
  const { sites = [] } = await adminRequest(settings, '/api/v2/sites', { fetchImpl });
  if (sites.some((site) => site.name === name)) {
    knownSites.add(key);
    return '';
  }
  await adminRequest(settings, '/api/v2/sites', { method: 'POST', fetchImpl, body: { name, urls: siteUrl ? [siteUrl] : [] } });
  knownSites.add(key);
  return `已在留言系統建立站點「${name}」。`;
}

/**
 * 這個帳號的徽章 { badge_name, badge_color }：帳號自己的（./badges.js）優先，沒有時用設定裡管理員或其他帳號的預設；
 * 都沒有時是 {}，不更改 Artalk 上原本的徽章
 */
async function badgeOf(db, settings, user, isAdmin) {
  const own = await db.prepare('SELECT name, color FROM artalk_badges WHERE username = $1').get(user.username);
  if (own) return { badge_name: own.name, badge_color: own.color };
  const name = isAdmin ? settings.adminBadge : settings.userBadge;
  return name ? { badge_name: name, badge_color: settings.badgeColor } : {};
}

/** 把 Artalk 上的徽章改成該有的樣子；回傳說明（沒有更動時是空字串），失敗時丟出錯誤 */
async function updateBadge(db, settings, user, fetchImpl) {
  const target = await findUser(settings, user.email, fetchImpl);
  if (!target) return '';
  const badge = await badgeOf(db, settings, user, Boolean(target.is_admin));
  if (!badge.badge_name || (badge.badge_name === target.badge_name && badge.badge_color === target.badge_color)) return '';
  await updateUser(settings, target, badge, fetchImpl);
  return '已套用到留言系統。';
}

/** 帳號管理員改了某個帳號的徽章（./badges.js）：立刻套用到 Artalk，回傳說明 */
export async function applyBadge(db, rawSettings, user, fetchImpl) {
  const settings = resolveArtalkSettings(db, rawSettings);
  if (!settings.server || !user.email || !hasAdmin(settings)) return '已儲存，對方設定 Email 並登入網站後套用到留言系統。';
  try {
    return (await updateBadge(db, settings, user, fetchImpl)) || '已儲存。';
  } catch (error) {
    return `已儲存，但沒有套用到留言系統：${error.message}`;
  }
}

/** 登入時對齊 Artalk 上的徽章；失敗不影響登入 */
async function syncBadge(db, settings, user, fetchImpl) {
  if (!hasAdmin(settings)) return;
  try {
    await updateBadge(db, settings, user, fetchImpl);
  } catch (error) {
    console.warn(`留言系統的徽章沒有更新：${error.message}`);
  }
}

/** 建立 Artalk 的使用者；有「網站設定」權限的帳號是 Artalk 的管理員，建立管理員失敗時改建一般使用者。回傳說明 */
async function createUser(db, settings, user, password, fetchImpl) {
  const create = async (isAdmin) => adminRequest(settings, '/api/v2/users', {
    method: 'POST',
    fetchImpl,
    body: {
      name: artalkName(user), email: user.email, password, link: '', is_admin: isAdmin, receive_email: false, badge_name: '', badge_color: '', ...(await badgeOf(db, settings, user, isAdmin)),
    },
  });
  if (!user.permissions.includes('MANAGE_SITE_CONFIG')) {
    await create(false);
    return '已一起建立留言系統的帳號。';
  }
  try {
    await create(true);
    return '已一起建立留言系統的管理員帳號。';
  } catch (error) {
    await create(false);
    return `留言系統的管理員帳號沒有建立成功（${error.message}），已改建一般使用者帳號，需要時請到 Artalk 後台設為管理員。`;
  }
}

/** 用名稱、Email 與密碼取得這個使用者的 Artalk 權杖 */
async function accessToken(settings, user, password, fetchImpl) {
  const data = await request(settings, '/api/v2/user/access_token', {
    method: 'POST',
    fetchImpl,
    body: { name: artalkName(user), email: user.email, password },
  });
  if (typeof data.token !== 'string') throw new Error('留言伺服器沒有回傳權杖');
  return { token: data.token, user: data.user ?? null };
}

/**
 * 登入網站時取得 Artalk 的權杖。密碼對不上（例如帳號是在 Artalk 上另外建立的）或還沒有帳號時，
 * 有設定管理員帳號就把 Artalk 的密碼改成一樣、或建立帳號，再試一次
 */
async function login(db, settings, user, password, fetchImpl) {
  try {
    const session = await accessToken(settings, user, password, fetchImpl);
    await syncBadge(db, settings, user, fetchImpl);
    return session;
  } catch (error) {
    if (!hasAdmin(settings)) throw error;
  }
  const target = await findUser(settings, user.email, fetchImpl);
  if (target) await updateUser(settings, target, { password, ...(await badgeOf(db, settings, user, Boolean(target.is_admin))) }, fetchImpl);
  else await createUser(db, settings, user, password, fetchImpl);
  return accessToken(settings, user, password, fetchImpl);
}

const NO_ADMIN = '沒有設定 Artalk 管理員的帳號';

/**
 * 處理網站的帳號事件（src/lib/auth-sync.js），回傳 { note, session }：
 * note 是給操作的人看的說明；session 交給瀏覽器並跟著網站的登入狀態保存（登入、改密碼時是 { token, user }；失敗時是 { error }，沒有 Email 時是 {}，瀏覽器改預填留言欄位）
 */
export async function onAuthChange(event, { db, settings: rawSettings, fetchImpl }) {
  // 內建的 Artalk 用它自己的內部網址與管理員（./embedded.js）
  const settings = resolveArtalkSettings(db, rawSettings);
  if (!settings.server) return {};
  const { user } = event;
  try {
    switch (event.type) {
      case 'login': {
        if (!user.email) return { session: {} }; // 沒有 Email 不能登入 Artalk，網站只預填名稱
        // 站點還不存在時（例如剛改了站點名稱）先建立，留言區才不會顯示找不到站點；失敗不影響登入
        await ensureArtalkSite(db, rawSettings, { fetchImpl }).catch((error) => console.warn(`留言系統的站點沒有建立：${error.message}`));
        return { session: await login(db, settings, user, event.password, fetchImpl) };
      }
      case 'userCreate': {
        if (!user.email) return {};
        if (!hasAdmin(settings)) return { note: `沒有一起建立留言系統的帳號：${NO_ADMIN}，對方第一次登入網站時會再試一次。` };
        return { note: await createUser(db, settings, user, event.password, fetchImpl) };
      }
      case 'passwordChange':
      case 'passwordReset': {
        // passwordReset 是帳號管理員替別人設定密碼：不交給瀏覽器權杖（瀏覽器是管理員的）
        const own = event.type === 'passwordChange';
        if (!user.email) return {};
        if (!hasAdmin(settings)) return { note: `留言系統的密碼沒有一起更改：${NO_ADMIN}，下次登入網站時會再試一次。` };
        const target = await findUser(settings, user.email, fetchImpl);
        if (!target) {
          const note = await createUser(db, settings, user, event.password, fetchImpl);
          if (!own) return { note };
          return { note, session: await accessToken(settings, user, event.password, fetchImpl).catch((error) => ({ error: error.message })) };
        }
        await updateUser(settings, target, { password: event.password }, fetchImpl);
        // 換了新的網站登入狀態，留言系統也用新密碼重新登入
        const session = own ? await accessToken(settings, user, event.password, fetchImpl).catch((error) => ({ error: error.message })) : undefined;
        return {
          ...(own && { session }),
          note: target.is_in_conf
            ? '留言系統的密碼已一起更改。這個帳號寫在 Artalk 的設定檔（ATK_ADMIN_USERS），請一併更新設定檔裡的密碼，以免 Artalk 重新啟動後恢復成舊密碼。'
            : '留言系統的密碼已一起更改。',
        };
      }
      case 'profileChange': {
        // 名稱或 Email 改了：依原本的 Email 找到 Artalk 的使用者一起改。沒有帳號時等下次登入再建立
        const { previous } = event;
        if (!previous.email || !user.email || !hasAdmin(settings)) return {};
        if (artalkName(previous) === artalkName(user) && previous.email === user.email) return {};
        const target = await findUser(settings, previous.email, fetchImpl);
        if (!target) return {};
        await updateUser(settings, target, { name: artalkName(user), email: user.email }, fetchImpl);
        return { note: '留言系統的名稱與 Email 已一起更改。' };
      }
      default:
        return {};
    }
  } catch (error) {
    if (event.type === 'login') return { session: { error: error.message } };
    const action = { userCreate: '沒有一起建立留言系統的帳號', passwordChange: '留言系統的密碼沒有一起更改', passwordReset: '留言系統的密碼沒有一起更改', profileChange: '留言系統的名稱與 Email 沒有一起更改' }[event.type];
    return { note: `${action}：${error.message}` };
  }
}
