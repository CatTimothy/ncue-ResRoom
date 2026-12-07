// 內建 Artalk 的執行檔：從 Artalk 的 GitHub Release 下載固定的版本，比對 SHA-256 後放在 DATA_DIR/artalk/bin。
// 更新 Artalk 時改這裡的版本與雜湊（gh api repos/ArtalkJS/Artalk/releases/tags/v<版本> 的 assets[].digest）
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ARTALK_VERSION = '2.10.1';

/** `${process.platform}-${process.arch}` → [檔名, SHA-256] */
const ASSETS = {
  'linux-x64': ['linux_amd64', '4d2555de251a1dc56c9e3d14b70f347d4fd243af81fc33d4c5d26704c155d71f'],
  'linux-arm64': ['linux_arm64', 'e75c7cba6492dcdde6855208139c905bebb0299ed0e0d588394a22654dcb6a76'],
  'darwin-x64': ['darwin_amd64', 'f65dfd927ec37c1c8985b6e935c901bd868830e5fa59907be19f7ede6686d27a'],
  'darwin-arm64': ['darwin_arm64', 'e572f0749f9aeb256f59c4486ce3440b02ed0e053535594cc0598bd844e8808b'],
};

export const artalkDir = (dataDir) => join(dataDir, 'artalk');
export const artalkBinary = (dataDir) => join(artalkDir(dataDir), 'bin', 'artalk');
const versionFile = (dataDir) => join(artalkDir(dataDir), 'bin', 'VERSION');

/** 已經安裝的版本；沒有安裝時是 null */
export function installedVersion(dataDir) {
  if (!existsSync(artalkBinary(dataDir)) || !existsSync(versionFile(dataDir))) return null;
  return readFileSync(versionFile(dataDir), 'utf8').trim();
}

export const isInstalled = (dataDir) => installedVersion(dataDir) === ARTALK_VERSION;

/** 這台電腦能不能用內建的 Artalk；不能時回傳原因 */
export function unsupportedReason(platform = process.platform, arch = process.arch) {
  return ASSETS[`${platform}-${arch}`] ? null : `內建的 Artalk 不支援這台電腦（${platform}-${arch}），請改用外部的 Artalk 伺服器`;
}

/** 下載並安裝；已經是這個版本時不做事。失敗時丟出說明原因的錯誤，原本安裝的不受影響 */
export async function installArtalk({ dataDir, fetchImpl = globalThis.fetch, platform = process.platform, arch = process.arch, log = () => {} }) {
  if (isInstalled(dataDir)) return false;
  const reason = unsupportedReason(platform, arch);
  if (reason) throw new Error(reason);
  const [target, sha256] = ASSETS[`${platform}-${arch}`];
  const name = `artalk_v${ARTALK_VERSION}_${target}`;
  const url = `https://github.com/ArtalkJS/Artalk/releases/download/v${ARTALK_VERSION}/${name}.tar.gz`;
  log(`下載 Artalk ${ARTALK_VERSION}：${url}`);

  let archive;
  try {
    const response = await fetchImpl(url, { headers: { 'User-Agent': 'resroom-artalk-installer' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    archive = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new Error(`無法下載 Artalk（${error.message}），請檢查網路後再試`);
  }
  const actual = createHash('sha256').update(archive).digest('hex');
  if (actual !== sha256) throw new Error(`下載的 Artalk 檔案雜湊不符（${actual}），沒有安裝`);

  const bin = join(artalkDir(dataDir), 'bin');
  mkdirSync(bin, { recursive: true });
  const work = mkdtempSync(join(artalkDir(dataDir), 'install-'));
  try {
    writeFileSync(join(work, 'artalk.tar.gz'), archive);
    execFileSync('tar', ['-xzf', 'artalk.tar.gz'], { cwd: work });
    const extracted = join(work, name, 'artalk');
    if (!existsSync(extracted)) throw new Error('壓縮檔裡沒有 artalk 執行檔');
    chmodSync(extracted, 0o755);
    renameSync(extracted, artalkBinary(dataDir)); // 同一個資料夾底下，換檔是一次完成的
    writeFileSync(versionFile(dataDir), `${ARTALK_VERSION}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  log(`已安裝 Artalk ${ARTALK_VERSION}`);
  return true;
}
