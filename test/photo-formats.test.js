import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { dngPreview, isDng, scrubDng } from '../src/lib/dng.js';
import { stripMetadata } from '../src/lib/metadata.js';
import { app, gql, newAlbum, uploadJson, UPLOAD_PHOTO } from './helpers.js';

const GPS_MARK = Buffer.from('GPS-SECRET-1234');
const XMP_MARK = Buffer.from('<x:xmpmeta>xmp-secret</x:xmpmeta>');

/**
 * 最小的 DNG（little-endian TIFF）：IFD0 有 DNGVersion、方向、XMP、GPS 與一個 SubIFD；
 * SubIFD 是 JPEG 預覽。GPS 的值與 XMP 帶有容易搜尋的標記，用來確認有沒有清掉
 */
function buildDng(jpeg, { width, height, orientation = 1 }) {
  const ifd0At = 8;
  const ifd0Count = 5;
  const subAt = ifd0At + 2 + ifd0Count * 12 + 4;
  const subCount = 7;
  const gpsAt = subAt + 2 + subCount * 12 + 4;
  const gpsCount = 1;
  const gpsDataAt = gpsAt + 2 + gpsCount * 12 + 4;
  const xmpAt = gpsDataAt + GPS_MARK.length;
  const jpegAt = xmpAt + XMP_MARK.length;
  const out = Buffer.alloc(jpegAt + jpeg.length);
  out.write('II', 0, 'latin1');
  out.writeUInt16LE(42, 2);
  out.writeUInt32LE(ifd0At, 4);
  const writeIfd = (at, entries) => {
    out.writeUInt16LE(entries.length, at);
    entries.forEach(([tag, type, count, value], i) => {
      const e = at + 2 + i * 12;
      out.writeUInt16LE(tag, e);
      out.writeUInt16LE(type, e + 2);
      out.writeUInt32LE(count, e + 4);
      if (type === 3 && count === 1) out.writeUInt16LE(value, e + 8);
      else if (type === 1 && count <= 4) Buffer.from(value).copy(out, e + 8);
      else out.writeUInt32LE(value, e + 8);
    });
    out.writeUInt32LE(0, at + 2 + entries.length * 12);
  };
  writeIfd(ifd0At, [
    [0x0112, 3, 1, orientation],
    [0x014a, 4, 1, subAt],
    [0x02bc, 1, XMP_MARK.length, xmpAt],
    [0x8825, 4, 1, gpsAt],
    [0xc612, 1, 4, [1, 4, 0, 0]],
  ]);
  writeIfd(subAt, [
    [0x0100, 4, 1, width],
    [0x0101, 4, 1, height],
    [0x0102, 3, 1, 8],
    [0x0103, 3, 1, 7],
    [0x0106, 3, 1, 6],
    [0x0111, 4, 1, jpegAt],
    [0x0117, 4, 1, jpeg.length],
  ]);
  writeIfd(gpsAt, [[0x0002, 1, GPS_MARK.length, gpsDataAt]]);
  GPS_MARK.copy(out, gpsDataAt);
  XMP_MARK.copy(out, xmpAt);
  jpeg.copy(out, jpegAt);
  return out;
}

const base = sharp({ create: { width: 40, height: 20, channels: 3, background: '#3366cc' } });
const previewJpeg = await base.clone().jpeg().toBuffer();
const DNG = buildDng(previewJpeg, { width: 40, height: 20, orientation: 6 });

const setStripExif = (stripExif) => app.db.prepare('UPDATE site_config SET strip_exif = $1').run(stripExif);
const download = async (url) => {
  const res = await fetch(app.base + url);
  return { res, bytes: Buffer.from(await res.arrayBuffer()) };
};
const storedFile = (url) => readFileSync(join(app.dataDir, 'uploads', url.split('/').pop()));
const deletePhoto = (id) => gql('mutation ($id: ID!) { deletePhoto(id: $id) }', { id });

test('DNG files are recognised and their embedded JPEG preview is used', () => {
  assert.equal(isDng(DNG), true);
  assert.equal(isDng(previewJpeg), false);
  const preview = dngPreview(DNG);
  assert.equal(preview.orientation, 6);
  assert.deepEqual(preview.jpeg, previewJpeg);

  const scrubbed = scrubDng(DNG);
  assert.equal(scrubbed.length, DNG.length);
  assert.equal(scrubbed.indexOf(GPS_MARK), -1);
  assert.equal(scrubbed.indexOf(XMP_MARK), -1);
  assert.deepEqual(dngPreview(scrubbed).jpeg, previewJpeg, 'the image data is untouched');
});

