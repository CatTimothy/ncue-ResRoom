<script setup>
import { ref } from 'vue';
import { currentUser, setEmail } from '../lib/api.js';
import { useEditor } from '../composables/useEditor.js';

const { form, changed, busy, error, reset, run } = useEditor({ email: currentUser.value?.email ?? '' });
const success = ref('');

const submit = () => run(async () => {
  success.value = '';
  const user = await setEmail(form.email);
  reset({ email: user.email });
  success.value = user.email ? 'Email 已更新。' : '已清除 Email。';
});
</script>

<template>
  <form class="form user-settings__section" @submit.prevent="submit">
    <h3>Email</h3>
    <label class="field">
      <span>Email</span>
      <input v-model.trim="form.email" type="email" maxlength="254" autocomplete="email" />
      <small>不會公開。啟用留言系統（Artalk）時，登入網站會用這個 Email、顯示名稱（沒有時用帳號）與同一組密碼同時登入留言系統；Artalk 管理員的名稱、Email 與密碼要和這裡一致。</small>
    </label>
    <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
    <p v-if="success" role="status" class="notice">{{ success }}</p>
    <div class="editor__actions">
      <button type="submit" class="button" :disabled="busy || !changed">{{ busy ? '處理中…' : '儲存 Email' }}</button>
    </div>
  </form>
</template>
