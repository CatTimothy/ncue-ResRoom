// 上傳時去除照片的 EXIF 等中繼資料（拍攝地點、裝置序號…），由網站設定的 stripExif 決定。
// JPEG、PNG、WebP 直接移除資料區段，影像不重新壓縮；TIFF、AVIF 用 sharp 重新輸出；GIF 本來就沒有 EXIF
import sharp from 'sharp';
import { scrubDng } from './dng.js';

/** 只有方向一個欄位的 EXIF（APP1），JPEG 去除 EXIF 後保留方向，照片才不會轉向 */
function orientationApp1(orientation) {
  const exif = Buffer.alloc(32);
  exif.write('Exif\0\0MM\0*', 0, 'latin1');
  exif.writeUInt32BE(8, 10); // IFD0 的位置（從 MM 起算）
  exif.writeUInt16BE(1, 14); // 一個項目
  exif.writeUInt16BE(0x0112, 16); // Orientation
  exif.writeUInt16BE(3, 18); // SHORT
  exif.writeUInt32BE(1, 20);
  exif.writeUInt16BE(orientation, 24);
  // 後面 4 位元組是下一個 IFD 的位置 0
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(exif.length + 2, 2);
  return Buffer.concat([header, exif]);
}

/**
 * JPEG：保留 JFIF（APP0）、ICC 色彩描述檔（APP2）與 Adobe（APP14，影響顏色解讀），其餘 APPn 與註解都移除。
 * 主影像之後附加的影像（多圖格式的深度圖、增益圖）可能也帶有中繼資料，一併移除
 */
function stripJpeg(bytes, orientation) {
  const parts = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; } // 填充位元組
    if (marker === 0xda) break; // 影像資料開始
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end > bytes.length) return null;
    const segment = bytes.subarray(at, end);
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !isApp && marker !== 0xfe
      || marker === 0xe0
      || marker === 0xee
      || marker === 0xe2 && segment.toString('latin1', 4, 16) === 'ICC_PROFILE\0';
    if (keep) parts.push(segment);
    at = end;
  }
  if (at + 4 > bytes.length) return null;
  // 影像資料裡的 0xFF 會跳脫成 FF00 或是 RST（FFD0–FFD7），所以第一個 FFD9 就是主影像的結尾
  const eoi = bytes.indexOf(Buffer.from([0xff, 0xd9]), at);
  parts.push(bytes.subarray(at, eoi < 0 ? bytes.length : eoi + 2));
  if (orientation > 1) parts.splice(1, 0, orientationApp1(orientation));
  return Buffer.concat(parts);
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

/** PNG：移除 EXIF 與文字區塊 */
function stripPng(bytes) {
  const parts = [bytes.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const end = at + 12 + bytes.readUInt32BE(at);
    if (end > bytes.length) return null;
    if (!PNG_DROP.has(bytes.toString('latin1', at + 4, at + 8))) parts.push(bytes.subarray(at, end));
    at = end;
  }
  return Buffer.concat(parts);
}

/** WebP：移除 EXIF 與 XMP 區塊，並更新 VP8X 標頭的旗標與檔案大小 */
function stripWebp(bytes) {
  const parts = [];
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(at + 4);
    const end = at + 8 + size + (size % 2);
    if (end > bytes.length) return null;
    const type = bytes.toString('latin1', at, at + 4);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = Buffer.from(bytes.subarray(at, end));
      if (type === 'VP8X') chunk[8] &= ~0x0c; // EXIF（0x08）與 XMP（0x04）旗標
      parts.push(chunk);
    }
    at = end;
  }
  const body = Buffer.concat(parts);
  const header = Buffer.from(bytes.subarray(0, 12));
  header.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([header, body]);
}

/** 用 sharp 重新輸出，方向直接轉正；sharp 預設不寫入中繼資料 */
function reencode(bytes, ext) {
  const image = sharp(bytes, { animated: true, limitInputPixels: false }).rotate().keepIccProfile();
  const encode = {
    '.jpg': () => image.jpeg({ quality: 92, mozjpeg: true }),
    '.png': () => image.png(),
    '.webp': () => image.webp({ quality: 90 }),
    '.avif': () => image.avif({ quality: 80 }),
  }[ext] ?? (() => image.tiff({ compression: 'lzw' }));
  return encode().toBuffer();
}

/** 去除中繼資料，回傳新的位元組。ext 是 storage.js 依內容判斷的副檔名；無法直接移除時改為重新輸出，不會留下原本的資料 */
export async function stripMetadata(bytes, ext) {
  if (ext === '.gif') return bytes;
  if (ext === '.dng') return scrubDng(bytes);
  let stripped = null;
  if (ext === '.jpg') {
    const { orientation = 1 } = await sharp(bytes).metadata();
    stripped = stripJpeg(bytes, orientation);
  }
  if (ext === '.png') stripped = stripPng(bytes);
  if (ext === '.webp') stripped = stripWebp(bytes);
  return stripped ?? reencode(bytes, ext);
}
