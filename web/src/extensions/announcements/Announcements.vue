<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { fetchAnnouncements } from '../../lib/api.js';
import AnnouncementEditor from './AnnouncementEditor.vue';
import AnnouncementList from './AnnouncementList.vue';
import ListStatus from '../../components/ListStatus.vue';
import SearchBar from '../../components/SearchBar.vue';
import { useEditMode } from '../../composables/useEditMode.js';
import { usePagedList } from '../../composables/usePagedList.js';
import { extensionSettings } from '../../lib/siteConfig.js';

const route = useRoute();
const router = useRouter();
const search = computed(() => route.query.q || null);
const { active: creating, close } = useEditMode('MANAGE_ANNOUNCEMENTS', 'new');

const list = usePagedList(
  () => `announcements:${search.value ?? ''}`,
  (limit, offset) => fetchAnnouncements(limit, offset, search.value),
  20,
);
</script>

<template>
  <div class="page">
    <AnnouncementEditor v-if="creating" @done="(id) => router.replace(`/announcements/${id}`)" @cancel="close" />

    <template v-else>
      <div class="album-head">
        <h1 class="stop">最新消息</h1>
        <a v-if="extensionSettings('ANNOUNCEMENTS').rss" class="rss-link" href="/announcements/rss.xml" target="_blank" rel="noopener" title="RSS 訂閱"><img src="/rss.svg" width="32" height="32" alt="RSS 訂閱" /></a>
      </div>
      <div>
        <SearchBar label="搜尋公告" placeholder="輸入標題或日期，例如 115/11/4" />
        <AnnouncementList :items="list.items.value" />
        <ListStatus
          :list="list"
          :empty-text="search ? `找不到符合「${search}」的公告。可以換個關鍵字或日期。` : '目前沒有新消息。'"
          what="最新消息"
        />
      </div>
    </template>
  </div>
</template>
