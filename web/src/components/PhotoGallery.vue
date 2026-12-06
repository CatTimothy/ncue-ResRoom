<script setup>
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { can } from '../lib/api.js';
import { deletePhoto, deletePhotos, movePhoto, photoZipUrl, updatePhoto } from '../extensions/photos/api.js';
import { useDropdown } from '../composables/useDropdown.js';
import { canAnimate } from '../lib/motion.js';
import { confirmDelete } from '../lib/page.js';
import { PHOTO_VIEWS, photoView } from '../lib/photoView.js';
import PhotoBatchDialog from './PhotoBatchDialog.vue';
import PhotoCaption from './PhotoCaption.vue';
import PhotoEditor from './PhotoEditor.vue';

const props = defineProps({
  photos: { type: Array, required: true },
  /** 相簿的照片才能在這裡管理；文章內文的照片沒有 albumId，只能檢視 */
  albumId: { type: String, default: null },
  /** 文章內文的照片說明存在內文裡，由文章決定怎麼儲存 (photo, alt) => Promise；沒有權限時不提供 */
  saveAlt: { type: Function, default: null },
  /** 相簿的編輯模式：才顯示新增、選取、排序、編輯與刪除 */
  editing: Boolean,
});

const MORPH = 'photo-zoom';
const grid = useTemplateRef('grid');
const dialog = useTemplateRef('dialog');
const image = useTemplateRef('image');
const editor = useTemplateRef('editor');
const batchDialog = useTemplateRef('batchDialog');
const caption = useTemplateRef('caption');
const index = ref(0);
const { open: downloadMenuOpen, toggle: toggleDownloadMenu, close: closeDownloadMenu } = useDropdown('downloadMenu');

/** 下載選項：原始檔，以及伺服器可以轉換的格式（?as=，見 src/http/files.js）；內文照片只有壓縮版 */
const downloads = computed(() => {
  const photo = current.value;
  if (!photo?.originalUrl) return [{ label: '下載照片', href: photo?.url }];
  const ext = photo.originalUrl.split('.').pop();
  return [
    { label: `原始檔（.${ext}）`, href: photo.originalUrl },
    // 原始檔就是這個格式時不重複列出
    ...['jpg', 'png'].filter((format) => format !== ext)
      .map((format) => ({ label: `.${format}`, href: `${photo.originalUrl}?as=${format}` })),
  ];
});
const current = computed(() => props.photos[index.value]);
/** 可以上傳照片：不用進入編輯模式，相簿清單頁也有「新增照片」 */
const canUpload = computed(() => Boolean(can('MANAGE_ALBUMS') && props.albumId));
const manageable = computed(() => canUpload.value && props.editing);
const saveCaption = computed(() => props.saveAlt ?? (manageable.value
  ? (photo, alt) => updatePhoto({ id: photo.id, alt, albumId: photo.albumId })
  : null));

const thumbnail = () => grid.value?.querySelectorAll('img')[index.value];

function setMorph(element, on) {
  if (element) element.style.viewTransitionName = on ? MORPH : '';
}

function clearMorph() {
  setMorph(thumbnail(), false);
  setMorph(image.value, false);
}

/** 讓照片從原位置放大到燈箱；不支援或要求減少動態時直接切換 */
async function transition(change) {
  try {
    if (canAnimate()) await document.startViewTransition(change).finished;
    else await change();
  } finally {
    clearMorph();
  }
}

function open(position) {
  index.value = position;
  setMorph(thumbnail(), true);
  // 原生 dialog 會鎖定焦點，關閉時焦點回到原本的照片
  return transition(async () => {
    setMorph(thumbnail(), false);
    dialog.value.showModal();
    await nextTick();
    setMorph(image.value, true);
  });
}

function close() {
  if (!dialog.value.open) return undefined;
  caption.value?.cancelEditing();
  setMorph(image.value, true);
  return transition(async () => {
    setMorph(image.value, false);
    dialog.value.close();
    setMorph(thumbnail(), true);
    await nextTick();
  });
}

function step(delta) {
  index.value = (index.value + delta + props.photos.length) % props.photos.length;
}

/** Esc：正在編輯說明時只取消編輯 */
function onCancel() {
  if (!caption.value?.cancelEditing()) close();
}

function onKeydown(event) {
  if (event.target.tagName === 'INPUT') return; // 方向鍵是用來移動游標的
  if (event.key === 'ArrowLeft') step(-1);
  if (event.key === 'ArrowRight') step(1);
}

const remove = (photo) => confirmDelete(`確定要刪除照片「${photo.alt}」嗎？`, () => deletePhoto(photo.id));

