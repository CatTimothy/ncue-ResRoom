<script setup>
// 文字編輯器的「文件 → 選擇已有的」與「嵌入 → 文件」：從已上傳的文件選一份，PDF、Word 可以先預覽
import { ref, useTemplateRef } from 'vue';
import EditorDialog from '../../components/EditorDialog.vue';
import { fetchDocuments } from '../../lib/api.js';
import { documentNode } from './DocumentPreview.js';
import { isPreviewable, previewUrl } from './preview.js';

/** insert 的內容是編輯器的節點（JSON） */
const emit = defineEmits(['insert']);

const dialog = useTemplateRef('dialog');
const documents = ref([]);
const selected = ref(null);
const preview = ref(true);
const loading = ref(false);
const error = ref('');

function insert() {
  emit('insert', documentNode(selected.value, preview.value));
  dialog.value.close();
}

defineExpose({
  async open() {
    selected.value = null;
    preview.value = true;
    error.value = '';
    dialog.value.open();
    loading.value = true;
    try {
      // API 單次最多 100 份；更早的文件可以到「文件下載」頁找到網址後用連結插入
      documents.value = await fetchDocuments(100);
    } catch (failure) {
      error.value = failure.message;
    } finally {
      loading.value = false;
    }
  },
});
</script>

<template>
  <!-- 放在 body 底下：編輯器本身在表單裡，表單不能包表單 -->
  <Teleport to="body">
    <EditorDialog ref="dialog" title="插入文件" submit-label="插入" :disabled="!selected" :error="error" @submit="insert">
      <label class="field">
        <span>選擇文件</span>
        <select v-model="selected" size="6">
          <option v-for="doc in documents" :key="doc.id" :value="doc">
            {{ doc.title }}{{ doc.category ? `（${doc.category}）` : '' }} — {{ doc.filename }}
          </option>
        </select>
        <small v-if="loading">載入中…</small>
        <small v-else-if="!documents.length">還沒有上傳任何文件，請用「文件 → 上傳」。</small>
      </label>
      <template v-if="selected">
        <label v-if="isPreviewable(selected.url)" class="document-check">
          <input v-model="preview" type="checkbox" />
          預設展開預覽（訪客也可以自己展開或收起）
        </label>
        <small v-else>這份文件不是 PDF 或 Word，無法預覽，會插入下載連結。</small>
        <iframe v-if="isPreviewable(selected.url) && preview" :key="selected.url" class="embed-dialog__preview embed-dialog__preview--pdf" :src="previewUrl(selected.url)" :title="selected.title"></iframe>
      </template>
    </EditorDialog>
  </Teleport>
</template>
