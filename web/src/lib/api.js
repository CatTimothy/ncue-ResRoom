import { ref } from 'vue';
import { emitAuthChange } from './authEvents.js';
import { cache } from './cache.js';
import { SITE_DATA_URL } from './siteData.js';
import { LIMIT_KEYS } from '../shared/limits.js';

/** 目前登入的使用者；null 表示未登入 */
export const currentUser = ref(null);
/** 目前的使用者有沒有這項權限。只決定要不要顯示按鈕，實際的檢查在伺服器 */
export const can = (permission) => Boolean(currentUser.value?.permissions?.includes(permission));
/** 已向伺服器確認過登入狀態；確認前 can() 一律是 false，不能當作沒有權限 */
export const userChecked = ref(false);
/** 內容或登入狀態改變時遞增，畫面上的內容會跟著重新取得 */
export const contentVersion = ref(0);
/** 操作結果的提示文字 */
export const notice = ref('');

let noticeTimer = null;

function showNotice(message) {
  notice.value = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = '';
  }, 4000);
}

/** 內容已修改：清除快取並通知畫面 */
export function publish(message) {
  cache.clear();
  contentVersion.value++;
  if (message) showNotice(message);
}

function signedOut() {
  currentUser.value = null;
  publish();
  emitAuthChange({ type: 'logout' });
}

function sessionExpired() {
  signedOut();
  return Object.assign(new Error('登入已過期，請重新登入。'), { expired: true });
}

async function send(init) {
  let response;
  try {
    response = await fetch('/graphql', { method: 'POST', ...init });
  } catch {
    throw new Error('無法連線到伺服器，請檢查網路後再試一次。');
  }
  if (response.status === 401) throw sessionExpired();
  if (response.status === 413) {
    throw new Error(init.body instanceof FormData ? '檔案太大，超過網站設定的上傳大小上限。' : '內容太大，請縮短後再試一次。');
  }
  if (response.status === 403) throw new Error('沒有權限，或上傳連結已失效、過期或已達上限。');
  if (!response.ok) throw new Error(`伺服器發生錯誤（${response.status}），請稍後再試一次。`);
  const { data, errors } = await response.json();
  if (errors?.[0].extensions?.code === 'UNAUTHENTICATED') throw sessionExpired();
  if (errors?.length) throw new Error(errors[0].message);
  return Object.values(data)[0]; // 每個請求都只查詢一個欄位
}

/** 送出 GraphQL 查詢，回傳唯一一個欄位的值；擴充功能也用這個 */
export function query(text, variables) {
  return send({
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: text, variables }),
  });
}

/** 上傳單一檔案；variables 不含 file */
export function sendFile(text, variables, file, headers = {}) {
  const body = new FormData();
  body.append('operations', JSON.stringify({ query: text, variables: { ...variables, file: null } }));
  body.append('map', JSON.stringify({ 0: ['variables.file'] }));
  body.append('0', file);
  return send({ body, headers });
}

async function changed(request, message) {
  const result = await request;
  publish(message);
  return result;
}

/** 會改變內容的請求：完成後清除快取、更新畫面並顯示 message */
export const mutate = (text, variables, message) => changed(query(text, variables), message);

/** 依 id 刪除的 mutation */
export const deleter = (name, message) => (id) => mutate(`mutation ($id: ID!) { ${name}(id: $id) }`, { id }, message);

/** 可搜尋的清單查詢 */
export const searchList = (field, fields) => (limit, offset = 0, search = null) => query(
  `query ($search: String, $limit: Int, $offset: Int) {
    ${field}(search: $search, limit: $limit, offset: $offset) { ${fields} }
  }`,
  { search, limit, offset },
);

// 訪問人數
export const fetchTodayVisits = () => query('{ todayVisits }');
export const recordVisit = () => query('mutation { recordVisit }');

// 全站設定
const THEME_FIELDS = 'background surface text primary accent';
const SITE_CONFIG_FIELDS = `siteTitle logoText faviconUrl logoUrl campusUrl campusAlt heroPrefix heroTitle heroText
  footerTitle phone extension hours teachers { name email extension }
  defaultTheme lightTheme { ${THEME_FIELDS} } darkTheme { ${THEME_FIELDS} }
  signalSearch signalAiInput signalAiTrain serveLlmsTxt blockAiCrawlers stripExif limits { ${LIMIT_KEYS.join(' ')} }`;

