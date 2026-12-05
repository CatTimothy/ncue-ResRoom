// DNG（Adobe 的 RAW 格式，以 TIFF 為基礎）。RAW 資料常用 JPEG XL 等壓縮，sharp 與 dcraw 都無法解碼，
// 所以改用相機寫在檔案裡的 JPEG 預覽（多數相機與手機都是全解析度）來顯示與轉檔，不需要另外安裝軟體

const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const MAX_IFDS = 64;

const TAG = {
  width: 0x0100,
  height: 0x0101,
  bits: 0x0102,
  compression: 0x0103,
  photometric: 0x0106,
  stripOffsets: 0x0111,
  orientation: 0x0112,
  stripByteCounts: 0x0117,
  subIfds: 0x014a,
  jpegOffset: 0x0201,
  jpegLength: 0x0202,
  xmp: 0x02bc,
  iptc: 0x83bb,
  gps: 0x8825,
  dngVersion: 0xc612,
};

/** 讀取 TIFF 結構；不是 TIFF 時回傳 null。只讀不寫，損毀的位移一律略過 */
function openTiff(bytes) {
  if (bytes.length < 8) return null;
  const order = bytes.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const le = order === 'II';
  const u16 = (at) => (le ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
  const u32 = (at) => (le ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
  if (u16(2) !== 42) return null;
  const inside = (at, length) => Number.isInteger(at) && at >= 0 && at + length <= bytes.length;

  /** 一個 IFD 的項目：{ tag, type, count, at（項目位置）, dataAt（值的位置）, size } */
  function entries(offset) {
    if (!inside(offset, 2)) return null;
    const count = u16(offset);
    if (!inside(offset + 2, count * 12 + 4)) return null;
    const list = [];
    for (let i = 0; i < count; i += 1) {
      const at = offset + 2 + i * 12;
      const type = u16(at + 2);
      const n = u32(at + 4);
      const size = (TYPE_SIZES[type] ?? 0) * n;
      const dataAt = size <= 4 ? at + 8 : u32(at + 8);
      list.push({ tag: u16(at), type, count: n, at, dataAt, size });
    }
    return { offset, list, next: u32(offset + 2 + count * 12) };
  }

  function values(entry) {
    if (!entry || !inside(entry.dataAt, entry.size)) return [];
    const read = { 1: (at) => bytes[at], 3: u16, 4: u32, 13: u32 }[entry.type];
    if (!read) return [];
    const step = TYPE_SIZES[entry.type];
    return Array.from({ length: entry.count }, (_, i) => read(entry.dataAt + i * step));
  }

  /** IFD0 與後面串接的 IFD，以及各自的 SubIFD */
  function allIfds() {
    const found = [];
    const seen = new Set();
    const visit = (offset) => {
      while (offset && !seen.has(offset) && found.length < MAX_IFDS) {
        seen.add(offset);
        const ifd = entries(offset);
        if (!ifd) return;
        found.push(ifd);
        for (const sub of values(ifd.list.find((e) => e.tag === TAG.subIfds))) visit(sub);
        offset = ifd.next;
      }
    };
    visit(u32(4));
    return found;
  }

  return { le, u32, entries, values, allIfds, ifd0: () => entries(u32(4)), inside };
}

const find = (ifd, tag) => ifd?.list.find((entry) => entry.tag === tag);

/** 是不是 DNG：TIFF 而且 IFD0 有 DNGVersion */
export function isDng(bytes) {
  const tiff = openTiff(bytes);
  return Boolean(tiff && find(tiff.ifd0(), TAG.dngVersion));
}

/**
 * DNG 裡最大的 JPEG 預覽，以及照片的方向（EXIF Orientation，1 到 8）。
 * 預覽通常不帶方向資訊，方向要依 IFD0 另外套用（見 storage.js 的 orient）。沒有可用的預覽時回傳 null
 */
export function dngPreview(bytes) {
  const tiff = openTiff(bytes);
  if (!tiff) return null;
  const first = (ifd, tag) => tiff.values(find(ifd, tag))[0];
  let best = null;
  for (const ifd of tiff.allIfds()) {
    const compression = first(ifd, TAG.compression);
    const photometric = first(ifd, TAG.photometric);
    // 6、7 是 JPEG；YCbCr（6）或 RGB（2）才是一般的 8 位元影像，RAW 資料是 CFA 或 Linear Raw
    if (![6, 7].includes(compression) || ![2, 6].includes(photometric)) continue;
    if (tiff.values(find(ifd, TAG.bits)).some((bits) => bits !== 8)) continue;
    let [start] = tiff.values(find(ifd, TAG.jpegOffset));
    let [length] = tiff.values(find(ifd, TAG.jpegLength));
    if (start === undefined) {
      const offsets = tiff.values(find(ifd, TAG.stripOffsets));
      const counts = tiff.values(find(ifd, TAG.stripByteCounts));
      if (offsets.length !== 1 || counts.length !== 1) continue;
      [start, length] = [offsets[0], counts[0]];
    }
    if (!length || !tiff.inside(start, length) || bytes[start] !== 0xff || bytes[start + 1] !== 0xd8) continue;
    const area = (first(ifd, TAG.width) ?? 0) * (first(ifd, TAG.height) ?? 0) || length;
    if (!best || area > best.area) best = { area, start, length };
  }
  if (!best) return null;
  const orientation = first(tiff.ifd0(), TAG.orientation);
  return {
    jpeg: bytes.subarray(best.start, best.start + best.length),
    orientation: orientation >= 1 && orientation <= 8 ? orientation : 1,
  };
}

/**
 * 去除 DNG 的位置等個人資訊，直接改寫原本的位元組，不影響 RAW 資料：
 * 清空 GPS 資訊，XMP 與 IPTC 的內容換成空白。相機型號、曝光等拍攝參數是處理 RAW 需要的，保留
 */
export function scrubDng(bytes) {
  const tiff = openTiff(bytes);
  if (!tiff) return bytes;
  const out = Buffer.from(bytes);
  const writeU16 = (at, value) => (tiff.le ? out.writeUInt16LE(value, at) : out.writeUInt16BE(value, at));
  const blank = (entry, fill) => {
    if (entry && entry.size > 4 && tiff.inside(entry.dataAt, entry.size)) out.fill(fill, entry.dataAt, entry.dataAt + entry.size);
  };
  for (const ifd of tiff.allIfds()) {
    for (const entry of ifd.list) {
      if (entry.tag === TAG.xmp || entry.tag === TAG.iptc) blank(entry, 0x20);
      if (entry.tag !== TAG.gps) continue;
      const gps = tiff.entries(tiff.values(entry)[0]);
      if (!gps) continue;
      for (const item of gps.list) blank(item, 0);
      // 項目全部清成 0，項目數改成 0：GPS IFD 變成空的
      out.fill(0, gps.offset + 2, gps.offset + 2 + gps.list.length * 12);
      writeU16(gps.offset, 0);
    }
  }
  return out;
}