test('DNG uploads keep the original and show the preview turned upright', async () => {
  const album = await newAlbum('RAW');
  const { data, errors } = await uploadJson(UPLOAD_PHOTO, { alt: 'raw', albumId: album.id }, DNG, 'IMG_0001.DNG');
  assert.equal(errors, undefined);
  const photo = data.uploadPhoto;
  assert.match(photo.originalUrl, /\.dng$/);

  const display = await sharp((await download(photo.url)).bytes).metadata();
  assert.deepEqual([display.format, display.width, display.height], ['webp', 20, 40]);

  const original = await download(photo.originalUrl);
  assert.deepEqual(original.bytes, DNG);
  assert.match(original.res.headers.get('content-disposition'), /IMG_0001\.dng/);

  for (const [as, format] of [['jpg', 'jpeg'], ['png', 'png']]) {
    const { res, bytes } = await download(`${photo.originalUrl}?as=${as}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), new RegExp(`IMG_0001\\.${as}$`));
    const meta = await sharp(bytes).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], [format, 20, 40]);
  }
  await deletePhoto(photo.id);

  // 沒有 JPEG 預覽的 DNG 無法處理
  const noPreview = buildDng(Buffer.from('not a jpeg'), { width: 40, height: 20 });
  const rejected = await uploadJson(UPLOAD_PHOTO, { alt: 'raw', albumId: album.id }, noPreview, 'b.dng');
  assert.match(rejected.errors[0].message, /預覽/);
});

test('photos can be downloaded converted to another format, and unknown formats fall back to the original', async () => {
  const album = await newAlbum('轉檔');
  const png = await base.clone().png().toBuffer();
  const photo = (await uploadJson(UPLOAD_PHOTO, { alt: '轉檔', albumId: album.id }, png, '照片.png')).data.uploadPhoto;

  const jpg = await download(`${photo.originalUrl}?as=jpg`);
  assert.equal((await sharp(jpg.bytes).metadata()).format, 'jpeg');
  assert.match(jpg.res.headers.get('content-disposition'), new RegExp(encodeURIComponent('照片.jpg')));
  assert.equal(jpg.res.headers.get('content-type'), 'application/octet-stream');

  assert.deepEqual((await download(`${photo.originalUrl}?as=exe`)).bytes, png);
  await deletePhoto(photo.id);
});

test('the strip EXIF setting removes metadata on upload without re-encoding', async () => {
  const album = await newAlbum('EXIF');
  const exif = { IFD0: { Copyright: 'exif-secret', Make: 'Camera' }, IFD3: { GPSLatitudeRef: 'N' } };
  const jpeg = await base.clone().jpeg().withMetadata({ orientation: 6, exif }).toBuffer();
  const png = await base.clone().png().withMetadata({ exif }).toBuffer();
  const webp = await base.clone().webp().withMetadata({ exif }).toBuffer();
  const has = (bytes) => bytes.includes('exif-secret');
  assert.ok([jpeg, png, webp].every(has));

  try {
    // 關閉時原始檔不變，轉檔下載保留 EXIF
    const kept = (await uploadJson(UPLOAD_PHOTO, { alt: 'kept', albumId: album.id }, jpeg, 'a.jpg')).data.uploadPhoto;
    assert.deepEqual(storedFile(kept.originalUrl), jpeg);
    assert.ok(has((await download(`${kept.originalUrl}?as=png`)).bytes));

    await setStripExif(true);
    const uploads = {};
    for (const [name, bytes] of [['a.jpg', jpeg], ['a.png', png], ['a.webp', webp], ['a.dng', DNG]]) {
      const { data, errors } = await uploadJson(UPLOAD_PHOTO, { alt: name, albumId: album.id }, bytes, name);
      assert.equal(errors, undefined, name);
      uploads[name] = data.uploadPhoto;
      const stored = storedFile(data.uploadPhoto.originalUrl);
      assert.ok(!has(stored), name);
      assert.ok(!stored.includes(GPS_MARK) && !stored.includes(XMP_MARK), name);
    }

    // JPEG 只移除資料區段：影像資料相同，方向保留
    const stripped = storedFile(uploads['a.jpg'].originalUrl);
    assert.ok(stripped.length < jpeg.length);
    assert.equal((await sharp(stripped).metadata()).orientation, 6);
    const pixels = async (bytes) => sharp(bytes).raw().toBuffer();
    assert.deepEqual(await pixels(stripped), await pixels(jpeg));
    assert.equal((await sharp(storedFile(uploads['a.webp'].originalUrl)).metadata()).format, 'webp');

    // 開啟時轉檔下載也不保留 EXIF，即使原始檔是開啟之前上傳的
    assert.ok(!has((await download(`${kept.originalUrl}?as=png`)).bytes));
    for (const photo of [kept, ...Object.values(uploads)]) await deletePhoto(photo.id);
  } finally {
    await setStripExif(false);
  }
});

test('stripping metadata keeps every supported format readable', async () => {
  for (const [format, ext] of [['jpeg', '.jpg'], ['png', '.png'], ['webp', '.webp'], ['gif', '.gif'], ['tiff', '.tiff'], ['avif', '.avif']]) {
    const bytes = await base.clone().toFormat(format).withMetadata({ exif: { IFD0: { Copyright: 'exif-secret' } } }).toBuffer();
    const stripped = await stripMetadata(bytes, ext);
    const meta = await sharp(stripped).metadata();
    assert.deepEqual([meta.width, meta.height], [40, 20], format);
    if (format !== 'gif') assert.ok(!stripped.includes('exif-secret'), format);
  }
});
