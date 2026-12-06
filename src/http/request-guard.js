import { hasPermission } from '../lib/guards.js';
import { getLimits } from '../lib/limits.js';
import { maxLinkUploadBytes, uploadTokenAllows } from '../extensions/photos/upload-links.js';
import { UPLOAD_PERMISSIONS } from '../lib/permissions.js';
import { respond } from './respond.js';

// 欄位值的限制在 src/db/schema.sql；這裡是解析請求前就要擋下的上限。
// 一般請求 4 MB；登入後上傳依網站限制的 uploadMaxMb；用分享上傳連結（X-Upload-Token）上傳時依相簿擴充功能的設定
const UPLOAD_OVERHEAD = 1024 * 1024; // multipart 的欄位與邊界
const MAX_JSON_BODY = 4 * 1024 * 1024;

/** 沒有 Origin（非瀏覽器）、在 CORS_ORIGINS 裡，或和網站同一個 host */
export function isAllowedOrigin(origin, host, allowedOrigins) {
  if (!origin || allowedOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** 回傳拒絕原因 [狀態碼, 訊息]；可放行時回傳 null */
async function rejection(req, { db, sessions, allowedOrigins }) {
  // SameSite 擋不住同網域下其他子網域的請求，所以另外檢查來源
  if (!isAllowedOrigin(req.headers.origin, req.headers.host, allowedOrigins)) return [403, 'Forbidden origin'];

  // 先檢查大小與權限，避免不能上傳的請求佔用記憶體
  const isUpload = (req.headers['content-type'] ?? '').startsWith('multipart/');
  const length = Number(req.headers['content-length']);
  if (!Number.isFinite(length)) return [411, 'Length required'];
  if (isUpload) {
    const token = req.headers['x-upload-token'];
    if (token !== undefined) {
      if (length > await maxLinkUploadBytes(db) + UPLOAD_OVERHEAD) return [413, 'Payload too large'];
      return (await uploadTokenAllows(db, token)) ? null : [403, 'Forbidden'];
    }
    const context = await sessions.current(req.headers.cookie);
    if (!context.user) return [401, 'Unauthorized'];
    if (!UPLOAD_PERMISSIONS.some((permission) => hasPermission(context, permission))) return [403, 'Forbidden'];
    const { uploadMaxMb } = await getLimits(db); // 0 表示不限
    return uploadMaxMb && length > uploadMaxMb * 1024 * 1024 + UPLOAD_OVERHEAD ? [413, 'Payload too large'] : null;
  }
  if (length > MAX_JSON_BODY) return [413, 'Payload too large'];
  return null;
}

/** 檢查 POST；不通過時直接回應並回傳 false */
export function createRequestGuard({ db, sessions, allowedOrigins }) {
  return async function checkRequest(req, res) {
    // OPTIONS 是 CORS 的預檢請求
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    // GraphQL 只用 GET 與 POST；PUT、PATCH 等可能帶有內容，直接拒絕，不交給 yoga
    const rejected = req.method === 'POST' ? await rejection(req, { db, sessions, allowedOrigins }) : [405, 'Method not allowed'];
    if (rejected) respond(res, ...rejected);
    return !rejected;
  };
}
