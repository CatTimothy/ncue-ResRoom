<script setup>
import { ref } from 'vue';
import EditorDialog from './EditorDialog.vue';
import { useEditor } from '../composables/useEditor.js';
import { fetchAlbums, movePhotos, updatePhotoAlts } from '../extensions/photos/api.js';
import { fileBaseName } from '../shared/format.js';

// 相簿照片的批次處理：逐張改說明、移到另一本相簿。刪除與下載不用填資料，由 PhotoGallery.vue 直接處理
const props = defineProps({ albumId: { type: String, required: true } });
const emit = defineEmits(['done']);

const { dialog, form, changed, busy, error, show, load, run } = useEditor({ items: [], albumId: '' });
const mode = ref('alt'); // 'alt' 或 'move'
const photos = ref([]); // 選取的照片，依畫面上的順序
const albums = ref([]);
const applyText = ref(''); // 「全部套用」的說明
let original = new Map(); // id → 打開時的說明，只儲存改過的

/** mode 是 'alt' 或 'move'；selected 是選取的照片（{ id, url, alt, filename }） */
function open(nextMode, selected) {
  mode.value = nextMode;
  photos.value = [...selected];
  original = new Map(selected.map((photo) => [photo.id, photo.alt]));
  albums.value = [];
  applyText.value = '';
  show({ items: selected.map((photo) => ({ id: photo.id, alt: photo.alt })), albumId: '' });
  if (nextMode === 'move') load(async () => { albums.value = (await fetchAlbums(100)).filter((album) => album.id !== props.albumId); });
}

const photoOf = (id) => photos.value.find((photo) => photo.id === id);

function applyToAll() {
  const text = applyText.value.trim();
  if (!text) return;
  for (const item of form.items) item.alt = text;
}

/** 有記錄檔名的照片改用不含副檔名的檔名；舊照片沒有檔名，維持原本的說明 */
function useFilenames() {
  for (const item of form.items) {
    const name = photoOf(item.id)?.filename;
    if (name) item.alt = fileBaseName(name).slice(0, 500);
  }
}

const submit = () => run(async () => {
  if (mode.value === 'move') {
    await movePhotos(photos.value.map((photo) => photo.id), form.albumId);
  } else {
    const changes = form.items.filter((item) => item.alt.trim() !== original.get(item.id));
    if (changes.length) await updatePhotoAlts(changes.map(({ id, alt }) => ({ id, alt })));
  }
  dialog.value.close();
  emit('done');
});

defineExpose({ open });
</script>

<template>
  <EditorDialog
    ref="dialog"
    :title="mode === 'move' ? `移動 ${photos.length} 張照片` : `修改 ${photos.length} 張照片的說明`"
    :submit-label="mode === 'move' ? '移動' : '儲存'"
    :busy="busy"
    :dirty="changed"
    :error="error"
    @submit="submit"
  >
    <template v-if="mode === 'alt'">
      <div class="batch-alt__tools">
        <label class="field">
          <span>全部套用同一段說明</span>
          <input v-model="applyText" maxlength="500" :disabled="busy" @keydown.enter.prevent="applyToAll" />
        </label>
        <button type="button" class="button button--small button--quiet" :disabled="busy || !applyText.trim()" @click="applyToAll">套用到全部</button>
        <button type="button" class="button button--small button--quiet" :disabled="busy" @click="useFilenames">全部改用檔名</button>
      </div>
      <small>套用後還可以逐張修改，按「儲存」才會生效。說明描述照片的內容，螢幕報讀軟體會讀出這段文字。</small>

      <ul class="batch-alt" aria-label="選取的照片">
        <li v-for="item in form.items" :key="item.id">
          <img :src="photoOf(item.id)?.url" alt="" loading="lazy" decoding="async" />
          <label class="field">
            <span>{{ photoOf(item.id)?.filename || '照片' }} 的說明</span>
            <input v-model="item.alt" required maxlength="500" :disabled="busy" />
          </label>
        </li>
      </ul>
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