// ---- 顯示方式：相簿的照片可以切換大圖、小圖、列表（lib/photoView.js）；文章內文的照片固定 ----
const view = computed(() => (props.albumId ? photoView.value : 'large'));
const setView = (key) => { photoView.value = key; };

// ---- 批次處理：管理者按「選取」後點照片是勾選，不會放大 ----
const selecting = ref(false);
const selected = ref([]); // 照片 id，依點選的順序
const isSelected = (photo) => selected.value.includes(photo.id);
/** 選取的照片，依畫面上的順序 */
const selectedPhotos = computed(() => props.photos.filter(isSelected));

function toggleSelecting() {
  selecting.value = !selecting.value;
  selected.value = [];
}

function toggleSelected(photo) {
  selected.value = isSelected(photo) ? selected.value.filter((id) => id !== photo.id) : [...selected.value, photo.id];
}

const allSelected = computed(() => props.photos.length > 0 && props.photos.every(isSelected));
function toggleAll() {
  selected.value = allSelected.value ? [] : props.photos.map((photo) => photo.id);
}

// 離開編輯模式時結束選取
watch(manageable, (value) => {
  if (!value) {
    selecting.value = false;
    selected.value = [];
  }
});

// 照片清單更新後（例如刪除、移走）拿掉已經不在的
watch(() => props.photos, (photos) => {
  selected.value = selected.value.filter((id) => photos.some((photo) => photo.id === id));
});

function onPhotoClick(photo, position) {
  if (selecting.value) toggleSelected(photo);
  else open(position);
}

const removeSelected = () => confirmDelete(
  `確定要刪除選取的 ${selected.value.length} 張照片嗎？`,
  () => deletePhotos(selected.value),
  () => { selected.value = []; },
);

// ---- 調整順序：拖曳照片，或用「往前」「往後」按鈕（鍵盤也能操作） ----
const moving = ref(false);
const dragFrom = ref(null);
const dropTarget = ref(null);

/** 把第 from 張移到第 to 張的位置 */
async function reorder(from, to) {
  if (moving.value || from === to || to < 0 || to >= props.photos.length) return;
  const photo = props.photos[from];
  // 往後移時放在原本第 to 張的後面；往前移時放在第 to - 1 張的後面（移到第一張時是 null）
  const afterId = to > from ? props.photos[to].id : (props.photos[to - 1]?.id ?? null);
  moving.value = true;
  try {
    await movePhoto(photo.id, afterId);
  } catch (error) {
    window.alert(error.message);
  } finally {
    moving.value = false;
  }
}

const canDrag = computed(() => manageable.value && !selecting.value && !moving.value);

function onDragStart(event, position) {
  dragFrom.value = position;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', props.photos[position].id);
}

function onDragOver(event, position) {
  if (dragFrom.value === null) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  dropTarget.value = position;
}

function onDrop(position) {
  const from = dragFrom.value;
  onDragEnd();
  if (from !== null) reorder(from, position);
}

function onDragEnd() {
  dragFrom.value = null;
  dropTarget.value = null;
}
</script>

