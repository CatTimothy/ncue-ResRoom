<script setup>
import { computed, ref, useTemplateRef } from 'vue';
import { can } from '../lib/api.js';
import { siteDataUrl } from '../lib/siteData.js';
import { DEFAULT_PARTS, SITE_DATA_PARTS } from '../shared/siteDataParts.js';
import EditorDialog from './EditorDialog.vue';

const dialog = useTemplateRef('dialog');
const parts = ref([...DEFAULT_PARTS]);
// 帳號只有帳號管理權限的人能輸出，沒有權限的人看不到這個選項
const choices = computed(() => Object.entries(SITE_DATA_PARTS).filter(([part]) => part !== 'users' || can('MANAGE_USERS')));
// 權限被拿掉時也不送出帳號；順序由伺服器整理
const selected = computed(() => parts.value.filter((part) => part !== 'users' || can('MANAGE_USERS')));

function open() {
  parts.value = [...DEFAULT_PARTS];
  dialog.value.open();
}

/** 回應是附件，瀏覽器直接下載，不會離開這個頁面 */
function submit() {
  window.location.assign(siteDataUrl(selected.value));
  dialog.value.close();
}

defineExpose({ open });
</script>

<template>
  <EditorDialog ref="dialog" title="輸出網站資料" submit-label="輸出" :disabled="!selected.length" @submit="submit">
    <fieldset class="permission-checks">
      <legend>要輸出的項目</legend>
      <label v-for="[part, label] in choices" :key="part">
        <input v-model="parts" type="checkbox" :value="part" />
        {{ label }}
      </label>
    </fieldset>
    <small>
      內文用到的圖片會跟著頁面、公告與網站設定一起輸出。匯入這份檔案時只取代勾選的項目，其他的維持原狀。
      沒有勾選文件時，內文連到文件的網址維持原樣，只有匯入回同一個網站才連得到；只匯入文件時，沒有一起取代的內文裡連到舊文件的連結會失效。
    </small>
    <small v-if="selected.includes('users')">
      帳號會輸出帳號名稱、顯示名稱、權限與資料庫裡的密碼雜湊（不是密碼本身），匯入後可以用原本的密碼登入。雜湊仍可能被拿去猜密碼，這份檔案請妥善保管。
    </small>
    <small v-else-if="!can('MANAGE_USERS')">帳號與密碼要有帳號管理的權限才能輸出。</small>
  </EditorDialog>
</template>
