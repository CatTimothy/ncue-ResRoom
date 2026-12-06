<script setup>
import { fetchPhotos } from '../../lib/api.js';
import { albumPhotosKey } from '../../lib/cache.js';
import { usePagedList } from '../../composables/usePagedList.js';
import ListStatus from '../../components/ListStatus.vue';
import PhotoGallery from '../../components/PhotoGallery.vue';

const props = defineProps({
  albumId: { type: String, required: true },
  size: { type: Number, default: 48 },
  /** 單本相簿頁的編輯模式 */
  editing: Boolean,
});

const photos = usePagedList(
  () => albumPhotosKey(props.albumId),
  (limit, offset) => fetchPhotos(props.albumId, limit, offset),
  props.size,
);
</script>

<template>
  <PhotoGallery :photos="photos.items.value" :album-id="albumId" :editing="editing" />
  <ListStatus :list="photos" empty-text="這本相簿還沒有照片。" what="照片" />
</template>