export const fetchSiteConfig = () => query(`{ siteConfig { ${SITE_CONFIG_FIELDS} } }`);

/** 網站設定與頁首選單在同一個請求儲存；navigation 是 { utility, main }，每項是 { page } 或 { service } */
export const saveSiteSettings = (input) => mutate(
  'mutation ($input: SiteConfigInput!) { saveSiteConfig(input: $input) { siteTitle } }',
  { input },
  '網站設定已儲存',
);

/** 頁首選單在「所有頁面」編輯，需要 MANAGE_SITE_CONFIG */
export const saveNavigation = (navigation) => mutate(
  'mutation ($navigation: NavigationInput!) { saveNavigation(input: $navigation) { main { service } } }',
  { navigation },
  '頁首選單已儲存',
);

// 頁首選單
const NAV_LINK_FIELDS = 'service page { slug title root }';

export const fetchNavigation = () => query(
  `{ navigation { utility { ${NAV_LINK_FIELDS} } main { ${NAV_LINK_FIELDS} } } }`,
);

// 擴充功能
/** settings 是細項設定的值（伺服器傳 JSON 文字） */
export const fetchExtensions = async () => (await query('{ extensions { key label description path system enabled settings } }'))
  .map((extension) => ({ ...extension, settings: JSON.parse(extension.settings) }));

/** 需要 MANAGE_SITE_CONFIG；啟用時伺服器會把它加回頁首選單 */
export const setExtensionEnabled = (key, enabled, label) => mutate(
  'mutation ($key: String!, $enabled: Boolean!) { setExtensionEnabled(key: $key, enabled: $enabled) { key enabled } }',
  { key, enabled },
  `已${enabled ? '啟用' : '停用'}「${label}」`,
);

/** 需要 MANAGE_SITE_CONFIG；changes 只需要寫要改的項目 */
export const saveExtensionSettings = (key, changes, label) => mutate(
  'mutation ($key: String!, $settings: String!) { setExtensionSettings(key: $key, settings: $settings) { key } }',
  { key, settings: JSON.stringify(changes) },
  `已儲存「${label}」的設定`,
);

// 內文圖片
export const uploadContentImage = (file) => sendFile(
  'mutation ($file: File!) { uploadContentImage(file: $file) { url name } }',
  {},
  file,
);

// 頁面
export const fetchPages = () => query('{ pages { slug title root createdAt updatedAt } }');
export const fetchPage = (slug) => query('query ($slug: String!) { page(slug: $slug) { slug root title format html document updatedAt updatedBy } }', { slug });
export const fetchPageSource = (slug) => query('query ($slug: String!) { page(slug: $slug) { slug root title format source } }', { slug });

/**
 * format 是 MARKDOWN 或 HTML；root 決定網址在第一層或 /pages 底下。
 * previousSlug 是修改網址前的 slug。新增的頁面會由伺服器加到主選單的最後
 */
export const savePage = ({ slug, root = false, previousSlug = null, title, format, content }) => mutate(
  `mutation ($slug: String!, $root: Boolean, $previousSlug: String, $title: String!, $format: ContentFormat!, $content: String!) {
    savePage(slug: $slug, root: $root, previousSlug: $previousSlug, title: $title, format: $format, content: $content) { slug root }
  }`,
  { slug, root, previousSlug, title, format, content },
  '頁面已儲存',
);

export const deletePage = (slug) => mutate('mutation ($slug: String!) { deletePage(slug: $slug) }', { slug }, '頁面已刪除');

// 網站資料
/**
 * 上傳網站資料檔案，取代檔案裡有的項目。用 XMLHttpRequest 才能回報上傳進度（onProgress 收到 0～1）；
 * 回傳匯入的數量，只列出有包含的項目：{ pages, announcements, albums, photos, documents, users }
 */
