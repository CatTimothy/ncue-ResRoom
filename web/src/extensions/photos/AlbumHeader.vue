<script setup>
import { computed } from 'vue';
import { can } from '../../lib/api.js';
import { parseAlbum, rocDateText, rocShortDate, wasEdited } from '../../shared/format.js';

const props = defineProps({
  album: { type: Object, required: true },
  /** 標題的層級：單本相簿頁是 h1，相簿清單是 h2 */
  heading: { type: String, default: 'h1' },
  headingId: { type: String, default: null },
  /** 標題是否連到單本相簿頁 */
  linked: Boolean,
  /** 單本相簿頁的編輯模式（?edit=1）：照片的排序、選取、編輯與刪除。不在編輯模式時顯示「編輯相簿」，帶到這本相簿的編輯模式 */
  editing: Boolean,
});
defineEmits(['edit', 'remove', 'share', 'done']);

const title = computed(() => parseAlbum(props.album.name));
</script>

<template>
  <header class="album-head">
    <div>
      <p v-if="title.term" class="term">{{ title.term }}</p>
      <component :is="heading" :id="headingId" class="stop">
        <RouterLink v-if="linked" :to="`/photos/${album.id}`">{{ title.name }}</RouterLink>
        <template v-else>{{ title.name }}</template>
      </component>
      <p class="article__date">
        活動日期：<time :datetime="album.eventDate">{{ rocDateText(album.eventDate) }}</time>，{{ album.photoCount }} 張
        <span v-if="album.hidden" class="tag">已隱藏</span>
      </p>
      <small v-if="wasEdited(album)" class="edited edited--short">(編輯於 {{ rocShortDate(album.modifiedAt) }})</small>
      <p v-if="album.description" class="album-head__description">{{ album.description }}</p>
    </div>
    <div v-if="can('MANAGE_ALBUMS')" class="album-head__actions">
      <div class="row-actions">
        <button type="button" class="button button--small button--quiet" :aria-label="`分享上傳連結：${album.name}`" @click="$emit('share')">分享上傳連結</button>
        <button type="button" class="button button--small button--quiet" :aria-label="`修改相簿資訊：${album.name}`" @click="$emit('edit')">相簿資訊</button>
        <button type="button" class="button button--small button--quiet" :aria-label="`刪除相簿：${album.name}`" @click="$emit('remove')">刪除相簿</button>
      </div>
      <!-- 編輯模式：照片的排序、選取、編輯與刪除 -->
      <div class="row-actions">
        <button v-if="editing" type="button" class="button button--small" @click="$emit('done')">完成編輯</button>
        <RouterLink
          v-else
          class="button button--small"
          :to="{ path: `/photos/${album.id}`, query: { edit: '1' } }"
          :aria-label="`編輯相簿：${album.name}`"
        >
          編輯相簿
        </RouterLink>
      </div>
    </div>
  </header>
</template>
