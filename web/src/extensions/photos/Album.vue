<script setup>
import { useTemplateRef } from 'vue';
import { useRouter } from 'vue-router';
import { can } from '../../lib/api.js';
import { deleteAlbum, fetchAlbum } from './api.js';
import AlbumEditor from './AlbumEditor.vue';
import AlbumHeader from './AlbumHeader.vue';
import AlbumPhotos from './AlbumPhotos.vue';
import UploadLinksDialog from './UploadLinksDialog.vue';
import ItemStatus from '../../components/ItemStatus.vue';
import { albumDeleteQuestion } from '../../shared/format.js';
import { confirmDelete } from '../../lib/page.js';
import { useCachedItem } from '../../composables/useCachedItem.js';
import { useEditMode } from '../../composables/useEditMode.js';

const props = defineProps({ id: { type: String, required: true } });

const router = useRouter();
const editor = useTemplateRef('editor');
const uploadLinks = useTemplateRef('uploadLinks');
// 編輯模式（?edit=1）才顯示管理按鈕、可以拖曳排序；平常和訪客看到的一樣
const { active: editing, close } = useEditMode('MANAGE_ALBUMS');

const state = useCachedItem(
  () => `album:${props.id}`,
  () => fetchAlbum(props.id),
  (row) => row.name,
);
const { item: album, status } = state;

const remove = () => confirmDelete(
  albumDeleteQuestion(album.value),
  () => deleteAlbum(props.id),
  () => router.push('/photos'),
);
</script>

<template>
  <div class="page">
    <RouterLink class="back-link" to="/photos">回到所有相簿</RouterLink>

    <ItemStatus :state="state" what="這本相簿">
      <template #missing>
        <h1 class="stop">找不到這本相簿</h1>
        <p>它可能已被刪除，請回到所有相簿查看其他活動。</p>
      </template>
    </ItemStatus>

    <template v-if="status === 'ready'">
      <AlbumHeader
        :album="album"
        :editing="editing"
        @edit="editor.open(album)"
        @remove="remove"
        @share="uploadLinks.open()"
        @done="close"
      />
      <div>
        <AlbumPhotos :album-id="id" :editing="editing" />
      </div>
      <AlbumEditor v-if="can('MANAGE_ALBUMS')" ref="editor" />
      <UploadLinksDialog v-if="can('MANAGE_ALBUMS')" ref="uploadLinks" :album-id="id" />
    </template>
  </div>
</template>
