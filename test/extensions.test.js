// 擴充功能伺服器部分的格式（不需要資料庫），說明見 docs/extensions.md
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXTENSIONS } from '../src/extensions/index.js';
import { EXTENSION_METAS } from '../web/src/extensions/meta.js';

test('every extension server module has the same fields', () => {
  EXTENSIONS.forEach((extension, index) => {
    const { typeDefs, createResolvers, passiveMutations, staticSite, onAuthChange, http, ...meta } = extension;
    assert.deepEqual(meta, EXTENSION_METAS[index]);
    assert.ok(typeDefs.every((text) => typeof text === 'string'), meta.key);
    assert.ok(createResolvers.every((create) => typeof create === 'function'), meta.key);
    assert.ok(Array.isArray(passiveMutations), meta.key);
    assert.equal(typeof staticSite.load, 'function', meta.key);
    assert.equal(typeof staticSite.pages, 'function', meta.key);
    assert.ok(onAuthChange === undefined || typeof onAuthChange === 'function', meta.key); // 選填
    assert.ok(http === undefined || (/^\/[a-z0-9-]+$/.test(http.prefix) && typeof http.create === 'function'), meta.key); // 選填
  });
});