<template>
  <div v-if="albumId && (canUpload || photos.length)" class="photo-toolbar">
    <div v-if="photos.length" class="photo-views" role="group" aria-label="照片的顯示方式">
      <button
        v-for="option in PHOTO_VIEWS"
        :key="option.key"
        type="button"
        class="button button--small button--quiet"
        :aria-pressed="view === option.key"
        @click="setView(option.key)"
      >
        {{ option.label }}
      </button>
    </div>
    <div v-if="canUpload" class="row-actions">
      <button v-if="manageable && photos.length" type="button" class="button button--small button--quiet" :aria-pressed="selecting" @click="toggleSelecting">
        {{ selecting ? '結束選取' : '選取' }}
      </button>
      <button type="button" class="button button--small" @click="editor.open()">新增照片</button>
    </div>
  </div>

  <div v-if="selecting" class="photo-batch" role="region" aria-label="批次處理選取的照片">
    <span role="status">已選取 {{ selected.length }} 張</span>
    <button type="button" class="button button--small button--quiet" @click="toggleAll">{{ allSelected ? '取消全選' : '全選' }}</button>
    <a
      class="button button--small button--quiet"
      :class="{ 'is-disabled': !selected.length }"
      :href="selected.length ? photoZipUrl(selected) : undefined"
      :aria-disabled="!selected.length"
      download
    >下載</a>
    <button type="button" class="button button--small button--quiet" :disabled="!selected.length" @click="batchDialog.open('alt', selectedPhotos)">改說明</button>
    <button type="button" class="button button--small button--quiet" :disabled="!selected.length" @click="batchDialog.open('move', selectedPhotos)">移到相簿</button>
    <button type="button" class="button button--small" :disabled="!selected.length" @click="removeSelected">刪除</button>
  </div>

  <ul v-if="photos.length" ref="grid" class="photo-grid" :class="`photo-grid--${view}`" :aria-busy="moving">
    <li
      v-for="(photo, position) in photos"
      :key="photo.id"
      :class="{ 'is-selected': selecting && isSelected(photo), 'is-drop-target': dropTarget === position && dragFrom !== position }"
      :draggable="canDrag"
      @dragstart="onDragStart($event, position)"
      @dragover="onDragOver($event, position)"
      @drop.prevent="onDrop(position)"
      @dragend="onDragEnd"
    >
      <button
        type="button"
        class="photo-grid__open"
        :class="{ 'photo-grid__open--select': selecting }"
        :aria-label="selecting ? `選取照片：${photo.alt}` : `放大照片：${photo.alt}`"
        :aria-pressed="selecting ? isSelected(photo) : undefined"
        @click="onPhotoClick(photo, position)"
      >
        <img :src="photo.url" :alt="photo.alt" loading="lazy" decoding="async" draggable="false" />
      </button>
      <span v-if="selecting" class="photo-grid__check" aria-hidden="true">{{ isSelected(photo) ? '✓' : '' }}</span>
      <div v-if="view === 'list'" class="photo-grid__info">
        <span>{{ photo.alt }}</span>
        <small v-if="photo.filename">{{ photo.filename }}</small>
      </div>
      <div v-if="manageable && !selecting" class="photo-actions">
        <button type="button" class="button button--small" :disabled="moving || position === 0" :aria-label="`往前移：${photo.alt}`" @click="reorder(position, position - 1)">往前</button>
        <button type="button" class="button button--small" :disabled="moving || position === photos.length - 1" :aria-label="`往後移：${photo.alt}`" @click="reorder(position, position + 1)">往後</button>
        <button type="button" class="button button--small" :aria-label="`編輯照片：${photo.alt}`" @click="editor.open(photo)">編輯</button>
        <button type="button" class="button button--small" :aria-label="`刪除照片：${photo.alt}`" @click="remove(photo)">刪除</button>
      </div>
    </li>
  </ul>

  <dialog
    v-if="photos.length"
    ref="dialog"
    class="lightbox"
    aria-label="檢視照片"
    @keydown="onKeydown"
    @cancel.prevent="onCancel"
    @click.self="close"
  >
    <template v-if="current">
      <div class="lightbox__stage">
        <img ref="image" class="lightbox__image" :src="current.url" :alt="current.alt" />
        <!-- 左右兩側切換照片；鍵盤也可以用左右方向鍵 -->
        <template v-if="photos.length > 1">
          <button type="button" class="lightbox__nav lightbox__nav--prev" aria-label="上一張" @click="step(-1)">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
          </button>
          <button type="button" class="lightbox__nav lightbox__nav--next" aria-label="下一張" @click="step(1)">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
          </button>
        </template>
      </div>
      <div class="lightbox__bar">
        <div class="lightbox__caption" aria-live="polite">
          <PhotoCaption ref="caption" :photo="current" :save="saveCaption" />
          <span class="lightbox__count">第 {{ index + 1 }} 張，共 {{ photos.length }} 張</span>
        </div>
        <div class="lightbox__actions">
          <a v-if="downloads.length === 1" class="button" :href="downloads[0].href" download>{{ downloads[0].label }}</a>
          <div v-else ref="downloadMenu" class="dropdown">
            <button type="button" class="button" aria-haspopup="menu" aria-controls="lightbox-download-menu" :aria-expanded="downloadMenuOpen" @click="toggleDownloadMenu">
              下載
              <svg class="icon icon--small" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
            </button>
            <ul v-show="downloadMenuOpen" id="lightbox-download-menu" class="dropdown__menu dropdown__menu--up" aria-label="下載格式">
              <li v-for="item in downloads" :key="item.href">
                <a :href="item.href" download @click="closeDownloadMenu">{{ item.label }}</a>
              </li>
            </ul>
          </div>
          <button type="button" class="button" @click="close">關閉</button>
        </div>
      </div>
    </template>
  </dialog>

  <PhotoEditor v-if="canUpload" ref="editor" :album-id="albumId" />
  <PhotoBatchDialog v-if="manageable" ref="batchDialog" :album-id="albumId" @done="selected = []" />
</template>
