<script setup>
import { ref } from 'vue';
import EditorDialog from './EditorDialog.vue';
import { useEditor } from '../composables/useEditor.js';
import { fetchAlbums, movePhotos, setPhotosAlt } from '../lib/api.js';

// 相簿照片的批次處理：改說明、移到另一本相簿。刪除與下載不用填資料，由 PhotoGallery.vue 直接處理
const props = defineProps({ albumId: { type: String, required: true } });
const emit = defineEmits(['done']);

const { dialog, form, changed, busy, error, show, load, run } = useEditor({ alt: '', fromFilename: false, albumId: '' });
const mode = ref('alt'); // 'alt' 或 'move'
const ids = ref([]);
const albums = ref([]);

/** mode 是 'alt' 或 'move'；photoIds 是選取的照片 */
function open(nextMode, photoIds) {
  mode.value = nextMode;
  ids.value = [...photoIds];
  albums.value = [];
  show({ alt: '', fromFilename: false, albumId: '' });
  if (nextMode === 'move') load(async () => { albums.value = (await fetchAlbums(100)).filter((album) => album.id !== props.albumId); });
}

const submit = () => run(async () => {
  if (mode.value === 'move') await movePhotos(ids.value, form.albumId);
  else await setPhotosAlt(ids.value, form.fromFilename ? { fromFilename: true } : { alt: form.alt });
  dialog.value.close();
  emit('done');
});

defineExpose({ open });
</script>

<template>
  <EditorDialog
    ref="dialog"
    :title="mode === 'move' ? `移動 ${ids.length} 張照片` : `修改 ${ids.length} 張照片的說明`"
    :submit-label="mode === 'move' ? '移動' : '儲存'"
    :busy="busy"
    :dirty="changed"
    :error="error"
    @submit="submit"
  >
    <template v-if="mode === 'alt'">
      <label class="document-check">
        <input v-model="form.fromFilename" type="checkbox" :disabled="busy" />
        改用各自的檔名（不含副檔名）
      </label>
      <label v-if="!form.fromFilename" class="field">
        <span>照片說明</span>
        <input v-model="form.alt" required maxlength="500" :disabled="busy" />
        <small>選取的照片都會改成這段說明，螢幕報讀軟體會讀出這段文字。</small>
      </label>
      <small v-else>沒有記錄檔名的舊照片維持原本的說明。</small>
    </template>

    <label v-else class="field">
      <span>移到相簿</span>
      <select v-model="form.albumId" required :disabled="busy">
        <option value="" disabled>請選擇相簿</option>
        <option v-for="album in albums" :key="album.id" :value="album.id">{{ album.name }}</option>
      </select>
      <small>移過去的照片排在那本相簿的最前面。</small>
    </label>
  </EditorDialog>
</template>
