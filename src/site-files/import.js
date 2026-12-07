// 匯入網站資料：資料裡有的項目（site-data.json，見 web/src/shared/siteDataParts.js）整份取代，其他的維持原狀。
// 先把圖片與文件寫進上傳資料夾、組好所有資料列，最後用 schema.sql 的 import_site() 一次寫入；
// 任何一步失敗都會刪掉這次寫入的檔案，資料庫維持原狀
import { basename, extname } from 'node:path';
import { snakeizeKeys } from '../db/index.js';
import { isObject, validSettings } from '../../web/src/shared/extensionSettings.js';
import { EXTENSIONS } from '../extensions/index.js';
import { NAV_SERVICES } from '../graphql/navigation.js';
import { fail } from '../lib/errors.js';
import { isPasswordHash } from '../lib/password.js';
import { normalizePermissions } from '../lib/permissions.js';
import { PLACEHOLDER } from './format.js';
import { readSite } from './read.js';

/** 舊版存在網站設定 limits 裡、現在屬於擴充功能設定的數值（和 src/db/schema.sql 的升級一致） */
const LEGACY_LIMITS = {
  ANNOUNCEMENTS: ['homeAnnouncements'],
  PHOTOS: ['homeAlbums', 'albumSectionPhotos', 'linkMaxDays', 'linkDefaultDays', 'linkMaxUploads', 'linkDefaultUploads', 'linkMaxFileMb'],
  DOCUMENTS: ['documentMaxMb'],
};

const DEFAULT_NAVIGATION = { utility: [{ service: 'HOME' }], main: [{ service: 'ANNOUNCEMENTS' }, { service: 'PHOTOS' }] };

/** 資料裡寫的 id 沒重複就沿用（網址不變），其餘的接在後面編號 */
function assignIds(items) {
  const used = new Set();
  for (const item of items) {
    const id = Number(item.id);
    item.id = Number.isSafeInteger(id) && id > 0 && !used.has(id) ? id : null;
    if (item.id) used.add(item.id);
  }
  let next = Math.max(0, ...used);
  for (const item of items) item.id ??= ++next;
}

/** 依 placeholder 換掉內文裡的 {{image:...}}、{{document:...}} */
async function replacePlaceholders(text, resolve) {
  const values = await Promise.all([...text.matchAll(PLACEHOLDER)].map(([, kind, path]) => resolve(kind, path.trim())));
  let index = 0;
  return text.replace(PLACEHOLDER, () => values[index++]);
}

/** users.json 的帳號轉成資料列；權限只保留這個網站有的 */
function userRows(users) {
  if (!Array.isArray(users)) fail('「users.json」的格式不正確，應該是帳號的清單');
  const seen = new Set();
  const rows = users.map((user, index) => {
    const label = `users.json 的第 ${index + 1} 個帳號`;
    if (!user || typeof user !== 'object' || typeof user.username !== 'string') fail(`${label}沒有帳號名稱`);
    const { username } = user;
    if (seen.has(username)) fail(`users.json 裡的帳號「${username}」重複`);
    seen.add(username);
    if (!isPasswordHash(user.passwordHash)) fail(`帳號「${username}」的密碼雜湊（passwordHash）格式不正確`);
    return {
      username,
      password_hash: user.passwordHash,
      permissions: normalizePermissions(Array.isArray(user.permissions) ? user.permissions : []),
      display_name: typeof user.displayName === 'string' ? user.displayName : '',
      email: typeof user.email === 'string' ? user.email : '',
      disabled: user.disabled === true,
    };
  });
  // 至少要有一個帳號能管理帳號，否則匯入後沒有人能再新增帳號或更改權限
  if (!rows.some((row) => row.permissions.includes('MANAGE_USERS') && !row.disabled)) fail('users.json 裡至少要有一個有帳號管理權限、沒有停用的帳號');
  return rows;
}

