import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { pipeline, Readable } from 'node:stream';
import { pipeline as pipelineAsync } from 'node:stream/promises';
import { GraphQLError } from 'graphql';
import { DEFAULT_PARTS, orderParts, SITE_DATA_PARTS } from '../../web/src/shared/siteDataParts.js';
import { hasPermission } from '../lib/guards.js';
import { SITE_DATA_PERMISSIONS } from '../lib/permissions.js';
import { createZip } from '../lib/zip.js';
import { exportSiteFiles } from '../site-files/export.js';
import { importSite } from '../site-files/import.js';
import { zipSource } from '../site-files/sources.js';
import { authorize } from './authorize.js';
import { isAllowedOrigin } from './request-guard.js';

/**
 * GET 下載網站資料（ZIP，資料夾結構和 seed/ 一樣），POST 上傳同樣格式的 ZIP，取代資料裡有的項目。
 * 下載時用 ?parts=pages,announcements 選擇項目（web/src/shared/siteDataParts.js），沒寫時是 DEFAULT_PARTS；帳號（users）要有帳號管理權限
 */
export const SITE_DATA_PATH = '/site-data';

/** 網址選擇的項目，依 SITE_DATA_PARTS 的順序；有不認得的項目時回傳 null */
function exportParts(url) {
  const value = new URL(url, 'http://localhost').searchParams.get('parts');
  if (value === null) return DEFAULT_PARTS;
  const names = value.split(',').filter(Boolean);
  if (!names.length || names.some((name) => !(name in SITE_DATA_PARTS))) return null;
  return orderParts(names);
}

export function reply(res, status, body, headers = {}) {
  const json = typeof body !== 'string';
  res.writeHead(status, {
    'Content-Type': json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(json ? JSON.stringify(body) : body);
}

/** 台灣時區的日期，例如 2026-11-11 */
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date());

/** 資料庫拒絕的值：已有中文說明的直接使用，其他的附上原文 */
function importErrorMessage(error) {
  if (error instanceof GraphQLError) return [400, error.message];
  if (/^2[23]/.test(error.code ?? '')) return [400, `網站資料的內容不正確：${error.message}`];
  console.error(error);
  return [500, '匯入時發生錯誤，網站資料沒有改變'];
}

export function createSiteDataHandler({ db, storage, sessions, allowedOrigins, onContentChange = () => {} }) {
  let importing = false;

  async function exportSite(res, parts) {
    const zip = await createZip(await exportSiteFiles({ db, storage, parts }));
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': zip.length,
      'Content-Disposition': `attachment; filename="site-data-${today()}.zip"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    // 用 pipeline 才會在下載中斷時關閉檔案
    pipeline(Readable.from(zip.stream()), res, (error) => {
      if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error);
    });
  }

  /** 上傳的 ZIP 先存成暫存檔：ZIP 的目錄在檔案結尾，要整個收到才能讀 */
  async function importUpload(req, canManageUsers) {
    const temp = storage.pathOf(`.import-${randomUUID()}.zip`);
    try {
      await pipelineAsync(req, createWriteStream(temp));
      const source = await zipSource(temp);
      try {
        return await importSite({ db, storage, source, canManageUsers });
      } finally {
        await source.close();
      }
    } finally {
      await rm(temp, { force: true });
    }
  }

  return async function handleSiteData(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') return reply(res, 405, 'Method not allowed', { Allow: 'GET, POST' });
    // 匯入會取代所有內容，和 GraphQL 一樣檢查來源
    if (req.method === 'POST' && !isAllowedOrigin(req.headers.origin, req.headers.host, allowedOrigins)) {
      return reply(res, 403, 'Forbidden origin');
    }
    const context = await authorize({
      sessions, req, res, reply, permissions: SITE_DATA_PERMISSIONS, message: '輸出與匯入網站資料需要所有內容的管理權限（帳號管理除外）',
    });
    if (!context) return undefined;
    const canManageUsers = hasPermission(context, 'MANAGE_USERS');
    if (req.method === 'GET') {
      const parts = exportParts(req.url);
      if (!parts) return reply(res, 400, `parts 要寫要輸出的項目，以逗號分隔：${Object.keys(SITE_DATA_PARTS).join(', ')}`);
      if (parts.includes('users') && !canManageUsers) return reply(res, 403, '輸出帳號與密碼需要帳號管理的權限');
      return exportSite(res, parts);
    }

    if (importing) return reply(res, 409, '已經有人正在匯入網站資料，請稍後再試', { Connection: 'close' });
    importing = true;
    try {
      reply(res, 200, await importUpload(req, canManageUsers));
      onContentChange();
    } catch (error) {
      reply(res, ...importErrorMessage(error), { Connection: 'close' });
    } finally {
      importing = false;
    }
    return undefined;
  };
}
