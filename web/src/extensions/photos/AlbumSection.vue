<script setup>
import { extensionSettings } from '../../lib/siteConfig.js';
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue';
import { can } from '../../lib/api.js';
import { deleteAlbum } from './api.js';
import { albumDeleteQuestion } from '../../shared/format.js';
import { confirmDelete } from '../../lib/page.js';
import { albumPhotosKey, cache } from '../../lib/cache.js';
import AlbumHeader from './AlbumHeader.vue';
import AlbumPhotos from './AlbumPhotos.vue';
import UploadLinksDialog from './UploadLinksDialog.vue';

/** 擴充功能的設定（meta.js 的 settings） */
const settings = computed(() => extensionSettings('PHOTOS'));

const props = defineProps({ album: { type: Object, required: true } });
defineEmits(['edit']);

const titleId = useId();
const container = useTemplateRef('container');
const uploadLinks = useTemplateRef('uploadLinks');

// 接近畫面時才載入照片，開頁時不用一次送出每本相簿的請求。
// 已有快取就直接顯示，回到頁面時內容長度不變，捲動位置才能還原
const nearViewport = ref(Boolean(cache.read(albumPhotosKey(props.album.id))));
let observer = null;

onMounted(() => {
  if (nearViewport.value) return;
  observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    nearViewport.value = true;
    observer.disconnect();
  }, { rootMargin: '400px' });
  observer.observe(container.value);
});
onBeforeUnmount(() => observer?.disconnect());

const remove = () => confirmDelete(albumDeleteQuestion(props.album), () => deleteAlbum(props.album.id));
</script>

<template>
  <section class="album-section" :aria-labelledby="titleId">
    <AlbumHeader
      :album="album"
      heading="h2"
      :heading-id="titleId"
      linked
      @edit="$emit('edit', album)"
      @remove="remove"
      @share="uploadLinks.open()"
    />
    <div ref="container" class="album-section__photos">
      <AlbumPhotos v-if="nearViewport" :album-id="album.id" :size="settings.albumSectionPhotos" />
    </div>
    <UploadLinksDialog v-if="can('MANAGE_ALBUMS')" ref="uploadLinks" :album-id="album.id" />
  </section>
</template>
