<script setup>
import { ref, useTemplateRef } from 'vue';
import { can, importSiteData } from '../lib/api.js';
import { importQuestion, readSiteData } from '../lib/siteData.js';
import ExportSiteDataDialog from './ExportSiteDataDialog.vue';

const busy = ref(false);
const progress = ref(0);
const error = ref('');
const input = ref(null);
const exportDialog = useTemplateRef('exportDialog');

async function choose(event) {
  const [file] = event.target.files;
  event.target.value = ''; // 同一個檔案可以再選一次
  if (!file) return;
  error.value = '';
  try {
    const summary = await readSiteData(file);
    if (summary.parts.includes('users') && !can('MANAGE_USERS')) throw new Error('這份網站資料包含帳號，匯入需要帳號管理的權限。');
    if (!window.confirm(importQuestion(summary))) return;
    busy.value = true;
    progress.value = 0;
    await importSiteData(file, (ratio) => { progress.value = ratio; });
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="settings-group" aria-labelledby="site-data-title">
    <h2 id="site-data-title" class="settings-group__title">網站資料</h2>
    <p class="site-data__text">
      輸出的 ZIP 和專案裡的 seed 資料夾是同一種結構：pages（頁面）、announcements（公告）、albums（相簿與照片）、documents（文件，分類就是資料夾）、images（內文圖片）、branding（標誌等圖片）、site-config.json、navigation.json。可以留作備份、直接修改後再匯入，或匯入另一個網站。按「輸出網站資料」後可以選擇要輸出的項目，包括帳號（密碼雜湊）。
    </p>
    <div class="site-data__actions">
      <button type="button" class="button button--quiet" :disabled="busy" @click="exportDialog.open()">輸出網站資料</button>
      <button type="button" class="button button--quiet" :disabled="busy" @click="input.click()">
        {{ busy ? (progress < 1 ? `上傳中 ${Math.floor(progress * 100)}%` : '匯入中…') : '匯入網站資料' }}
      </button>
      <input ref="input" type="file" accept=".zip,application/zip" hidden @change="choose" />
    </div>
    <small class="site-data__text">匯入會取代檔案裡有的項目，無法復原，沒有包含的項目維持原狀；匯入前建議先輸出一份。有帳號時會整份取代目前的帳號，需要帳號管理的權限。照片多時檔案會很大，上傳與匯入需要一些時間，完成前請不要關閉這個頁面。</small>
    <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
    <ExportSiteDataDialog ref="exportDialog" />
  </section>
</template>