export async function importSiteData(file, onProgress = () => {}) {
  const request = new XMLHttpRequest();
  const done = new Promise((resolve, reject) => {
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () => resolve();
    request.onerror = () => reject(new Error('無法連線到伺服器，或伺服器中斷了上傳，請再試一次。'));
  });
  request.open('POST', SITE_DATA_URL);
  request.send(file);
  await done;
  if (request.status === 401) throw sessionExpired();
  if (request.status !== 200) {
    throw new Error(request.getResponseHeader('Content-Type')?.startsWith('text/plain') ? request.responseText : `伺服器發生錯誤（${request.status}），請稍後再試一次。`);
  }
  publish('網站資料已匯入');
  const counts = JSON.parse(request.responseText);
  // 帳號也被取代時，自己的權限可能改變，密碼不同時也已經登出
  if (counts.users !== undefined) await loadCurrentUser();
  return counts;
}

// 登入
const USER_FIELDS = 'username displayName email permissions usesDefaultPassword disabled';

export async function loadCurrentUser() {
  try {
    currentUser.value = await query(`{ me { ${USER_FIELDS} } }`);
    if (currentUser.value) publish(); // 登入後才看得到未發布的內容
  } catch (error) {
    console.error(error);
  } finally {
    userChecked.value = true;
  }
}

export async function login(username, password) {
  currentUser.value = await query(
    `mutation ($username: String!, $password: String!) {
      login(username: $username, password: $password) { ${USER_FIELDS} }
    }`,
    { username, password },
  );
  publish('已登入');
  // 密碼只傳給擴充功能這一次（例如同時登入留言系統），不會保存；不用等它們完成
  emitAuthChange({ type: 'login', user: currentUser.value, password });
}

// 帳號：不影響網站內容，所以不清除快取
export const fetchUsers = () => query(`{ users { ${USER_FIELDS} } }`);

export async function changePassword({ currentPassword, newPassword }) {
  await query(
    'mutation ($currentPassword: String!, $newPassword: String!) { changePassword(currentPassword: $currentPassword, newPassword: $newPassword) }',
    { currentPassword, newPassword },
  );
  // 更新「還在使用預設密碼」的警告
  currentUser.value = await query(`{ me { ${USER_FIELDS} } }`);
  // 擴充功能（例如留言系統）一起更改密碼；回傳它們的說明，例如沒有一起更改的原因
  return emitAuthChange({ type: 'passwordChange', user: currentUser.value, currentPassword, newPassword });
}

/** 回傳 { user, notes }：notes 是擴充功能的說明（例如留言系統的帳號有沒有一起建立） */
export async function createUser({ username, displayName, email = '', password, permissions }) {
  const user = await query(
    `mutation ($username: String!, $displayName: String, $email: String, $password: String!, $permissions: [Permission!]!) {
      createUser(username: $username, displayName: $displayName, email: $email, password: $password, permissions: $permissions) { ${USER_FIELDS} }
    }`,
    { username, displayName, email, password, permissions },
  );
  return { user, notes: await emitAuthChange({ type: 'userCreate', user, password }) };
}

/** 更改顯示名稱；沒有 username 時改自己的。頁面下方的「最後編輯」會跟著變，所以要清除快取 */
export async function setDisplayName(displayName, username = null) {
  const user = await mutate(
    `mutation ($displayName: String!, $username: String) {
      setDisplayName(displayName: $displayName, username: $username) { ${USER_FIELDS} }
    }`,
    { displayName, username },
  );
  if (user.username === currentUser.value?.username) currentUser.value = user;
  return user;
}

export const setUserPermissions = (username, permissions) => query(
  `mutation ($username: String!, $permissions: [Permission!]!) {
    setUserPermissions(username: $username, permissions: $permissions) { ${USER_FIELDS} }
  }`,
  { username, permissions },
);

export const setUserDisabled = (username, disabled) => query(
  `mutation ($username: String!, $disabled: Boolean!) {
    setUserDisabled(username: $username, disabled: $disabled) { ${USER_FIELDS} }
  }`,
  { username, disabled },
);

/** 對方編輯過的頁面不再顯示編輯者，所以要清除快取 */
export const deleteUser = (username) => mutate('mutation ($username: String!) { deleteUser(username: $username) }', { username });

export async function setEmail(email, username = null) {
  const user = await mutate(
    `mutation ($email: String!, $username: String) {
      setEmail(email: $email, username: $username) { ${USER_FIELDS} }
    }`,
    { email, username },
  );
  if (user.username === currentUser.value?.username) currentUser.value = user;
  return user;
}

export async function logout() {
  await query('mutation { logout }');
  signedOut();
  showNotice('已登出');
}
