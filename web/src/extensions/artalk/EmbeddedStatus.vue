<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { extensionSettings } from '../../lib/siteConfig.js';
import { fetchArtalkStatus, restartArtalk } from './api.js';

// 擴充功能設定視窗裡的「內建 Artalk 的狀態」：執行方式是內建時顯示，開著視窗時每 3 秒更新一次
const LABELS = {
  stopped: '已停止',
  installing: '下載中',
  starting: '啟動中',
  running: '執行中',
  failed: '發生錯誤',
  missing: '還沒有下載',
  unsupported: '不支援這台電腦',
  disabled: '沒有啟動',
};

const embedded = computed(() => extensionSettings('ARTALK').mode === 'embedded');
const state = ref(null);
const error = ref('');
let timer = null;
const restarting = ref(false);

async function restart() {
  restarting.value = true;
  error.value = '';
  try {
    state.value = await restartArtalk();
  } catch (reason) {
    error.value = reason.message;
  } finally {
    restarting.value = false;
  }
}

async function load() {
  try {
    state.value = await fetchArtalkStatus();
    error.value = '';
  } catch (reason) {
    error.value = reason.message;
  }
}

onMounted(() => {
  load();
  timer = setInterval(load, 3000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <section v-if="embedded" class="artalk-status" aria-labelledby="artalk-status-title" aria-live="polite">
    <h3 id="artalk-status-title">內建 Artalk 的狀態</h3>
    <p v-if="error" class="notice notice--error">{{ error }}</p>
    <template v-else-if="state">
      <p>
        <span class="tag" :class="{ 'tag--warning': !['running', 'stopped'].includes(state.status) }">{{ LABELS[state.status] ?? state.status }}</span>
        Artalk {{ state.version }}<template v-if="state.message">：{{ state.message }}</template>
      </p>
      <p v-if="extensionSettings('ARTALK').ipRegion && state.ipRegionPath">
        <small v-if="state.ipRegionReady">IP 屬地：已找到資料庫檔案 {{ state.ipRegionPath }}。</small>
        <small v-else class="notice--error">IP 屬地：找不到資料庫檔案，請把 ip2region.xdb 放在 {{ state.ipRegionPath }}，或在上方設定「IP 屬地資料庫檔案」，再按「重新啟動」。</small>
      </p>
      <p>
        <button
          type="button"
          class="button button--small button--quiet"
          :disabled="restarting || ['installing', 'starting', 'disabled', 'unsupported'].includes(state.status)"
          @click="restart"
        >{{ restarting ? '重新啟動中…' : '重新啟動' }}</button>
      </p>
      <details v-if="state.log.length">
        <summary>最後幾行輸出</summary>
        <pre class="artalk-status__log">{{ state.log.join('\n') }}</pre>
      </details>
      <p v-if="state.status === 'running'">
        <small>留言的審核與刪除：以網站帳號登入後，在留言區按右上角的選單開啟 Artalk 後台。</small>
      </p>
    </template>
    <p v-else class="loading">載入中…</p>
  </section>
</template>
