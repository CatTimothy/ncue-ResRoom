<script setup>
import { createUser } from '../lib/api.js';
import { PERMISSIONS } from '../shared/permissions.js';
import { useEditor } from '../composables/useEditor.js';
import EditorDialog from './EditorDialog.vue';
import PermissionChecks from './PermissionChecks.vue';

const emit = defineEmits(['created']);

// 預設可以編輯所有內容；管理帳號要另外勾選
const empty = () => ({
  username: '',
  displayName: '',
  email: '',
  password: '',
  permissions: Object.keys(PERMISSIONS).filter((permission) => permission !== 'MANAGE_USERS'),
});
const { dialog, form, changed, busy, error, show, run } = useEditor(empty());

// 每次開啟都清空，上次輸入的密碼不會留著
const open = () => show(empty());

const submit = () => run(async () => {
  const { user, notes } = await createUser(form);
  dialog.value.close();
  emit('created', user, notes);
});

defineExpose({ open });
</script>

<template>
  <EditorDialog
    ref="dialog"
    title="新增帳號"
    submit-label="新增帳號"
    :busy="busy"
    :dirty="changed"
    :error="error"
    @submit="submit"
  >
    <label class="field">
      <span>帳號</span>
      <input v-model="form.username" required minlength="3" maxlength="50" pattern="[A-Za-z0-9._\-]+" autocomplete="off" />
      <small>3 到 50 個英數字、點、底線或連字號。</small>
    </label>
    <label class="field">
      <span>顯示名稱（選填）</span>
      <input v-model="form.displayName" maxlength="50" autocomplete="off" />
      <small>公開顯示在對方編輯過的頁面下方，對方可以自己修改。</small>
    </label>
    <label class="field">
      <span>Email（選填）</span>
      <input v-model.trim="form.email" type="email" maxlength="254" autocomplete="off" />
      <small>不公開。啟用留言系統（Artalk）時，會用名稱、這個 Email 與初始密碼一起建立留言系統的帳號；有「網站設定」權限的帳號是留言系統的管理員。</small>
    </label>
    <label class="field">
      <span>初始密碼</span>
      <input v-model="form.password" type="password" required minlength="12" maxlength="200" autocomplete="new-password" />
      <small>至少 12 個字元。請用安全的方式告訴對方。</small>
    </label>
    <PermissionChecks v-model="form.permissions" />
  </EditorDialog>
</template>
