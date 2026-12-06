import { extname } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { MAX_BATCH } from '../extensions/photos/photos.js';
import { isExtensionEnabled } from '../extensions/state.js';
import { hasPermission } from '../lib/guards.js';
import { createZip } from '../lib/zip.js';
import { respond } from './respond.js';
import { today } from './site-data.js';

/**
 * GET /files/photos.zip?ids=1,2,3：把選取的相簿照片的原始檔打包下載（相簿的批次處理）。
 * 檔案直接從磁碟串流，不會整個讀進記憶體。隱藏相簿的照片只有管理相簿的人拿得到
 */
export const PHOTO_ZIP_PATH = '/files/photos.zip';

/** 同名的檔案加上 (2)、(3)… */
function uniqueNames() {
  const used = new Set();
  return (name) => {
    const ext = extname(name);
    const base = name.slice(0, name.length - ext.length);
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
}

export function createPhotoZipHandler({ db, storage, sessions }) {
  return async function servePhotoZip(req, res, searchParams) {
    const ids = (searchParams.get('ids') ?? '').split(',').filter(Boolean);
    if (!ids.length || ids.length > MAX_BATCH || !ids.every((id) => /^\d{1,18}$/.test(id))) {
      return respond(res, 400, `請選擇 1 到 ${MAX_BATCH} 張照片`);
    }
    if (!(await isExtensionEnabled(db, 'PHOTOS'))) return respond(res, 404, 'Not found');
    const manager = hasPermission(await sessions.current(req.headers.cookie), 'MANAGE_ALBUMS');
    const rows = await db.prepare(`
      SELECT p.stored_name, COALESCE(p.filename, p.stored_name) AS filename FROM photos p JOIN albums a ON a.id = p.album_id
      WHERE p.id = ANY($1::bigint[]) AND ($2::boolean OR NOT a.hidden)
      ORDER BY p.position DESC, p.id DESC
    `).all(ids, manager);
    if (!rows.length) return respond(res, 404, '找不到這些照片');

    const name = uniqueNames();
    const zip = await createZip(rows.map((row) => ({ name: name(row.filename), path: storage.pathOf(row.storedName) })));
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': zip.length,
      'Content-Disposition': `attachment; filename="photos-${today()}.zip"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    // 用 pipeline 才會在下載中斷時關閉檔案
    pipeline(Readable.from(zip.stream()), res, (error) => {
      if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error);
    });
    return undefined;
  };
}
