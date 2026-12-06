import assert from 'node:assert/strict';
import { test } from 'node:test';
import { can, currentUser } from './api.js';
import { permissionsText } from '../shared/permissions.js';

test('依目前使用者的權限判斷能不能操作', () => {
  currentUser.value = null;
  assert.equal(can('MANAGE_PAGES'), false);
  currentUser.value = { username: 'a', permissions: ['MANAGE_PAGES'] };
  assert.equal(can('MANAGE_PAGES'), true);
  assert.equal(can('MANAGE_USERS'), false);
  currentUser.value = null;
});

test('權限名稱依固定順序列出', () => {
  assert.equal(permissionsText([]), '沒有權限');
  assert.equal(permissionsText(['MANAGE_USERS', 'MANAGE_ANNOUNCEMENTS']), '公告、帳號管理');
  assert.equal(permissionsText(['MANAGE_ANNOUNCEMENTS', 'MANAGE_ALBUMS', 'MANAGE_DOCUMENTS', 'MANAGE_PAGES', 'MANAGE_SITE_CONFIG', 'MANAGE_USERS']), '全部權限');
});
