// 分享上傳連結：讓沒有帳號的人在期限內上傳照片到指定的相簿。
// 連結裡的權杖只在建立時回傳一次，資料庫只存雜湊；請求檢查（src/http/request-guard.js）用 X-Upload-Token 標頭放行上傳
import { createHash, randomBytes } from 'node:crypto';
import { fail, gqlError } from '../../lib/errors.js';
import { requirePermission, withPermission } from '../../lib/guards.js';
import { rangeError } from '../../lib/limits.js';
import { extensionSettingsOf } from '../state.js';
import { megabytes } from '../../lib/storage.js';

const hashToken = (token) => createHash('sha256').update(token).digest();

/** 經由上傳連結上傳的單一檔案上限（擴充功能設定的 linkMaxFileMb）；有帳號的人上傳依網站限制的 uploadMaxMb */
export async function maxLinkUploadBytes(db) {
  const { linkMaxFileMb } = await extensionSettingsOf(db, 'PHOTOS');
  return linkMaxFileMb === 0 ? Infinity : linkMaxFileMb * 1024 * 1024; // 0 表示不限
}

const VALID = 'expires_at > now() AND upload_count < max_uploads';

/** 權杖目前可以上傳嗎；請求檢查在解析內容之前呼叫 */
export async function uploadTokenAllows(db, token) {
  if (typeof token !== 'string' || token.length > 100) return false;
  return Boolean(await db.prepare(`SELECT 1 FROM album_upload_links WHERE token_hash = $1 AND ${VALID}`).get(hashToken(token)));
}

export const uploadLinksTypeDefs = /* GraphQL */ `
  type AlbumUploadLink {
    id: ID!
    albumId: ID!
    "建立的帳號；帳號刪除後為 null"
    createdBy: String
    createdAt: String!
    expiresAt: String!
    maxUploads: Int!
    uploadCount: Int!
    "連結的權杖，網址是 /photos/upload/<token>；只有管理相簿的人查得到。舊版建立的連結沒有記錄，是 null"
    token: String
  }

  type CreatedAlbumUploadLink {
    link: AlbumUploadLink!
    "連結的權杖，只在建立時回傳這一次；網址是 /photos/upload/<token>"
    token: String!
  }

  "上傳頁顯示的資訊，給沒有帳號的人看"
  type AlbumUploadLinkInfo {
    albumName: String!
    eventDate: String!
    expiresAt: String!
    "還可以上傳幾張"
    remaining: Int!
    "這本相簿的所有照片，依相簿的順序；拿到連結的人可以看到，相簿隱藏時也一樣"
    photos: [Photo!]!
  }

  extend type Query {
    "需要 MANAGE_ALBUMS"
    albumUploadLinks(albumId: ID!): [AlbumUploadLink!]!
    "不需要登入；連結無效、過期或已用完時為 null"
    albumUploadLink(token: String!): AlbumUploadLinkInfo
  }

  extend type Mutation {
    "需要 MANAGE_ALBUMS。days 是有效天數，maxUploads 是最多可以上傳幾張；上限與沒有提供時的預設值在網站設定（limits）"
    createAlbumUploadLink(albumId: ID!, days: Int, maxUploads: Int): CreatedAlbumUploadLink!
    "需要 MANAGE_ALBUMS；修改到期時間（ISO 8601，要在現在之後、有效天數上限以內）或最多上傳張數（不少於已上傳的張數），沒有提供的維持原狀。過期或用完的連結修改後可以再使用"
    updateAlbumUploadLink(id: ID!, expiresAt: String, maxUploads: Int): AlbumUploadLink!
    "需要 MANAGE_ALBUMS；刪除後連結立刻失效，已上傳的照片保留"
    deleteAlbumUploadLink(id: ID!): Boolean!
    "不需要登入，用上傳連結的權杖上傳一張照片；請求要帶 X-Upload-Token 標頭"
    uploadPhotoWithLink(token: String!, file: File!, alt: String!): Photo!
  }
`;

