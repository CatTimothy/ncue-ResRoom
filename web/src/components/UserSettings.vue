<script setup>
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import { can } from '../lib/api.js';
import ChangePasswordForm from './ChangePasswordForm.vue';
import DisplayNameForm from './DisplayNameForm.vue';
import EmailForm from './EmailForm.vue';
import UserManager from './UserManager.vue';

const titleId = useId();
const dialog = useTemplateRef('dialog');
// 關閉時移除內容，輸入到一半的密碼不會留在畫面上
const opened = ref(false);

/** 分頁；帳號管理只有 MANAGE_USERS 看得到 */
const tabs = computed(() => [
  { key: 'profile', label: '個人資料' },
  { key: 'password', label: '更改密碼' },
  ...(can('MANAGE_USERS') ? [{ key: 'users', label: '帳號管理' }] : []),
]);
const tab = ref('profile');
const tabId = (key) => `${titleId}-tab-${key}`;
const panelId = `${titleId}-panel`;

/** 左右方向鍵切換分頁（WAI-ARIA 分頁的鍵盤操作） */
function moveTab(step, event) {
  const keys = tabs.value.map((item) => item.key);
  const next = keys[(keys.indexOf(tab.value) + step + keys.length) % keys.length];
  tab.value = next;
  event.currentTarget.parentElement.querySelector(`#${CSS.escape(tabId(next))}`)?.focus();
}

async function open() {
  tab.value = 'profile';
  opened.value = true;
  await nextTick();
  dialog.value.showModal();
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="editor user-settings" :aria-labelledby="titleId" @close="opened = false">
    <template v-if="opened">
      <div class="user-settings__head">
        <h2 :id="titleId">帳號設定</h2>
        <button type="button" class="button button--small button--quiet" @click="dialog.close()">關閉</button>
      </div>
      <div class="settings-nav settings-nav--tabs" role="tablist" aria-label="帳號設定的類別">
        <button
          v-for="item in tabs"
          :id="tabId(item.key)"
          :key="item.key"
          type="button"
          role="tab"
          :class="{ 'is-current': tab === item.key }"
          :aria-selected="tab === item.key"
          :aria-controls="panelId"
          :tabindex="tab === item.key ? 0 : -1"
          @click="tab = item.key"
          @keydown.right.prevent="moveTab(1, $event)"
          @keydown.left.prevent="moveTab(-1, $event)"
        >{{ item.label }}</button>
      </div>
      <div :id="panelId" role="tabpanel" :aria-labelledby="tabId(tab)">
        <template v-if="tab === 'profile'">
          <DisplayNameForm />
          <EmailForm />
        </template>
        <ChangePasswordForm v-else-if="tab === 'password'" />
        <UserManager v-else-if="tab === 'users'" />
      </div>
    </template>
  </dialog>
</template>
