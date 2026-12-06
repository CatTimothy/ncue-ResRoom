import { fail } from '../../lib/errors.js';
import { hasPermission, withPermission } from '../../lib/guards.js';
import { paging, searchCondition, searchParams, TAIPEI_TODAY } from '../../lib/search.js';

export const albumsTypeDefs = /* GraphQL */ `
  type Album {
    id: ID!
    name: String!
    createdAt: String!
    modifiedAt: String!
    "活動日期 YYYY-MM-DD；相簿依此由新到舊排列"
    eventDate: String!
    photoCount: Int!
    "封面的壓縮版網址；沒有照片時為 null"
    coverUrl: String
    "隱藏的相簿只有管理相簿的人看得到"
    hidden: Boolean!
    "相簿的說明，純文字，保留換行；沒有說明時是空字串"
    description: String!
  }

  extend type Query {
    "search 比對相簿名稱或活動日期。沒有管理相簿權限時，不列出沒有照片或隱藏的相簿"
    albums(search: String, limit: Int = 20, offset: Int = 0): [Album!]!
    "隱藏的相簿只有管理相簿的人拿得到，其他人是 null"
    album(id: ID!): Album
  }

  extend type Mutation {
    "未提供 id 時新增，提供時更新。未提供 eventDate、hidden、description 時，新增用今天（台灣時區）、不隱藏與沒有說明，更新則不變。說明的頭尾空白會去除"
    saveAlbum(id: ID, name: String!, eventDate: String, hidden: Boolean, description: String): Album!
    "連同相簿內的照片一起刪除"
    deleteAlbum(id: ID!): Boolean!
  }
`;

const ALBUM_FIELDS = `
  a.*,
  (SELECT count(*)::int FROM photos p WHERE p.album_id = a.id) AS photo_count,
  (SELECT p.stored_name FROM photos p WHERE p.album_id = a.id ORDER BY p.position DESC, p.id DESC LIMIT 1) AS cover_stored_name
`;

export function createAlbumsResolvers({ db, storage }) {
  const withCount = (id) => db.prepare(`SELECT ${ALBUM_FIELDS} FROM albums a WHERE a.id = $1`).get(id);

  return {
    Query: {
      albums: (_, { search, limit, offset }, context) => db.prepare(`
        SELECT ${ALBUM_FIELDS} FROM albums a
        WHERE ($1::boolean OR NOT a.hidden AND EXISTS (SELECT 1 FROM photos p WHERE p.album_id = a.id))
          AND ${searchCondition('name', 'a.event_date')}
        ORDER BY event_date DESC, id DESC
        ${paging(6)}
      `).all(hasPermission(context, 'MANAGE_ALBUMS'), ...searchParams(search), limit, offset),

      async album(_, { id }, context) {
        const album = await withCount(id);
        return album && (!album.hidden || hasPermission(context, 'MANAGE_ALBUMS')) ? album : null;
      },
    },

    Mutation: withPermission('MANAGE_ALBUMS', {
      async saveAlbum(_, { id, name, eventDate, hidden, description }) {
        const text = description?.trim() ?? null;
        if (id == null) {
          const created = await db.prepare(`
            INSERT INTO albums (name, event_date, hidden, description)
            VALUES ($1, COALESCE($2::date, ${TAIPEI_TODAY}), COALESCE($3::boolean, false), COALESCE($4, '')) RETURNING id
          `).get(name, eventDate ?? null, hidden ?? null, text);
          return withCount(created.id);
        }
        const updated = await db.prepare(`
          UPDATE albums SET name = $1, event_date = COALESCE($2::date, event_date), hidden = COALESCE($4::boolean, hidden),
            description = COALESCE($5, description), modified_at = now()
          WHERE id = $3 RETURNING id
        `).get(name, eventDate ?? null, id, hidden ?? null, text);
        return updated ? withCount(id) : fail('找不到這本相簿');
      },

      async deleteAlbum(_, { id }) {
        const photos = await db.prepare('SELECT stored_name FROM photos WHERE album_id = $1').all(id);
        const { changes } = await db.prepare('DELETE FROM albums WHERE id = $1').run(id);
        await storage.removeFiles(photos.map((photo) => photo.storedName));
        return changes > 0;
      },
    }),

    Album: {
      coverUrl: ({ coverStoredName }) => (coverStoredName ? storage.displayUrlOf({ storedName: coverStoredName }) : null),
    },
  };
}
