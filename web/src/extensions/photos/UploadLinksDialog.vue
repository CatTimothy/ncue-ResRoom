<script setup>
import { computed, ref, useTemplateRef } from 'vue';
import { createUploadLink, deleteUploadLink, fetchUploadLinks, uploadLinkUrl } from '../../lib/api.js';
import { extensionSettings } from '../../lib/siteConfig.js';
import { rocDateTimeText } from '../../shared/format.js';
import EditorDialog from '../../components/EditorDialog.vue';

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

const remove = (link) => attempt(async () => {
  await deleteUploadLink(link.id);
  links.value = links.value.filter((item) => item.id !== link.id);
});

const expired = (link) => new Date(link.expiresAt).getTime() <= Date.now() || link.uploadCount >= link.maxUploads;

defineExpose({ open });
</script>

<template>
  <EditorDialog ref="dialog" title="分享上傳連結" submit-label="建立連結" :busy="busy" :error="error" @submit="submit">
    <p>拿到連結的人不用登入，就能在期限內上傳照片到這本相簿。連結只會在建立時顯示一次，請立刻複製。</p>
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
          </div>
          <div class="row-actions">
            <button type="button" class="button button--small button--quiet" :aria-label="`刪除到期時間 ${rocDateTimeText(link.expiresAt)} 的上傳連結`" :disabled="busy" @click="remove(link)">刪除</button>
          </div>
        </li>
      </ul>
      <small>刪除後連結立刻失效，已上傳的照片保留。</small>
    </section>
  </EditorDialog>
</template>
