<script setup>
import { ref, useTemplateRef, watch } from 'vue';
import { currentUser, deleteUser, fetchUsers, setUserDisabled } from '../lib/api.js';
import { confirmDelete } from '../lib/page.js';
import { permissionsText } from '../shared/permissions.js';
import AddUserDialog from './AddUserDialog.vue';
import EditPermissionsDialog from './EditPermissionsDialog.vue';

const addDialog = useTemplateRef('addDialog');
const editDialog = useTemplateRef('editDialog');
const users = ref(null);
const listError = ref('');
const success = ref('');

async function load() {
  listError.value = '';
  try {
    users.value = await fetchUsers();
  } catch (failure) {
    listError.value = failure.message;
  }
}
load();
// 在同一個視窗改了自己的顯示名稱時，清單也要更新
watch(() => currentUser.value?.displayName, load);

async function reloadWith(message, notes = []) {
  await load();
  success.value = [message, ...notes].join(' ');
}

const busy = ref('');

async function toggleDisabled(user) {
  busy.value = user.username;
  listError.value = '';
  success.value = '';
  try {
    await setUserDisabled(user.username, !user.disabled);
    await reloadWith(user.disabled ? `已啟用 ${user.username}。` : `已停用 ${user.username}，對方已被登出。`);
  } catch (failure) {
    listError.value = failure.message;
  } finally {
    busy.value = '';
  }
}

const remove = (user) => confirmDelete(
  `確定要刪除帳號「${user.username}」嗎？對方會立刻被登出，編輯過的頁面會保留。`,
  () => deleteUser(user.username),
  () => reloadWith(`已刪除 ${user.username}。`),
);
</script>

<template>
  <section class="user-settings__section">
    <h3>管理帳號</h3>
    <div class="admin-bar">
      <button type="button" class="button button--small" @click="addDialog.open()">新增帳號</button>
    </div>
    <p v-if="!users && !listError" class="loading">載入中…</p>
    <ul v-if="users" class="document-list">
      <li v-for="user in users" :key="user.username">
        <div>
          {{ user.displayName ? `${user.displayName}（${user.username}）` : user.username }}<template v-if="user.username === currentUser?.username">（你）</template>
          <span v-if="user.disabled" class="tag">已停用</span>
          <span v-if="user.usesDefaultPassword" class="tag tag--warning">使用預設密碼</span><br />
          <small>{{ user.email || '沒有 Email' }}・{{ permissionsText(user.permissions) }}</small>
        </div>
        <div v-if="user.username !== currentUser?.username" class="row-actions">
          <button
            type="button"
            class="button button--small button--quiet"
            :aria-label="`編輯帳號 ${user.username}`"
            @click="editDialog.open(user)"
          >編輯</button>
          <button
            type="button"
            class="button button--small button--quiet"
            :aria-label="`${user.disabled ? '啟用' : '停用'}帳號 ${user.username}`"
            :disabled="busy === user.username"
            @click="toggleDisabled(user)"
          >{{ user.disabled ? '啟用' : '停用' }}</button>
          <button
            type="button"
            class="button button--small button--quiet"
            :aria-label="`刪除帳號 ${user.username}`"
            @click="remove(user)"
          >刪除</button>
        </div>
      </li>
    </ul>
    <p v-if="listError" role="alert" class="notice notice--error">{{ listError }}</p>
    <p v-if="success" role="status" class="notice">{{ success }}</p>
    <AddUserDialog ref="addDialog" @created="(user, notes) => reloadWith(`已新增 ${user.username}，請對方登入後自行更改密碼。`, notes)" />
    <EditPermissionsDialog ref="editDialog" @saved="(user, notes) => reloadWith(`${user.username} 已更新。`, notes)" />
  </section>
</template>
