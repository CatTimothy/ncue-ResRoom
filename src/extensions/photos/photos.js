import { fail } from '../../lib/errors.js';
import { hasPermission, withPermission } from '../../lib/guards.js';
import { paging } from '../../lib/search.js';

/** 批次處理一次最多幾張 */
export const MAX_BATCH = 1000;

/** 批次處理的照片 id；太多或格式不對時丟出錯誤 */
function batchIds(ids) {
  if (!ids.length) fail('請先選擇照片');
  if (ids.length > MAX_BATCH) fail(`一次最多處理 ${MAX_BATCH} 張照片`);
  if (!ids.every((id) => /^\d{1,18}$/.test(id))) fail('找不到這張照片');
  return ids;
}

export const photosTypeDefs = /* GraphQL */ `
  type Photo {
    id: ID!
    albumId: ID!
    "網頁顯示用的壓縮版"
    url: String!
    "下載用的原始檔"
    originalUrl: String!
    alt: String!
    "原始檔名；舊版上傳的照片可能沒有"
    filename: String
    createdAt: String!
  }

  "批次修改說明的一張照片"
  input PhotoAltInput {
    id: ID!
    alt: String!
  }

  extend type Query {
    "隱藏的相簿只有管理相簿的人拿得到照片，其他人是空的清單"
    photos(albumId: ID!, limit: Int = 50, offset: Int = 0): [Photo!]!
  }

  extend type Mutation {
    uploadPhoto(file: File!, alt: String!, albumId: ID!): Photo!
    "可同時把照片移到另一本相簿（移過去的照片排在最前面）"
    updatePhoto(id: ID!, alt: String!, albumId: ID!): Photo!
    deletePhoto(id: ID!): Boolean!
    "調整照片在相簿裡的順序：放在 afterId 那張的後面；afterId 是 null 時放到最前面。兩張要在同一本相簿"
    movePhoto(id: ID!, afterId: ID): Boolean!
    "以下是批次處理，一次最多 ${MAX_BATCH} 張，回傳處理了幾張"
    deletePhotos(ids: [ID!]!): Int!
    "移到另一本相簿，排在最前面，彼此的順序不變"
    movePhotos(ids: [ID!]!, albumId: ID!): Int!
    "每張照片各自的說明"
    updatePhotoAlts(items: [PhotoAltInput!]!): Int!
  }
`;

export function createPhotosResolvers({ db, storage }) {
  return {
    Query: {
      photos: (_, { albumId, limit, offset }, context) => db.prepare(`
        SELECT p.* FROM photos p JOIN albums a ON a.id = p.album_id
        WHERE p.album_id = $1 AND ($4::boolean OR NOT a.hidden)
        ORDER BY p.position DESC, p.id DESC ${paging(2)}
      `).all(albumId, limit, offset, hasPermission(context, 'MANAGE_ALBUMS')),
    },

    Mutation: withPermission('MANAGE_ALBUMS', {
      uploadPhoto: (_, { file, alt, albumId }) => storage.saveImage(file, (storedName, filename) => db.prepare(`
        INSERT INTO photos (stored_name, alt, album_id, filename) VALUES ($1, $2, $3, $4) RETURNING *
      `).get(storedName, alt, albumId, filename)),

      async updatePhoto(_, { id, alt, albumId }) {
        // 內文圖片（album_id 是 NULL）不屬於相簿，不能從這裡修改或刪除
        const row = await db.prepare(`
          UPDATE photos SET alt = $1, album_id = $2,
            position = CASE WHEN album_id = $2 THEN position ELSE nextval('photos_position_seq') END
          WHERE id = $3 AND album_id IS NOT NULL RETURNING *
        `).get(alt, albumId, id);
        return row ?? fail('找不到這張照片');
      },

      async deletePhoto(_, { id }) {
        const row = await db.prepare('DELETE FROM photos WHERE id = $1 AND album_id IS NOT NULL RETURNING stored_name').get(id);
        if (!row) return false;
        await storage.removeFiles([row.storedName]);
        return true;
      },

      async movePhoto(_, { id, afterId }) {
        if (afterId === null || afterId === undefined) {
          const row = await db.prepare(`
            UPDATE photos SET position = nextval('photos_position_seq') WHERE id = $1 AND album_id IS NOT NULL RETURNING id
          `).get(id);
          return Boolean(row) || fail('找不到這張照片');
        }
        // position 大的在前面：afterId 後面的照片都往後挪一格，空出來的位置給這張
        const row = await db.prepare(`
          WITH moving AS (SELECT id, album_id FROM photos WHERE id = $1 AND album_id IS NOT NULL),
          target AS (SELECT p.position, p.album_id FROM photos p JOIN moving m ON p.album_id = m.album_id WHERE p.id = $2 AND p.id <> m.id),
          shifted AS (
            UPDATE photos p SET position = p.position - 1 FROM target t, moving m
            WHERE p.album_id = t.album_id AND p.position < t.position AND p.id <> m.id
          )
          UPDATE photos p SET position = t.position - 1 FROM target t, moving m WHERE p.id = m.id RETURNING p.id
        `).get(id, afterId);
        return Boolean(row) || fail('找不到這張照片，或兩張照片不在同一本相簿');
      },

      async deletePhotos(_, { ids }) {
        const rows = await db.prepare('DELETE FROM photos WHERE id = ANY($1::bigint[]) AND album_id IS NOT NULL RETURNING stored_name')
          .all(batchIds(ids));
        await storage.removeFiles(rows.map((row) => row.storedName));
        return rows.length;
      },

      async movePhotos(_, { ids, albumId }) {
        // 依原本的順序取號，移過去後彼此的順序不變
        const { changes } = await db.prepare(`
          UPDATE photos p SET album_id = $2, position = s.position
          FROM (
            SELECT id, nextval('photos_position_seq') AS position FROM (
              SELECT id FROM photos WHERE id = ANY($1::bigint[]) AND album_id IS NOT NULL AND album_id <> $2 ORDER BY position, id
            ) ordered
          ) s
          WHERE p.id = s.id
        `).run(batchIds(ids), albumId);
        return changes;
      },

      async updatePhotoAlts(_, { items }) {
        const ids = batchIds(items.map((item) => item.id));
        const alts = items.map((item) => item.alt.trim());
        if (alts.some((alt) => !alt)) fail('照片說明不可為空');
        if (alts.some((alt) => alt.length > 500)) fail('照片說明不可超過 500 字');
        const { changes } = await db.prepare(`
          UPDATE photos p SET alt = v.alt FROM unnest($1::bigint[], $2::text[]) AS v (id, alt)
          WHERE p.id = v.id AND p.album_id IS NOT NULL
        `).run(ids, alts);
        return changes;
      },
    }),

    Photo: { url: storage.displayUrlOf, originalUrl: storage.urlOf },
  };
}