/**
 * 回傳匯入的數量，只列出有包含的項目：{ pages, announcements, albums, photos, documents, users }。
 * canManageUsers：匯入的人有沒有帳號管理權限；沒有的話不能匯入包含帳號的資料
 */
export async function importSite({ db, storage, source, canManageUsers = false }) {
  const site = await readSite(source);
  const has = (part) => site.parts.includes(part);
  if (!site.parts.length) fail('這份網站資料沒有包含任何項目');
  if (has('users') && !canManageUsers) fail('這份網站資料包含帳號（users.json），匯入需要帳號管理的權限');
  const users = has('users') ? userRows(site.users) : null;
  const written = [];
  const photos = [];

  // 照片的 id 由資料庫產生：沒有取代的相簿與內文圖片還留著，不能和它們重複
  async function saveImage(path, albumId, alt) {
    if (!site.has(path)) fail(`找不到圖片「${path}」`);
    const file = new File([await site.read(path)], basename(path));
    return storage.saveImage(file, async (storedName, filename) => {
      written.push(storedName);
      const row = { stored_name: storedName, alt, album_id: albumId, filename };
      photos.push(row);
      return row;
    });
  }

  // 內文圖片與網站設定的圖片：同一個檔案只存一次
  const imageUrls = new Map();
  async function contentImage(path) {
    if (!imageUrls.has(path)) {
      const row = await saveImage(path, null, basename(path, extname(path)) || 'image');
      imageUrls.set(path, storage.displayUrlOf({ storedName: row.stored_name }));
    }
    return imageUrls.get(path);
  }

  try {
    const tables = {};

    const documentUrls = new Map();
    if (has('documents')) {
      tables.documents = [];
      for (const [index, doc] of site.documents.entries()) {
        const bytes = await site.read(doc.path);
        const storedName = await storage.save(bytes, extname(doc.filename).toLowerCase(), async (name) => name);
        written.push(storedName);
        tables.documents.push({
          id: index + 1, stored_name: storedName, title: doc.title, category: doc.category, filename: doc.filename, size: bytes.length,
          ...(doc.createdAt && { created_at: doc.createdAt }),
        });
        documentUrls.set(doc.file, storage.urlOf({ storedName }));
      }
    }

    const resolve = async (kind, path) => {
      if (kind === 'image') return contentImage(`images/${path}`);
      return documentUrls.get(path) ?? fail(`內容引用的文件「documents/${path}」不存在`);
    };

    if (has('pages')) {
      // 最後編輯的帳號：匯入後的帳號（有包含帳號時是資料裡的帳號）沒有同名的就不記錄
      const usernames = new Set(users?.map((user) => user.username)
        ?? (await db.prepare('SELECT username FROM users').all()).map((user) => user.username));
      tables.pages = [];
      for (const page of site.pages) {
        tables.pages.push({
          slug: page.slug, root: page.root, title: page.title, format: page.format, source: await replacePlaceholders(page.source, resolve),
          ...(page.createdAt && { created_at: page.createdAt }),
          ...(page.updatedAt && { updated_at: page.updatedAt }),
          ...(usernames.has(page.updatedBy) && { updated_by: page.updatedBy }),
        });
      }
    }

    if (has('announcements')) {
      assignIds(site.announcements);
      tables.announcements = [];
      for (const { content, ...item } of site.announcements) {
        tables.announcements.push({ ...snakeizeKeys(item), content: await replacePlaceholders(content, resolve) });
      }
    }

    if (has('albums')) {
      assignIds(site.albums);
      tables.albums = [];
      for (const { photos: albumPhotos, ...album } of site.albums) {
        tables.albums.push(snakeizeKeys(album));
        for (const photo of albumPhotos) await saveImage(photo.path, album.id, photo.alt);
      }
    }

    // 只取代頁面時，頁首選單由 import_site() 保留
    if (has('config')) {
      const { images = {}, ...settings } = site.config ?? {};
      const config = { ...snakeizeKeys(settings), id: true };
      // 擴充功能的數值不留在網站設定（見 LEGACY_LIMITS，匯入擴充功能時移過去）
      if (isObject(config.limits)) {
        const legacyNames = new Set(Object.values(LEGACY_LIMITS).flat());
        config.limits = Object.fromEntries(Object.entries(config.limits).filter(([name]) => !legacyNames.has(name)));
      }
      for (const [field, name] of Object.entries(images)) {
        Object.assign(config, snakeizeKeys({ [field]: await contentImage(`branding/${name}`) }));
      }
      tables.site_config = [config];

      // 選單連到的頁面：有取代頁面時是資料裡的頁面，否則是網站上現有的
      const slugs = new Set(tables.pages?.map((page) => page.slug)
        ?? (await db.prepare('SELECT slug FROM pages').all()).map((row) => row.slug));
      const navigation = site.navigation ?? DEFAULT_NAVIGATION;
      tables.navigation_links = Object.entries({ UTILITY: navigation.utility, MAIN: navigation.main }).flatMap(([menu, items]) => (items ?? [])
        .filter(({ page, service }) => (page ? slugs.has(page) : NAV_SERVICES.includes(service)))
        .map(({ page = null, service = null }, position) => ({ menu, position, page_slug: page, service: page ? null : service })));
    }

    if (has('extensions')) {
      // 只保留這個網站有的擴充功能；值是 { enabled, settings }，舊版的檔案可能只有 true、false（細項設定只留下定義過、值正確的）。
      // 舊版的檔案把擴充功能的數值存在網站設定的 limits，有匯入網站設定時一起移過來，擴充功能自己的設定優先
      const states = isObject(site.extensions) ? site.extensions : {};
      const legacy = has('config') && isObject(site.config?.limits) ? site.config.limits : {};
      tables.extensions = EXTENSIONS.flatMap((extension) => {
        const state = states[extension.key];
        const fromLimits = Object.fromEntries((LEGACY_LIMITS[extension.key] ?? []).filter((name) => name in legacy).map((name) => [name, legacy[name]]));
        const enabled = typeof state === 'boolean' ? state : state?.enabled ?? (Object.keys(fromLimits).length ? true : undefined);
        if (typeof enabled !== 'boolean') return [];
        return [{ key: extension.key, enabled, settings: validSettings(extension, { ...fromLimits, ...state?.settings }) }];
      });
    }
    if (has('visits')) tables.daily_visits = site.visits;
    if (users) tables.users = users;
    if (photos.length) tables.photos = photos;

    // 匯入前的檔案：被取代的相簿照片與文件匯入後刪除；內文圖片只有在取代了會引用圖片的內容時才檢查，沒有內容引用的才刪除
    const checkImages = has('pages') || has('announcements') || has('config');
    const previous = await db.prepare(`
      SELECT stored_name, album_id IS NULL AS content_image FROM photos WHERE CASE WHEN album_id IS NULL THEN $3::boolean ELSE $1::boolean END
      UNION ALL SELECT stored_name, false FROM documents WHERE $2::boolean
    `).all(has('albums'), has('documents'), checkImages);
    await db.prepare('SELECT import_site($1::jsonb)').run(JSON.stringify(tables));
    await storage.removeFiles(previous.filter((row) => !row.contentImage).map((row) => row.storedName));
    if (checkImages) {
      await storage.removeUnusedImages(previous.filter((row) => row.contentImage).map((row) => row.storedName))
        .catch((error) => console.error(error));
    }

    // 匯入的數量，只列出有包含的項目
    return Object.fromEntries([
      ...['pages', 'announcements', 'albums', 'documents', 'users'].filter((key) => tables[key]).map((key) => [key, tables[key].length]),
      ...(has('albums') ? [['photos', photos.filter((photo) => photo.album_id !== null).length]] : []),
    ]);
  } catch (error) {
    await storage.removeFiles(written);
    throw error;
  }
}
