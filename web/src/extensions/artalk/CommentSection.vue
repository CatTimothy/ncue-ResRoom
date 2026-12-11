<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { extensionSettings } from '../../lib/siteConfig.js';
import { contentMissing, pageName } from '../../lib/page.js';
import { themeMode } from '../../lib/theme.js';
import { artalkServer, loadArtalk } from './client.js';
import { artalkSiteName } from './meta.js';
import { artalkLoginError, artalkSession } from './session.js';

// 每頁內容下方的 Artalk 留言區（擴充功能的 footer，由 App.vue 放在每頁底下）。
// pageKey 是頁面的路徑（不含查詢字串），所以同一頁換了網址參數仍是同一串留言
const props = defineProps({ route: { type: Object, required: true } });

/** route.meta.contentType → 控制它的設定 */
const SETTING_OF = {
  page: 'onPage',
  announcement: 'onAnnouncement',
  album: 'onAlbum',
  announcementList: 'onAnnouncementList',
  albumList: 'onAlbumList',
  documents: 'onDocuments',
  home: 'onHome',
};

const settings = computed(() => extensionSettings('ARTALK'));
const visible = computed(() => {
  const setting = SETTING_OF[props.route.meta.contentType];
  const editing = 'edit' in props.route.query || 'new' in props.route.query; // 編輯畫面不顯示
  return Boolean(artalkServer(settings.value) && setting && settings.value[setting] && !editing && !contentMissing.value);
});

const container = useTemplateRef('container');
const error = ref('');
let artalk = null;

const pageInfo = () => ({ pageKey: props.route.path, pageTitle: document.title });

function destroy() {
  artalk?.destroy();
  artalk = null;
}

async function mount() {
  destroy();
  error.value = '';
  const server = artalkServer(settings.value);
  try {
    const Artalk = await loadArtalk(server);
    await nextTick();
    if (!visible.value || !container.value) return; // 載入期間換了頁
    artalk = Artalk.init({
      el: container.value,
      server,
      site: artalkSiteName(settings.value),
      locale: 'zh-TW',
      darkMode: themeMode.value === 'dark',
      ...pageInfo(),
    });
  } catch (reason) {
    error.value = `${reason.message}，請稍後重新整理。`;
  }
}

// 顯示與否、伺服器設定改變時重新建立；只是換頁時更新頁面並重新載入留言
// 登入或登出網站後（session.js 同時登入或登出 Artalk），重新建立才會讀到新的登入狀態
watch(() => [visible.value, artalkServer(settings.value), settings.value.site, artalkSession.value], ([show]) => {
  if (show) mount();
  else destroy();
}, { immediate: true });

watch(() => props.route.path, async () => {
  if (!artalk) return;
  await nextTick();
  artalk.update(pageInfo());
  artalk.reload();
});

// 頁面標題在內容載入後才確定（例如公告的標題），之後再更新給 Artalk
watch(pageName, () => artalk?.update({ pageTitle: document.title }));
watch(themeMode, (mode) => artalk?.setDarkMode(mode === 'dark'));

onBeforeUnmount(destroy);
</script>

<template>
  <section v-if="visible" class="page comments" aria-label="留言">
    <div class="comments__box">
      <h2 class="comments__title">留言</h2>
      <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
      <p v-if="artalkLoginError" role="alert" class="notice notice--error">{{ artalkLoginError }}</p>
      <div ref="container"></div>
    </div>
  </section>
</template>
