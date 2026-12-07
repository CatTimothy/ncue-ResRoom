<script setup>
import { computed, ref, watch } from 'vue';
import { extensionSettings } from '../../lib/siteConfig.js';
import { rocDateTimeText } from '../../shared/format.js';
import { artalkServer, plainText } from './client.js';
import { artalkSiteName, LATEST_TITLE } from './meta.js';

// 全站最新的留言，從 Artalk 的統計 API（GET /api/v2/stats/latest_comments）讀取。
// API 文件沒有寫回傳的欄位，所以只用常見的欄位，缺少的就不顯示；內容一律當純文字
const settings = computed(() => extensionSettings('ARTALK'));
const comments = ref([]);
const status = ref('loading'); // loading、ready、error、unset

async function load() {
  const { latestCount } = settings.value;
  const site = artalkSiteName(settings.value);
  const server = artalkServer(settings.value);
  if (!server) {
    status.value = 'unset';
    return;
  }
  status.value = 'loading';
  try {
    const params = new URLSearchParams({ limit: String(latestCount) });
    if (site) params.set('site_name', site);
    const response = await fetch(`${server}/api/v2/stats/latest_comments?${params}`);
    if (!response.ok) throw new Error(String(response.status));
    const { data } = await response.json();
    comments.value = (Array.isArray(data) ? data : []).map((item) => ({
      id: item.id,
      nick: plainText(item.nick) || '訪客',
      text: plainText(item.content_marked ?? item.content),
      date: item.date ?? null,
      pageKey: typeof item.page_key === 'string' ? item.page_key : '',
      pageTitle: plainText(item.page?.title ?? item.page_title ?? ''),
    }));
    status.value = 'ready';
  } catch {
    status.value = 'error';
  }
}

watch(() => [artalkServer(settings.value), settings.value.site, settings.value.latestCount], load, { immediate: true });

/** 只連到本站的頁面（pageKey 是頁面的路徑） */
const isLocal = (key) => /^\/(?!\/)/.test(key);
/** Artalk 的日期是「2006-01-02 15:04:05」這樣的格式 */
const dateText = (value) => {
  const date = value && new Date(String(value).replace(' ', 'T'));
  return date && !Number.isNaN(date.getTime()) ? rocDateTimeText(date.toISOString()) : '';
};
</script>

<template>
  <div class="page">
    <h1 class="stop">{{ LATEST_TITLE }}</h1>
    <p v-if="status === 'unset'">還沒有設定留言伺服器。管理員可以在網站設定的「擴充功能」設定 Artalk 伺服器網址。</p>
    <p v-else-if="status === 'loading'" class="loading">載入中…</p>
    <div v-else-if="status === 'error'" class="list-status">
      <p role="alert" class="notice notice--error">無法載入留言，請稍後再試一次。</p>
      <button type="button" class="button" @click="load">重新載入</button>
    </div>
    <p v-else-if="!comments.length">目前還沒有留言。</p>
    <ul v-else class="document-list latest-comments">
      <li v-for="comment in comments" :key="comment.id">
        <div class="document-list__main">
          <p class="latest-comments__text">{{ comment.text }}</p>
          <small class="edited">
            {{ comment.nick }}<template v-if="dateText(comment.date)">，{{ dateText(comment.date) }}</template>
            <template v-if="comment.pageKey">
              ，留言於
              <RouterLink v-if="isLocal(comment.pageKey)" :to="comment.pageKey">{{ comment.pageTitle || comment.pageKey }}</RouterLink>
              <template v-else>{{ comment.pageTitle || comment.pageKey }}</template>
            </template>
          </small>
        </div>
      </li>
    </ul>
  </div>
</template>
