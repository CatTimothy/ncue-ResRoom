<script setup>
import { computed, ref, useTemplateRef } from 'vue';
import { createUploadLink, deleteUploadLink, fetchUploadLinks, updateUploadLink, uploadLinkUrl } from '../../lib/api.js';
import { extensionSettings } from '../../lib/siteConfig.js';
import { fromLocalInput, rocDateTimeText, toLocalInput } from '../../shared/format.js';
import EditorDialog from '../../components/EditorDialog.vue';
import RocDateInput from '../../components/RocDateInput.vue';

/** 擴充功能的設定（meta.js 的 settings） */
const settings = computed(() => extensionSettings('PHOTOS'));

const props = defineProps({ albumId: { type: String, required: true } });

const dialog = useTemplateRef('dialog');
const days = ref(settings.value.linkDefaultDays);
const maxUploads = ref(settings.value.linkDefaultUploads);
const links = ref([]);
const created = ref(null);
const copied = ref(false);
const busy = ref(false);
const error = ref('');

async function attempt(action) {
  busy.value = true;
  error.value = '';
  try {
    await action();
  } catch (failure) {
    error.value = failure.message;
  } finally {
    busy.value = false;
  }
}

const load = () => attempt(async () => {
  links.value = await fetchUploadLinks(props.albumId);
});

function open() {
  created.value = null;
  copiedId.value = null;
  editingId.value = null;
  copied.value = false;
  links.value = [];
  days.value = settings.value.linkDefaultDays;
  maxUploads.value = settings.value.linkDefaultUploads;
  dialog.value.open();
  load();
}

const submit = () => attempt(async () => {
  const { token } = await createUploadLink({ albumId: props.albumId, days: Number(days.value), maxUploads: Number(maxUploads.value) });
  created.value = uploadLinkUrl(token);
  copied.value = false;
  links.value = await fetchUploadLinks(props.albumId);
});

async function copy() {
  await navigator.clipboard.writeText(created.value);
  copied.value = true;
}

/** 已建立的連結：複製後按鈕顯示「已複製」 */
const copiedId = ref(null);
const copyLink = (link) => attempt(async () => {
  await navigator.clipboard.writeText(uploadLinkUrl(link.token));
  copiedId.value = link.id;
});

const remove = (link) => attempt(async () => {
  await deleteUploadLink(link.id);
  links.value = links.value.filter((item) => item.id !== link.id);
});

// 修改到期時間與張數：一次編輯一個連結
const editingId = ref(null);
const expiryInput = ref('');
const uploadsInput = ref(0);

function startEditing(link) {
  editingId.value = link.id;
  expiryInput.value = toLocalInput(link.expiresAt);
  uploadsInput.value = link.maxUploads;
  error.value = '';
}

const saveLink = (link) => attempt(async () => {
  if (!expiryInput.value) throw new Error('請輸入正確的民國日期與時間，例如 115/11/04 15:20');
  const changedExpiry = toLocalInput(link.expiresAt) !== expiryInput.value; // 沒改時不送，避免已過期的時間被拒絕
  const updated = await updateUploadLink({
    id: link.id,
    expiresAt: changedExpiry ? fromLocalInput(expiryInput.value) : null,
    maxUploads: Number(uploadsInput.value),
  });
  links.value = links.value.map((item) => (item.id === link.id ? updated : item));
  editingId.value = null;
});

const expired = (link) => new Date(link.expiresAt).getTime() <= Date.now() || link.uploadCount >= link.maxUploads;

defineExpose({ open });
</script>

<template>
  <EditorDialog ref="dialog" title="分享上傳連結" submit-label="建立連結" :busy="busy" :error="error" @submit="submit">
    <p>拿到連結的人不用登入，就能在期限內上傳照片到這本相簿。建立後也可以在下方的清單再複製連結。</p>
    <div class="field-row">
      <label class="field">
        <span>有效天數</span>
        <input v-model="days" type="number" min="1" :max="settings.linkMaxDays" required />
        <small>最多 {{ settings.linkMaxDays }} 天，可在擴充功能「活動剪影」的設定調整。</small>
      </label>
      <label class="field">
        <span>最多上傳張數</span>
        <input v-model="maxUploads" type="number" min="1" :max="settings.linkMaxUploads" required />
        <small>最多 {{ settings.linkMaxUploads }} 張。</small>
      </label>
    </div>

    <div v-if="created" class="field">
      <span>新的上傳連結</span>
      <input :value="created" readonly @focus="$event.target.select()" />
      <div class="row-actions">
        <button type="button" class="button button--small" @click="copy">{{ copied ? '已複製' : '複製連結' }}</button>
      </div>
    </div>

    <section v-if="links.length">
      <h3>已建立的連結</h3>
      <ul class="document-list">
        <li v-for="link in links" :key="link.id">
          <div>
            到期：{{ rocDateTimeText(link.expiresAt) }}，已上傳 {{ link.uploadCount }} / {{ link.maxUploads }} 張
            <span v-if="expired(link)" class="tag">已失效</span><br />
            <small>由 {{ link.createdBy ?? '已刪除的帳號' }} 建立於 {{ rocDateTimeText(link.createdAt) }}</small>
            <div v-if="editingId === link.id" class="upload-link-expiry">
              <div class="field-row">
                <label class="field">
                  <span>到期時間</span>
                  <RocDateInput v-model="expiryInput" with-time :disabled="busy" />
                  <small>民國日期與時間，例如 115/11/04 15:20；最多 {{ settings.linkMaxDays }} 天後。</small>
                </label>
                <label class="field">
                  <span>最多上傳張數</span>
                  <input v-model="uploadsInput" type="number" :min="Math.max(1, link.uploadCount)" :max="settings.linkMaxUploads" :disabled="busy" />
                  <small>{{ Math.max(1, link.uploadCount) }} 到 {{ settings.linkMaxUploads }} 張，不可少於已上傳的張數。</small>
                </label>
              </div>
              <small>過期或已用完的連結，延後到期時間或增加張數後可以再使用。</small>
              <div class="row-actions">
                <button type="button" class="button button--small" :disabled="busy" @click="saveLink(link)">儲存</button>
                <button type="button" class="button button--small button--quiet" :disabled="busy" @click="editingId = null">取消</button>
              </div>
            </div>
          </div>
          <div v-if="editingId !== link.id" class="row-actions">
            <button
              v-if="link.token"
              type="button"
              class="button button--small button--quiet"
              :aria-label="`複製到期時間 ${rocDateTimeText(link.expiresAt)} 的上傳連結`"
              :disabled="busy"
              @click="copyLink(link)"
            >
              {{ copiedId === link.id ? '已複製' : '複製連結' }}
            </button>
            <button type="button" class="button button--small button--quiet" :aria-label="`修改到期時間 ${rocDateTimeText(link.expiresAt)} 的上傳連結`" :disabled="busy" @click="startEditing(link)">修改</button>
            <button type="button" class="button button--small button--quiet" :aria-label="`刪除到期時間 ${rocDateTimeText(link.expiresAt)} 的上傳連結`" :disabled="busy" @click="remove(link)">刪除</button>
          </div>
        </li>
      </ul>
      <small>刪除後連結立刻失效，已上傳的照片保留。舊版建立的連結沒有記錄網址，無法再複製。</small>
    </section>
  </EditorDialog>
</template>
