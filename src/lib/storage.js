import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, parse, resolve, win32 } from 'node:path';
import sharp from 'sharp';
import { dngPreview, isDng } from './dng.js';
import { fail } from './errors.js';
import { getLimits } from './limits.js';
import { stripMetadata } from './metadata.js';
import { convertToPdf } from './office.js';

// 網頁顯示用的壓縮版：長邊與畫質由網站設定決定（limits.displayMaxSide、displayQuality）；同時去除 EXIF，避免拍攝地點等資訊外流

// sharp 的快取會讓檔案保持開啟，在 Windows 上會無法刪除照片
sharp.cache(false);

const IMAGE_EXTENSIONS = { jpeg: '.jpg', png: '.png', gif: '.gif', webp: '.webp', tiff: '.tiff' };
const UNSUPPORTED_IMAGE = '照片僅接受 JPEG、PNG、GIF、WebP、AVIF、TIFF 或 DNG';

/** 依檔案內容判斷格式，不信任副檔名；不支援時丟出說明實際格式的錯誤 */
async function imageExtension(bytes, name) {
  const brand = bytes.subarray(4, 12).toString('latin1');
  if (/^ftyp(heic|heix|hevc|hevx|mif1|msf1)/.test(brand)) {
    fail(`「${name}」實際上是 HEIC 格式（iPhone 常見），請先轉成 JPEG 再上傳`);
  }
  if (isDng(bytes)) {
    if (!dngPreview(bytes)) fail(`「${name}」這個 DNG 檔沒有內嵌的預覽影像，無法處理，請先轉成 JPEG 再上傳`);
    return '.dng';
  }
  const { format, compression } = await sharp(bytes, { limitInputPixels: false }).metadata().catch(() => ({}));
  const ext = format === 'heif' && compression === 'av1' ? '.avif' : IMAGE_EXTENSIONS[format];
  return ext ?? fail(format && format !== 'svg' ? `「${name}」實際上是 ${format.toUpperCase()} 格式。${UNSUPPORTED_IMAGE}` : UNSUPPORTED_IMAGE);
}

/** 依 EXIF 方向（1 到 8）轉正；DNG 的預覽不帶方向，要另外套用 */
function orient(image, orientation) {
  const turn = { 3: 180, 4: 180, 5: 90, 6: 90, 7: 270, 8: 270 }[orientation];
  if (turn) image.rotate(turn);
  if ([2, 4, 5, 7].includes(orientation)) image.flop();
  return image;
}

/** 下載時可以轉換成的格式；limits 是網站設定的數值 */
export const CONVERSIONS = {
  jpg: (image, limits) => image.jpeg({ quality: limits.convertJpegQuality, mozjpeg: true }),
  png: (image) => image.png(),
};

/** 位元組換成 MB，顯示在錯誤訊息裡；小數一位，不會因為四捨五入看起來剛好等於上限 */
export const megabytes = (bytes) => (Math.ceil(bytes / 1024 / 1024 * 10) / 10).toFixed(1);

/** 下載時的檔名：保留原名，但副檔名以實際格式為準 */
function downloadName(name, ext) {
  const base = win32.basename(name, extname(name)).replace(/[\p{Cc}]/gu, '').trim().slice(0, 200);
  return `${base || 'image'}${ext}`;
}

