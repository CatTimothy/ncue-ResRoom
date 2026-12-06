<script setup>
import { computed, ref } from 'vue';
import { fetchUploadLinkInfo, uploadPhotoWithLink } from '../../lib/api.js';
import { extensionSettings } from '../../lib/siteConfig.js';
import { fileBaseName, parseAlbum, rocDateText, rocDateTimeText } from '../../shared/format.js';
import PhotoGallery from '../../components/PhotoGallery.vue';

/** 擴充功能的設定（meta.js 的 settings） */
const settings = computed(() => extensionSettings('PHOTOS'));

/** 沒有帳號的人用分享上傳連結上傳照片的頁面（/photos/upload/:token） */
const props = defineProps({ token: { type: String, required: true } });

const info = ref(null);
const status = ref('loading'); // loading、ready、invalid、error
const files = ref([]);
const busy = ref(false);
const progress = ref('');
const uploaded = ref(0);
const failed = ref([]);

async function load() {
  status.value = 'loading';
  try {
    info.value = await fetchUploadLinkInfo(props.token);
    status.value = info.value ? 'ready' : 'invalid';
  } catch {
    status.value = 'error';
  }
}
load();

function pick(event) {
  files.value = [...event.target.files];
}

async function upload() {
  busy.value = true;
  failed.value = [];
  let done = 0;
  try {
    for (const [i, file] of files.value.entries()) {
      progress.value = `正在上傳第 ${i + 1} 張，共 ${files.value.length} 張…`;
      try {
        const maxMb = settings.value.linkMaxFileMb;
        if (maxMb > 0 && file.size > maxMb * 1024 * 1024) {
          throw new Error(`每張照片不可大於 ${maxMb} MB（這張是 ${(Math.ceil(file.size / 1024 / 1024 * 10) / 10).toFixed(1)} MB）`);
        }
        await uploadPhotoWithLink(props.token, file, fileBaseName(file.name));
        done++;
      } catch (error) {
        failed.value.push({ name: file.name, message: error.message });
      }
    }
  } finally {
    uploaded.value += done;
    progress.value = '';
    files.value = [];
    busy.value = false;
    await load();
  }
}
</script>

<template>
  <div class="page">
    <h1 class="stop">上傳照片</h1>
    <p v-if="status === 'loading'" class="loading">載入中…</p>
    <p v-else-if="status === 'error'" role="alert" class="notice notice--error">無法連線到伺服器，請稍後再試一次。</p>
    <template v-else-if="status === 'invalid'">
      <p>這個上傳連結已失效、過期或已達上傳張數上限，請向提供連結的人索取新的連結。</p>
    </template>
    <form v-else class="form" @submit.prevent="upload">
      <p>
        上傳到相簿「{{ parseAlbum(info.albumName).name }}」（活動日期 {{ rocDateText(info.eventDate) }}）。<br />
        連結在 {{ rocDateTimeText(info.expiresAt) }} 前有效，還可以上傳 {{ info.remaining }} 張。
      </p>
      <label class="field">
        <span>選擇照片</span>
        <input type="file" accept="image/*,.dng" multiple :disabled="busy" @change="pick" />
        <small>接受 JPEG、PNG、GIF、WebP、AVIF、TIFF 與 DNG，{{ settings.linkMaxFileMb ? `每張最多 ${settings.linkMaxFileMb} MB。` : '不限大小。' }}照片說明會使用檔名。</small>
      </label>
      <div class="editor__actions">
        <button type="submit" class="button" :disabled="busy || !files.length || files.length > info.remaining">
          {{ busy ? '上傳中…' : `上傳 ${files.length} 張` }}
        </button>
      </div>
      <p v-if="files.length > info.remaining" role="alert" class="notice notice--error">最多只能再上傳 {{ info.remaining }} 張。</p>
    </form>
    <p v-if="progress" role="status" class="notice">{{ progress }}</p>
    <p v-if="uploaded && !busy" role="status" class="notice">已上傳 {{ uploaded }} 張照片，謝謝！</p>
    <ul v-if="failed.length" role="alert" class="notice notice--error">
      <li v-for="item in failed" :key="item.name">{{ item.name }}：{{ item.message }}</li>
    </ul>

    <!-- 相簿裡已經有的照片（包含剛上傳的），上傳完會重新載入 -->
    <section v-if="status === 'ready'" class="upload-by-link__photos" aria-labelledby="uploaded-photos-title">
      <h2 id="uploaded-photos-title">相簿裡的照片（{{ info.photos.length }} 張）</h2>
      <PhotoGallery v-if="info.photos.length" :photos="info.photos" />
      <p v-else>相簿裡還沒有照片。</p>
    </section>
  </div>
</template>
