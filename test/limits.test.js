import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { DEFAULT_LIMITS, LIMIT_KEYS, limitsError, normalizeLimits } from '../web/src/shared/limits.js';
import { app, CONFIG, gql, login, newAlbum, upload, uploadJson, UPLOAD_DOCUMENT, UPLOAD_PHOTO, USER, signIn } from './helpers.js';

const LIMITS_QUERY = `{ siteConfig { limits { ${LIMIT_KEYS.join(' ')} } } }`;
const readLimits = async () => (await gql(LIMITS_QUERY, {}, {})).data.siteConfig.limits;
const setLimits = (limits) => app.db.prepare('UPDATE site_config SET limits = $1').run(JSON.stringify(limits));
const SAVE_LIMITS = 'mutation ($input: SiteConfigInput!) { saveSiteConfig(input: $input) { limits { displayMaxSide linkMaxDays sessionDays } } }';

const inputWith = (limits) => ({ ...CONFIG, limits });

test('limits fall back to defaults and report errors as "不可小於" or "不可大於" with the real numbers', () => {
  assert.deepEqual(normalizeLimits({}), DEFAULT_LIMITS);
  assert.deepEqual(normalizeLimits({ displayMaxSide: 'big', sessionDays: 0 }), DEFAULT_LIMITS);
  assert.equal(normalizeLimits({ linkMaxDays: 30, linkDefaultDays: 60 }).linkDefaultDays, 30);

  assert.equal(limitsError(DEFAULT_LIMITS), null);
  assert.equal(limitsError({ ...DEFAULT_LIMITS, documentMaxMb: 501 }), '「每份文件的大小上限」不可大於 500 MB');
  assert.equal(limitsError({ ...DEFAULT_LIMITS, sessionDays: 0 }), '「登入有效天數」不可小於 1 天');
  assert.equal(limitsError({ ...DEFAULT_LIMITS, homeAlbums: 1.5 }), '「首頁顯示的相簿數」須為整數');
  assert.equal(limitsError({ ...DEFAULT_LIMITS, linkMaxDays: 30, linkDefaultDays: 31 }), '「預設有效天數」不可大於有效天數上限 30 天');
  // 大小上限可以設成 0（不限），其他項目不行
  assert.equal(limitsError({ ...DEFAULT_LIMITS, documentMaxMb: 0, linkMaxFileMb: 0 }), null);
  assert.equal(normalizeLimits({ documentMaxMb: 0 }).documentMaxMb, 0);
  assert.equal(limitsError({ ...DEFAULT_LIMITS, homeAlbums: 0 }), '「首頁顯示的相簿數」不可小於 1 本');
});

test('site settings save the limits; only the given ones change', async () => {
  try {
    assert.deepEqual(await readLimits(), DEFAULT_LIMITS);
    const saved = await gql(SAVE_LIMITS, { input: inputWith({ linkMaxDays: 400 }) });
    assert.equal(saved.errors[0].message, '「有效天數上限」不可大於 365 天');

    const ok = (await gql(SAVE_LIMITS, { input: inputWith({ linkMaxDays: 60, sessionDays: 30 }) })).data.saveSiteConfig.limits;
    assert.deepEqual(ok, { displayMaxSide: 1600, linkMaxDays: 60, sessionDays: 30 });
    // 沒有提供 limits 時維持原狀
    assert.equal((await gql(SAVE_LIMITS, { input: inputWith(undefined) })).data.saveSiteConfig.limits.linkMaxDays, 60);
  } finally {
    await setLimits({});
  }
});

test('photo, upload link, document and login limits come from the site settings', async () => {
  const album = await newAlbum('數值設定');
  const big = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#123456' } }).png().toBuffer();
  try {
    await setLimits({ displayMaxSide: 320, linkMaxDays: 30, linkDefaultDays: 3, linkDefaultUploads: 5, linkMaxFileMb: 1, documentMaxMb: 1, sessionDays: 2, loginMaxAttempts: 3, loginWindowMinutes: 2 });

    const photo = (await uploadJson(UPLOAD_PHOTO, { alt: '大', albumId: album.id }, big, 'big.png')).data.uploadPhoto;
    const display = await sharp(Buffer.from(await (await fetch(app.base + photo.url)).arrayBuffer())).metadata();
    assert.deepEqual([display.width, display.height], [320, 160]);

    // 改變壓縮版的尺寸時，舊的壓縮版會刪掉，之後依新的設定產生
    await gql(SAVE_LIMITS, { input: inputWith({ displayMaxSide: 400 }) });
    assert.deepEqual(readdirSync(join(app.dataDir, 'display')), []);
    const regenerated = await sharp(Buffer.from(await (await fetch(app.base + photo.url)).arrayBuffer())).metadata();
    assert.equal(regenerated.width, 400);

    // 上傳連結：預設值與上限
    const CREATE = 'mutation ($albumId: ID!, $days: Int) { createAlbumUploadLink(albumId: $albumId, days: $days) { token link { maxUploads expiresAt } } }';
    const created = (await gql(CREATE, { albumId: album.id })).data.createAlbumUploadLink;
    assert.equal(created.link.maxUploads, 5);
    const days = (new Date(created.link.expiresAt) - Date.now()) / 86400000;
    assert.ok(days > 2.9 && days < 3.1);
    assert.equal((await gql(CREATE, { albumId: album.id, days: 31 })).errors[0].message, '「有效天數」不可大於 30 天');
    const tooBig = Buffer.concat([big, Buffer.alloc(1024 * 1024)]);
    const UPLOAD = 'mutation ($token: String!, $file: File!, $alt: String!) { uploadPhotoWithLink(token: $token, file: $file, alt: $alt) { id } }';
    const linkUpload = await (await upload(UPLOAD, { token: created.token, alt: 'x' }, tooBig, 'huge.png', { 'X-Upload-Token': created.token })).json();
    assert.match(linkUpload.errors[0].message, /^每張照片不可大於 1 MB（「huge\.png」是 1\.\d MB）$/);

    // 文件
    const doc = await uploadJson(UPLOAD_DOCUMENT, { title: '大文件', category: null }, Buffer.alloc(1024 * 1024 + 1), 'big.pdf');
    assert.equal(doc.errors[0].message, '每份文件不可大於 1 MB（「big.pdf」是 1.1 MB）');

    // 登入有效天數與嘗試次數
    const session = await login(USER.username, USER.password);
    assert.match(session.setCookie, new RegExp(`Max-Age=${2 * 86400}`));
    for (let i = 0; i < 3; i += 1) await login('nobody.limits', 'wrong-password-000');
    const blocked = await login('nobody.limits', 'wrong-password-000');
    assert.equal(blocked.errors[0].message, '2 分鐘內嘗試超過 3 次，請 2 分鐘後再試');

    // 不限大小
    await setLimits({ documentMaxMb: 0, linkMaxFileMb: 0 });
    const unlimited = await uploadJson(UPLOAD_DOCUMENT, { title: '大文件', category: null }, Buffer.alloc(1024 * 1024 + 1), 'big.pdf');
    assert.equal(unlimited.errors, undefined);
    await gql('mutation ($id: ID!) { deleteDocument(id: $id) }', { id: unlimited.data.uploadDocument.id });
    const unlimitedLink = await (await upload(UPLOAD, { token: created.token, alt: 'x' }, tooBig, 'huge.png', { 'X-Upload-Token': created.token })).json();
    assert.equal(unlimitedLink.errors, undefined);
  } finally {
    await setLimits({});
    await gql('mutation ($id: ID!) { deleteAlbum(id: $id) }', { id: album.id });
    await signIn();
  }
});