/** 啟動時確認資料夾可以建立、寫入與刪除檔案，不要等到第一次上傳才失敗 */
function ensureWritableDir(dir) {
  const probe = join(dir, `.write-test-${randomUUID()}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(probe, '');
    rmSync(probe);
  } catch (error) {
    throw new Error(`無法寫入上傳資料夾 ${resolve(dir)}（${error.code ?? error.message}），請檢查 DATA_DIR 的路徑與執行帳號的權限`, { cause: error });
  }
}

export function createStorage({ db, dataDir }) {
  const uploadsDir = join(dataDir, 'uploads');
  const displayDir = join(dataDir, 'display'); // 可由原始檔重新產生，不需要備份
  const previewDir = join(dataDir, 'previews'); // Word 文件轉成的 PDF，同樣可以重新產生
  ensureWritableDir(uploadsDir);
  ensureWritableDir(displayDir);
  ensureWritableDir(previewDir);

  const pathOf = (storedName) => join(uploadsDir, storedName);
  const displayIdOf = (storedName) => parse(storedName).name;
  const displayPath = (id) => join(displayDir, `${id}.webp`);
  const displayPathOf = (storedName) => displayPath(displayIdOf(storedName));
  const previewPathOf = (storedName) => join(previewDir, `${displayIdOf(storedName)}.pdf`);

  const remove = (storedName) => Promise.all([
    rm(pathOf(storedName), { force: true }),
    rm(displayPathOf(storedName), { force: true }),
    rm(previewPathOf(storedName), { force: true }),
  ]);

  /** 轉換中的文件；同一份同時有多個人要看時只轉一次 */
  const convertingPreviews = new Map();

  /** Word 文件預覽用的 PDF：第一次看時轉換，之後沿用 */
  async function previewOf(storedName) {
    const target = previewPathOf(storedName);
    if (await stat(target).catch(() => null)) return target;
    if (!convertingPreviews.has(storedName)) {
      convertingPreviews.set(storedName, convertToPdf(pathOf(storedName), target).finally(() => convertingPreviews.delete(storedName)));
    }
    await convertingPreviews.get(storedName);
    return target;
  }

  /** 讀取圖片並轉正方向；DNG 改讀內嵌的 JPEG 預覽 */
  async function openImage(storedName, { animated = false } = {}) {
    if (!storedName.endsWith('.dng')) return sharp(pathOf(storedName), { animated, limitInputPixels: false }).rotate();
    const preview = dngPreview(await readFile(pathOf(storedName)));
    if (!preview) throw new Error(`${storedName} 沒有內嵌的預覽影像`);
    return orient(sharp(preview.jpeg, { limitInputPixels: false }), preview.orientation);
  }

  // 轉換格式很耗資源，一次只轉一張
  let converting = Promise.resolve();

  /** 下載用：原始圖片轉成 CONVERSIONS 的格式；keepMetadata 時保留 EXIF 與色彩描述檔 */
  function convertImage(storedName, format, { keepMetadata }) {
    const task = converting.then(async () => {
      const image = await openImage(storedName);
      if (keepMetadata) image.keepExif().keepIccProfile();
      else image.keepIccProfile();
      return CONVERSIONS[format](image, await getLimits(db)).toBuffer();
    });
    converting = task.catch(() => {});
    return task;
  }

  async function createDisplay(storedName) {
    const target = displayPathOf(storedName);
    const temp = `${target}.${randomUUID()}.tmp`; // 同時有多個請求時，不會讀到寫到一半的檔案
    const { displayMaxSide, displayQuality } = await getLimits(db);
    try {
      await (await openImage(storedName, { animated: true }))
        .resize({ width: displayMaxSide, height: displayMaxSide, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: displayQuality })
        .toFile(temp);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return target;
  }

  /** 網站設定的壓縮版尺寸或畫質改變時呼叫：刪除所有壓縮版，之後被瀏覽時再依新的設定產生 */
  async function clearDisplays() {
    const names = await readdir(displayDir).catch(() => []);
    await Promise.all(names.map((name) => rm(join(displayDir, name), { force: true })));
  }

  const displayUrlOf = ({ storedName }) => `/files/display/${displayIdOf(storedName)}.webp`;
  const removeFiles = (storedNames) => Promise.all(storedNames.map(remove));

  /** 寫入檔案後呼叫 insert 建立資料列；資料庫拒絕時會移除檔案 */
  async function save(bytes, ext, insert) {
    const storedName = `${randomUUID()}${ext}`;
    await writeFile(pathOf(storedName), bytes);
    try {
      return await insert(storedName);
    } catch (error) {
      await remove(storedName);
      throw error;
    }
  }

  /** 網站設定要求去除 EXIF 嗎 */
  const stripsExif = async () => Boolean((await db.prepare('SELECT strip_exif FROM site_config').get())?.stripExif);

  /** 儲存上傳的圖片並產生壓縮版；insert 收到 (storedName, filename)。網站設定開啟時先去除 EXIF */
  async function saveImage(file, insert) {
    let bytes = Buffer.from(await file.arrayBuffer());
    const ext = await imageExtension(bytes, file.name);
    if (await stripsExif()) bytes = await stripMetadata(bytes, ext);
    return save(bytes, ext, async (storedName) => {
      await createDisplay(storedName).catch((error) => {
        console.error(error);
        fail('無法讀取這張照片，檔案可能已損毀');
      });
      return insert(storedName, downloadName(file.name, ext));
    });
  }

  /**
   * 清除沒有內容引用（見 schema.sql 的 image_references）的內文圖片。沒有指定 storedNames 時檢查所有超過 1 天的：
   * 留 1 天緩衝，避免刪到還在編輯中的內容所用的圖片；匯入網站資料後則指定匯入前的圖片，立刻刪除
   */
  async function removeUnusedImages(storedNames = null) {
    const rows = await db.prepare(`
      DELETE FROM photos p
      WHERE p.album_id IS NULL
        AND ($1::text[] IS NULL AND p.created_at < now() - interval '1 day' OR p.stored_name = ANY($1::text[]))
        AND NOT EXISTS (SELECT 1 FROM image_references r WHERE strpos(r.text, split_part(p.stored_name, '.', 1)) > 0)
      RETURNING p.stored_name
    `).all(storedNames);
    await removeFiles(rows.map((row) => row.storedName));
  }

  return {
    pathOf,
    displayPath,
    createDisplay,
    clearDisplays,
    convertImage,
    stripsExif,
    previewOf,
    displayUrlOf,
    save,
    saveImage,
    removeFiles,
    removeUnusedImages,

    /** 公告與頁面內文、網站設定用的圖片。順便清除不再使用的舊圖片，不必在每次儲存內容時都檢查 */
    async saveContentImage(file) {
      await removeUnusedImages().catch((error) => console.error(error));
      return saveImage(file, async (storedName, filename) => {
        const name = parse(filename).name;
        await db.prepare('INSERT INTO photos (stored_name, alt, filename) VALUES ($1, $2, $3)').run(storedName, name, filename);
        return { url: displayUrlOf({ storedName }), name };
      });
    },

    urlOf: ({ storedName }) => `/files/${storedName}`,

    /** 刪除資料列與對應檔案。table 只能傳入程式內的固定名稱 */
    async deleteRow(table, id) {
      const row = await db.prepare(`DELETE FROM ${table} WHERE id = $1 RETURNING stored_name`).get(id);
      if (!row) return false;
      await remove(row.storedName);
      return true;
    },
  };
}
