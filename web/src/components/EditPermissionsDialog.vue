<script setup>
import { ref } from 'vue';
import { setDisplayName, setEmail, setUserPassword, setUserPermissions } from '../lib/api.js';
import { useEditor } from '../composables/useEditor.js';
import EditorDialog from './EditorDialog.vue';
import PermissionChecks from './PermissionChecks.vue';

const emit = defineEmits(['saved']);

const { dialog, form, changed, busy, error, show, run } = useEditor({ displayName: '', email: '', password: '', permissions: [] });
let original = null;
const username = ref('');

function open(user) {
  username.value = user.username;
  original = user;
  show({ displayName: user.displayName, email: user.email, password: '', permissions: [...user.permissions] });
}

const submit = () => run(async () => {
  // 只送出有修改的部分
  let user = original;
  if (form.displayName.trim() !== original.displayName) user = await setDisplayName(form.displayName, username.value);
  if (form.email.trim() !== original.email) user = await setEmail(form.email, username.value);
  let notes = [];
  if (form.password) notes = await setUserPassword(username.value, form.password);
  if (form.permissions.join() !== original.permissions.join()) user = await setUserPermissions(username.value, form.permissions);
  original = user;
  dialog.value.close();
  emit('saved', user, notes);
});

defineExpose({ open });
</script>

<template>
  <EditorDialog
    ref="dialog"
    :title="`編輯帳號 ${username}`"
    submit-label="儲存"
    :busy="busy"
    :dirty="changed"
    :error="error"
    @submit="submit"
  >
    <label class="field">
      <span>顯示名稱</span>
      <input v-model="form.displayName" maxlength="50" autocomplete="off" />
      <small>公開顯示在對方編輯過的頁面下方；留空就不顯示。</small>
    </label>
    <label class="field">
      <span>Email</span>
      <input v-model="form.email" type="email" maxlength="254" autocomplete="off" />
      <small>不公開，只有對方與帳號管理員看得到；用來同時登入留言系統。留空表示清除。</small>
    </label>
    <label class="field">
      <span>新密碼</span>
      <input v-model="form.password" type="password" minlength="12" maxlength="200" autocomplete="new-password" />
      <small>對方忘記密碼時使用；留空表示不變更。設定後對方會被登出，請告訴對方新密碼，並請對方登入後自行更改。</small>
    </label>
    <PermissionChecks v-model="form.permissions" />
  </EditorDialog>
</template>
