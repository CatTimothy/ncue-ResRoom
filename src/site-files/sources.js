// 網站資料的來源：資料夾（seed/）或上傳的 ZIP 檔。都提供 { paths, read(path) }，路徑以 / 分隔，相對於網站資料的最外層
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { readZipEntry, readZipIndex, siteFilePaths } from '../../web/src/shared/zipIndex.js';
import { fail } from '../lib/errors.js';

function checked(names) {
  try {
    return siteFilePaths(names);
  } catch (error) {
    return fail(error.message);
  }
}

export async function directorySource(dir) {
  const names = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
  const paths = checked(names);
  return { paths: [...paths.keys()], read: (path) => readFile(join(dir, ...paths.get(path).split('/'))) };
}

/** ZIP 檔；用完要呼叫 close() */
export async function zipSource(file) {
  const handle = await open(file, 'r');
  try {
    const { size } = await stat(file);
    const readAt = async (position, length) => {
      if (position < 0 || position + length > size) fail('這不是 ZIP 檔，或檔案已損毀');
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      return buffer;
    };
    let entries;
    try {
      entries = await readZipIndex(size, readAt);
    } catch (error) {
      fail(error.message);
    }
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    const paths = checked(entries.map((entry) => entry.name));
    return {
      paths: [...paths.keys()],
      async read(path) {
        try {
          return Buffer.from(await readZipEntry(byName.get(paths.get(path)), readAt, inflateRawSync));
        } catch (error) {
          return fail(error.message);
        }
      },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