export function createUploadLinksResolvers({ db, storage }) {
  return {
    Query: {
      albumUploadLinks(_, { albumId }, context) {
        requirePermission(context, 'MANAGE_ALBUMS');
        return db.prepare('SELECT * FROM album_upload_links WHERE album_id = $1 ORDER BY id DESC').all(albumId);
      },

      albumUploadLink: (_, { token }) => db.prepare(`
        SELECT l.album_id, a.name AS album_name, a.event_date, l.expires_at, l.max_uploads - l.upload_count AS remaining
        FROM album_upload_links l JOIN albums a ON a.id = l.album_id
        WHERE l.token_hash = $1 AND l.expires_at > now() AND l.upload_count < l.max_uploads
      `).get(hashToken(token)),
    },

    Mutation: {
      ...withPermission('MANAGE_ALBUMS', {
        async createAlbumUploadLink(_, { albumId, days: givenDays, maxUploads: givenUploads }, context) {
          const limits = await extensionSettingsOf(db, 'PHOTOS');
          const days = givenDays ?? limits.linkDefaultDays;
          const maxUploads = givenUploads ?? limits.linkDefaultUploads;
          const problem = rangeError('有效天數', days, 1, limits.linkMaxDays, '天')
            ?? rangeError('最多上傳張數', maxUploads, 1, limits.linkMaxUploads, '張');
          if (problem) fail(problem);
          const token = randomBytes(24).toString('base64url');
          const link = await db.prepare(`
            INSERT INTO album_upload_links (token_hash, token, album_id, created_by, expires_at, max_uploads)
            VALUES ($1, $6, $2, $3, now() + $4::int * interval '1 day', $5)
            RETURNING *
          `).get(hashToken(token), albumId, context.user.username, days, maxUploads, token);
          return { link, token };
        },

        async updateAlbumUploadLink(_, { id, expiresAt = null, maxUploads = null }) {
          const current = await db.prepare('SELECT * FROM album_upload_links WHERE id = $1').get(id) ?? fail('找不到這個上傳連結');
          const limits = await extensionSettingsOf(db, 'PHOTOS');
          let expiry = current.expiresAt;
          if (expiresAt !== null) {
            const time = new Date(expiresAt).getTime();
            if (Number.isNaN(time)) fail('到期時間的格式不正確');
            if (time <= Date.now()) fail('到期時間要在現在之後');
            if (time > Date.now() + limits.linkMaxDays * 86400000) fail(`到期時間最多是 ${limits.linkMaxDays} 天後`);
            expiry = new Date(time).toISOString();
          }
          if (maxUploads !== null) {
            const problem = rangeError('最多上傳張數', maxUploads, 1, limits.linkMaxUploads, '張');
            if (problem) fail(problem);
            if (maxUploads < current.uploadCount) fail(`「最多上傳張數」不可少於已上傳的 ${current.uploadCount} 張`);
          }
          // 張數也在 SQL 檢查，避免同時有人上傳時變得比已上傳的少
          const link = await db.prepare(`
            UPDATE album_upload_links SET expires_at = $2, max_uploads = COALESCE($3, max_uploads)
            WHERE id = $1 AND ($3::int IS NULL OR $3 >= upload_count) RETURNING *
          `).get(id, expiry, maxUploads);
          return link ?? fail('已上傳的張數剛好改變了，請重新開啟後再試一次');
        },

        async deleteAlbumUploadLink(_, { id }) {
          const { changes } = await db.prepare('DELETE FROM album_upload_links WHERE id = $1').run(id);
          return changes > 0;
        },
      }),

      async uploadPhotoWithLink(_, { token, file, alt }) {
        // 先佔用一個名額，同時上傳很多張也不會超過上限；儲存失敗時歸還
        const link = await db.prepare(`
          UPDATE album_upload_links SET upload_count = upload_count + 1
          WHERE token_hash = $1 AND ${VALID}
          RETURNING id, album_id
        `).get(hashToken(token));
        if (!link) throw gqlError('這個上傳連結已失效、過期或已達上傳張數上限', 'FORBIDDEN');
        try {
          const maxBytes = await maxLinkUploadBytes(db);
          if (file.size > maxBytes) fail(`每張照片不可大於 ${maxBytes / 1024 / 1024} MB（「${file.name}」是 ${megabytes(file.size)} MB）`);
          return await storage.saveImage(file, (storedName, filename) => db.prepare(`
            INSERT INTO photos (stored_name, alt, album_id, filename) VALUES ($1, $2, $3, $4) RETURNING *
          `).get(storedName, alt, link.albumId, filename));
        } catch (error) {
          await db.prepare('UPDATE album_upload_links SET upload_count = upload_count - 1 WHERE id = $1 AND upload_count > 0').run(link.id);
          throw error;
        }
      },
    },

    AlbumUploadLinkInfo: {
      photos: (info) => db.prepare('SELECT * FROM photos WHERE album_id = $1 ORDER BY position DESC, id DESC').all(info.albumId),
    },
  };
}
