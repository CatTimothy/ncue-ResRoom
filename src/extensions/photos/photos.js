import { fail } from '../../lib/errors.js';
import { hasPermission, withPermission } from '../../lib/guards.js';
import { paging } from '../../lib/search.js';

export const photosTypeDefs = /* GraphQL */ `
  type Photo {
    id: ID!
    albumId: ID!
    "網頁顯示用的壓縮版"
    url: String!
    "下載用的原始檔"
    originalUrl: String!
    alt: String!
    createdAt: String!
  }

  extend type Query {
    "隱藏的相簿只有管理相簿的人拿得到照片，其他人是空的清單"
    photos(albumId: ID!, limit: Int = 50, offset: Int = 0): [Photo!]!
  }

  extend type Mutation {
    uploadPhoto(file: File!, alt: String!, albumId: ID!): Photo!
    "可同時把照片移到另一本相簿"
    updatePhoto(id: ID!, alt: String!, albumId: ID!): Photo!
    deletePhoto(id: ID!): Boolean!
  }
`;

export function createPhotosResolvers({ db, storage }) {
  return {
    Query: {
      photos: (_, { albumId, limit, offset }, context) => db.prepare(`
        SELECT p.* FROM photos p JOIN albums a ON a.id = p.album_id
        WHERE p.album_id = $1 AND ($4::boolean OR NOT a.hidden)
        ORDER BY p.id DESC ${paging(2)}
      `).all(albumId, limit, offset, hasPermission(context, 'MANAGE_ALBUMS')),
    },

    Mutation: withPermission('MANAGE_ALBUMS', {
      uploadPhoto: (_, { file, alt, albumId }) => storage.saveImage(file, (storedName, filename) => db.prepare(`
        INSERT INTO photos (stored_name, alt, album_id, filename) VALUES ($1, $2, $3, $4) RETURNING *
      `).get(storedName, alt, albumId, filename)),

      async updatePhoto(_, { id, alt, albumId }) {
        // 內文圖片（album_id 是 NULL）不屬於相簿，不能從這裡修改或刪除
        const row = await db.prepare('UPDATE photos SET alt = $1, album_id = $2 WHERE id = $3 AND album_id IS NOT NULL RETURNING *')
          .get(alt, albumId, id);
        return row ?? fail('找不到這張照片');
      },

      async deletePhoto(_, { id }) {
        const row = await db.prepare('DELETE FROM photos WHERE id = $1 AND album_id IS NOT NULL RETURNING stored_name').get(id);
        if (!row) return false;
        await storage.removeFiles([row.storedName]);
        return true;
      },
    }),

    Photo: { url: storage.displayUrlOf, originalUrl: storage.urlOf },
  };
}
