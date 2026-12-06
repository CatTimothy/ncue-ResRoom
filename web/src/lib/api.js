import { ref } from 'vue';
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
function publish(message) {
  cache.clear();
  contentVersion.value++;
  if (message) showNotice(message);
}

function signedOut() {
  currentUser.value = null;
  publish();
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
function sendFile(text, variables, file, headers = {}) {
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
const deleter = (name, message) => (id) => mutate(`mutation ($id: ID!) { ${name}(id: $id) }`, { id }, message);

/** 可搜尋的清單查詢 */
const searchList = (field, fields) => (limit, offset = 0, search = null) => query(
  `query ($search: String, $limit: Int, $offset: Int) {
    ${field}(search: $search, limit: $limit, offset: $offset) { ${fields} }
  }`,
  { search, limit, offset },
);

// 公告
const ANNOUNCEMENT_FIELDS = 'id title createdAt modifiedAt publishedAt';
const announcementWith = (extra) => (id) => query(
  `query ($id: ID!) { announcement(id: $id) { ${ANNOUNCEMENT_FIELDS} ${extra} } }`,
  { id },
);

export const fetchAnnouncements = searchList('announcements', ANNOUNCEMENT_FIELDS);
const ANNOUNCEMENT_INFO = 'unit deadline contactPerson extension';
export const fetchAnnouncement = announcementWith(`html ${ANNOUNCEMENT_INFO}`);
/** 編輯時才需要 Markdown 原文 */
export const fetchAnnouncementSource = announcementWith(`content ${ANNOUNCEMENT_INFO}`);

export const saveAnnouncement = ({ id = null, title, content, publishedAt, unit, deadline, contactPerson, extension }) => mutate(
  `mutation ($id: ID, $title: String!, $content: String!, $publishedAt: String, $unit: String, $deadline: String, $contactPerson: String, $extension: String) {
    saveAnnouncement(id: $id, title: $title, content: $content, publishedAt: $publishedAt, unit: $unit, deadline: $deadline, contactPerson: $contactPerson, extension: $extension) { id }
  }`,
  { id, title, content, publishedAt, unit, deadline, contactPerson, extension },
  id ? '公告已儲存' : '公告已新增',
);

export const deleteAnnouncement = deleter('deleteAnnouncement', '公告已刪除');

/** 不算內容修改，所以不清除快取；回傳目前的瀏覽人次 */
export const recordAnnouncementView = (id) => query('mutation ($id: ID!) { recordAnnouncementView(id: $id) }', { id });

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

// 相簿
const ALBUM_FIELDS = 'id name createdAt modifiedAt eventDate photoCount coverUrl hidden description';

export const fetchAlbums = searchList('albums', ALBUM_FIELDS);
export const fetchAlbum = (id) => query(`query ($id: ID!) { album(id: $id) { ${ALBUM_FIELDS} } }`, { id });

export const saveAlbum = ({ id = null, name, eventDate, hidden = false, description = '' }) => mutate(
  `mutation ($id: ID, $name: String!, $eventDate: String, $hidden: Boolean, $description: String) {
    saveAlbum(id: $id, name: $name, eventDate: $eventDate, hidden: $hidden, description: $description) { id }
  }`,
  { id, name, eventDate, hidden, description },
  id ? '相簿已儲存' : '相簿已新增',
);

export const deleteAlbum = deleter('deleteAlbum', '相簿已刪除');

// 照片
export const fetchPhotos = (albumId, limit, offset = 0) => query(
  `query ($albumId: ID!, $limit: Int, $offset: Int) {
    photos(albumId: $albumId, limit: $limit, offset: $offset) { id albumId url originalUrl alt filename }
  }`,
  { albumId, limit, offset },
);

/**
 * 依序上傳多張照片，一張失敗不影響其他張。每張都有自己的說明（item.alt）。
 * 清單由新到舊顯示，所以倒序送出，顯示時才會是選擇的順序。
 * 回傳 { uploaded, failed: [{ item, message }], remaining }；登入過期時會中止。
 */
export async function uploadPhotos(items, albumId, { onProgress = () => {}, shouldStop = () => false } = {}) {
  const pending = [...items].reverse();
  const failed = [];
  let uploaded = 0;
  let sent = 0;

  try {
    while (pending.length && !shouldStop()) {
      const item = pending.shift();
      onProgress(++sent);
      try {
        await sendFile(
          'mutation ($file: File!, $alt: String!, $albumId: ID!) { uploadPhoto(file: $file, alt: $alt, albumId: $albumId) { id } }',
          { alt: item.alt, albumId },
          item.file,
        );
        uploaded++;
      } catch (error) {
        if (error.expired) throw error; // 後面的也不用試了
        failed.unshift({ item, message: error.message });
      }
    }
  } finally {
    if (uploaded) publish(uploaded > 1 ? `已上傳 ${uploaded} 張照片` : '照片已上傳');
  }
  return { uploaded, failed, remaining: pending.reverse() };
}

export const updatePhoto = ({ id, alt, albumId }) => mutate(
  `mutation ($id: ID!, $alt: String!, $albumId: ID!) {
    updatePhoto(id: $id, alt: $alt, albumId: $albumId) { id }
  }`,
  { id, alt, albumId },
  '照片已儲存',
);

export const deletePhoto = deleter('deletePhoto', '照片已刪除');

/** 調整順序：放在 afterId 那張後面，afterId 是 null 時放到最前面 */
export const movePhoto = (id, afterId) => mutate(
  'mutation ($id: ID!, $afterId: ID) { movePhoto(id: $id, afterId: $afterId) }',
  { id, afterId },
  '順序已調整',
);

// 批次處理（src/extensions/photos/photos.js）
export const deletePhotos = (ids) => mutate('mutation ($ids: [ID!]!) { deletePhotos(ids: $ids) }', { ids }, `已刪除 ${ids.length} 張照片`);
export const movePhotos = (ids, albumId) => mutate(
  'mutation ($ids: [ID!]!, $albumId: ID!) { movePhotos(ids: $ids, albumId: $albumId) }',
  { ids, albumId },
  `已移動 ${ids.length} 張照片`,
);
/** items 是 [{ id, alt }] */
export const updatePhotoAlts = (items) => mutate(
  'mutation ($items: [PhotoAltInput!]!) { updatePhotoAlts(items: $items) }',
  { items },
  `已修改 ${items.length} 張照片的說明`,
);
/** 選取的照片原始檔打包成 ZIP 的下載網址（src/http/photo-zip.js） */
export const photoZipUrl = (ids) => `/files/photos.zip?ids=${ids.join(',')}`;

// 分享上傳連結：讓沒有帳號的人上傳照片到相簿（src/extensions/photos/upload-links.js）
const UPLOAD_LINK_FIELDS = 'id albumId createdBy createdAt expiresAt maxUploads uploadCount token';

export const fetchUploadLinks = (albumId) => query(
  `query ($albumId: ID!) { albumUploadLinks(albumId: $albumId) { ${UPLOAD_LINK_FIELDS} } }`,
  { albumId },
);

/** 回傳 { link, token }；權杖只有這次拿得到 */
export const createUploadLink = ({ albumId, days, maxUploads }) => query(
  `mutation ($albumId: ID!, $days: Int, $maxUploads: Int) {
    createAlbumUploadLink(albumId: $albumId, days: $days, maxUploads: $maxUploads) { token link { ${UPLOAD_LINK_FIELDS} } }
  }`,
  { albumId, days, maxUploads },
);

export const updateUploadLink = ({ id, expiresAt, maxUploads }) => query(
  `mutation ($id: ID!, $expiresAt: String, $maxUploads: Int) {
    updateAlbumUploadLink(id: $id, expiresAt: $expiresAt, maxUploads: $maxUploads) { ${UPLOAD_LINK_FIELDS} }
  }`,
  { id, expiresAt, maxUploads },
);
export const deleteUploadLink = (id) => query('mutation ($id: ID!) { deleteAlbumUploadLink(id: $id) }', { id });

export const uploadLinkUrl = (token) => `${window.location.origin}/photos/upload/${token}`;

/** 上傳頁的資訊；連結無效時是 null */
export const fetchUploadLinkInfo = (token) => query(
  'query ($token: String!) { albumUploadLink(token: $token) { albumName eventDate expiresAt remaining photos { id url originalUrl alt } } }',
  { token },
);

export const uploadPhotoWithLink = (token, file, alt) => sendFile(
  'mutation ($token: String!, $file: File!, $alt: String!) { uploadPhotoWithLink(token: $token, file: $file, alt: $alt) { id } }',
  { token, alt },
  file,
  { 'X-Upload-Token': token },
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

// 文件
export const fetchDocuments = (limit, offset = 0) => query(
  `query ($limit: Int, $offset: Int) {
    documents(limit: $limit, offset: $offset) { id title category url filename size }
  }`,
  { limit, offset },
);

const sendDocument = ({ file, title, category }) => sendFile(
  'mutation ($file: File!, $title: String!, $category: String) { uploadDocument(file: $file, title: $title, category: $category) { id title url } }',
  { title, category },
  file,
);

/**
 * 依序上傳多份，一份失敗不影響其他份；回傳每份的結果（同 Promise.allSettled）。
 * 登入過期時後面的就不用試了。全部完成後只更新一次畫面。
 */
export async function uploadDocuments(documents) {
  const results = [];
  for (const document of documents) {
    try {
      results.push({ status: 'fulfilled', value: await sendDocument(document) });
    } catch (reason) {
      results.push({ status: 'rejected', reason });
      if (reason.expired) return results;
    }
  }
  if (results.some((result) => result.status === 'fulfilled')) publish('文件已上傳');
  return results;
}

export const updateDocument = ({ id, title, category }) => mutate(
  'mutation ($id: ID!, $title: String!, $category: String) { updateDocument(id: $id, title: $title, category: $category) { id } }',
  { id, title, category },
  '文件已儲存',
);

export const deleteDocument = deleter('deleteDocument', '文件已刪除');

/** 多選操作：回傳實際處理的份數 */
export const setDocumentsCategory = (ids, category) => mutate(
  'mutation ($ids: [ID!]!, $category: String) { setDocumentsCategory(ids: $ids, category: $category) }',
  { ids, category },
  `已變更 ${ids.length} 份文件的分類`,
);

export const deleteDocuments = (ids) => mutate(
  'mutation ($ids: [ID!]!) { deleteDocuments(ids: $ids) }',
  { ids },
  `已刪除 ${ids.length} 份文件`,
);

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
const USER_FIELDS = 'username displayName permissions usesDefaultPassword disabled';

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
}

export const createUser = ({ username, displayName, password, permissions }) => query(
  `mutation ($username: String!, $displayName: String, $password: String!, $permissions: [Permission!]!) {
    createUser(username: $username, displayName: $displayName, password: $password, permissions: $permissions) { ${USER_FIELDS} }
  }`,
  { username, displayName, password, permissions },
);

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

export async function logout() {
  await query('mutation { logout }');
  signedOut();
  showNotice('已登出');
}
