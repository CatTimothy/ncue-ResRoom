// npm run update（src/scripts/update.js）：用臨時的 GPG 金鑰與本機的假 GitHub 測試，不需要資料庫
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { update } from '../src/scripts/update.js';

const skip = spawnSync('gpg', ['--version']).status !== 0 && '沒有安裝 gpg';
let dir;
let server;
let release;

const gpg = (home, ...args) => execFileSync('gpg', ['--homedir', '.', '--batch', '--pinentry-mode', 'loopback', '--passphrase', '', ...args], { cwd: join(dir, home), stdio: 'pipe' });

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const appFiles = (version) => ({
  'package.json': JSON.stringify({ name: 'app', version }),
  'package-lock.json': JSON.stringify({ name: 'app', version, lockfileVersion: 3, packages: { '': { name: 'app', version } } }),
  'src/extensions/photos/index.js': version,
  'public/index.html': version,
});

/** 建立一個版本並放上假的 GitHub；tag 是公布的版本，version 是檔案裡的版本 */
function publish(tag, { version = tag, signer = 'good' } = {}) {
  const name = `ncue-resroom-v${tag}.tar.gz`;
  rmSync(join(dir, 'build'), { recursive: true, force: true });
  write(join(dir, 'build'), { ...appFiles(version), 'release-key.asc': 'attacker' });
  execFileSync('tar', ['-czf', `../${signer}/${name}`, '.'], { cwd: join(dir, 'build') });
  gpg(signer, '--yes', '--armor', '--detach-sign', name);
  const base = `http://127.0.0.1:${server.address().port}`;
  release = {
    tag_name: `v${tag}`,
    assets: [name, `${name}.asc`].map((file) => ({ name: file, browser_download_url: `${base}/${signer}/${file}` })),
  };
}

function install() {
  const root = mkdtempSync(join(dir, 'site-'));
  write(root, { ...appFiles('1.0.0'), '.env': 'secret', 'data/photo': 'photo', 'release-key.asc': readFileSync(join(dir, 'good/key.asc'), 'utf8') });
  return root;
}

const run = (root, options) => update({ root, latestUrl: `http://127.0.0.1:${server.address().port}/latest`, log: () => {}, ...options });
const read = (root, path) => readFileSync(join(root, path), 'utf8');

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'resroom-update-'));
  for (const home of ['good', 'bad']) {
    mkdirSync(join(dir, home), { mode: 0o700 });
    gpg(home, '--quick-generate-key', `${home}@example.test`, 'ed25519', 'sign', '1d');
    writeFileSync(join(dir, home, 'key.asc'), gpg(home, '--armor', '--export'));
  }
  // 用 npm test 執行時就有；直接執行 node --test 時找 Node 附的 npm
  process.env.npm_execpath ??= execFileSync('npm', ['root', '-g'], { shell: true, encoding: 'utf8' }).trim() + '/npm/bin/npm-cli.js';
  server = createServer((req, res) => {
    res.end(req.url === '/latest' ? JSON.stringify(release) : readFileSync(join(dir, req.url)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});

after(() => {
  if (skip) return;
  server.close();
  for (const home of ['good', 'bad']) spawnSync('gpgconf', ['--homedir', '.', '--kill', 'all'], { cwd: join(dir, home) });
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('a signed newer release replaces the program but not the data, settings or trusted key', { skip }, async () => {
  const root = install();
  const key = read(root, 'release-key.asc');
  publish('1.10.0');
  assert.equal(await run(root, { check: true }), null);
  assert.equal(read(root, 'public/index.html'), '1.0.0', '--check changes nothing');

  assert.equal(await run(root), '1.10.0');
  assert.equal(read(root, 'public/index.html'), '1.10.0');
  assert.equal(read(root, 'src/extensions/photos/index.js'), '1.10.0');
  assert.equal(read(root, '.env'), 'secret');
  assert.equal(read(root, 'data/photo'), 'photo');
  assert.equal(read(root, 'release-key.asc'), key);
  assert.equal(read(root, '.update/previous/public/index.html'), '1.0.0');
  assert.equal(await run(root), null, 'already up to date');
});

test('releases that are unsigned, tampered with, renamed or older are refused', { skip }, async () => {
  const root = install();
  const refused = async (message) => {
    await assert.rejects(run(root), message);
    assert.equal(read(root, 'public/index.html'), '1.0.0');
  };
  publish('1.1.0', { signer: 'bad' });
  await refused(/GPG/);

  publish('1.1.0');
  const archive = join(dir, 'good/ncue-resroom-v1.1.0.tar.gz');
  writeFileSync(archive, Buffer.concat([readFileSync(archive), Buffer.from('x')]));
  await refused(/GPG/);

  publish('1.1.0');
  release.assets.pop();
  await refused(/沒有 ncue-resroom-v1\.1\.0\.tar\.gz\.asc/);

  publish('1.2.0', { version: '0.9.0' });
  await refused(/檔案裡的版本是 0\.9\.0/);

  publish('0.9.0');
  assert.equal(await run(root), null);
  assert.equal(read(root, 'public/index.html'), '1.0.0');
});

test('sites that the update would break are refused', { skip }, async () => {
  publish('1.1.0');
  const custom = install();
  write(custom, { 'src/extensions/my-own/index.js': '' });
  await assert.rejects(run(custom), /my-own/);
  assert.ok(existsSync(join(custom, 'src/extensions/my-own/index.js')));

  const git = install();
  mkdirSync(join(git, '.git'));
  await assert.rejects(run(git), /git/);

  const noKey = install();
  rmSync(join(noKey, 'release-key.asc'));
  await assert.rejects(run(noKey), /release-key\.asc/);
});
