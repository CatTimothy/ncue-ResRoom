// 擴充功能的 GraphQL 請求；共用的 query、mutate 等在 ../../lib/api.js
import { deleter, mutate, publish, query, searchList, sendFile } from '../../lib/api.js';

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
