<script setup>
import { onMounted, ref } from 'vue';
import { query } from '../../lib/api.js';

// 網站設定的「系統」：重新啟動整個網站（src/graphql/system.js）。重新啟動後等網站回應，再重新整理頁面
const info = ref(null);
const error = ref('');
const state = ref('idle'); // idle、restarting、done

const METHODS = {
  command: '會執行 .env 的 UPDATE_RESTART。',
  exit: '網站會結束程式，由 systemd 等重新啟動（RESTART_ON_EXIT=1）。',
};

onMounted(async () => {
  try {
    info.value = await query('{ siteRestart { available method } }');
  } catch (reason) {
    error.value = reason.message;
  }
});

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** 網站又能回應時是 true */
async function isUp() {
  try {
    const response = await fetch('/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ todayVisits }' }),
      cache: 'no-store',
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function restart() {
  error.value = '';
  state.value = 'restarting';
  try {
    await query('mutation { restartSite }');
  } catch (reason) {
    error.value = reason.message;
    state.value = 'idle';
    return;
  }
  // 先等網站停下來，再等它重新開始回應；最多等 2 分鐘
  await wait(3000);
  for (let i = 0; i < 60; i += 1) {
    if (await isUp()) {
      state.value = 'done';
      window.location.reload();
      return;
    }
    await wait(2000);
  }
  state.value = 'idle';
  error.value = '網站 2 分鐘內沒有重新啟動，請到主機檢查服務的狀態。';
}

// 不用瀏覽器的確認視窗：第一次按把按鈕改成「確定重新啟動」，5 秒內再按一次才重新啟動
const confirming = ref(false);
function onClick() {
  if (!confirming.value) {
    confirming.value = true;
    setTimeout(() => { confirming.value = false; }, 5000);
    return;
  }
  confirming.value = false;
  restart();
}
</script>

<template>
  <div class="form form--page">
    <section class="settings-group pages-section" aria-labelledby="restart-title">
      <h2 id="restart-title" class="settings-group__title">重新啟動網站</h2>
      <p class="site-data__text">
        重新啟動整個網站與它的背景程式（例如內建的留言系統）。更新設定檔（.env）後、或網站運作不正常時使用；重新啟動期間網站會中斷幾秒。
      </p>
      <p v-if="!info && !error" class="loading">載入中…</p>
      <template v-if="info">
        <p v-if="info.available"><small>{{ METHODS[info.method] }}</small></p>
        <p v-else class="notice">
          這個網站沒有設定重新啟動的方式。請在網站主機的 .env 設定 UPDATE_RESTART（例如 systemctl restart resroom），
          或在 systemd 設定 Restart=always 後設定 RESTART_ON_EXIT=1，再重新啟動一次網站。
        </p>
        <div class="editor__actions">
          <button
            type="button"
            class="button"
            :class="{ 'button--quiet': !confirming }"
            :disabled="!info.available || state !== 'idle'"
            @click="onClick"
          >{{ state === 'restarting' ? '重新啟動中，請稍候…' : state === 'done' ? '已重新啟動' : confirming ? '確定重新啟動' : '重新啟動網站' }}</button>
        </div>
      </template>
      <p v-if="state === 'restarting'" role="status" class="notice">網站正在重新啟動，完成後這一頁會自動重新整理。</p>
      <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
    </section>
  </div>
</template>
