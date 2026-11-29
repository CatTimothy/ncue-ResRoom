<script setup>
// 文字編輯器的「嵌入 → 影片／其他」：貼上網址或嵌入程式碼，預覽後插入
import { computed, ref, useTemplateRef, watch } from 'vue';
import { embedFromInput } from '../shared/embed.js';
import EditorDialog from './EditorDialog.vue';

/** insert 的內容是編輯器的節點（JSON） */
const emit = defineEmits(['insert']);

const dialog = useTemplateRef('dialog');
const videoOnly = ref(true);
const input = ref('');
/** 預覽等輸入停下來才更新，不會每打一個字就載入一次網頁 */
const settled = ref('');
let timer = 0;
watch(input, (value) => {
  clearTimeout(timer);
  timer = setTimeout(() => { settled.value = value; }, 400);
});

/** 輸入 → { embed } 或 { problem } */
const read = (text) => {
  if (!text.trim()) return {};
  try {
    return { embed: embedFromInput(text, { videoOnly: videoOnly.value }) };
  } catch (failure) {
    return { problem: failure.message };
  }
};
const parsed = computed(() => read(input.value));
const preview = computed(() => read(settled.value).embed);

function insert() {
  emit('insert', { type: 'embed', attrs: parsed.value.embed });
  dialog.value.close();
}

defineExpose({
  /** kind：'video'（YouTube）或 'iframe'（其他網頁） */
  open(kind) {
    videoOnly.value = kind === 'video';
    input.value = '';
    settled.value = '';
    dialog.value.open();
  },
});
</script>

<template>
  <!-- 放在 body 底下：編輯器本身在表單裡，表單不能包表單 -->
  <Teleport to="body">
    <EditorDialog ref="dialog" :title="videoOnly ? '嵌入影片' : '嵌入其他網頁'" submit-label="插入" :disabled="!parsed.embed" @submit="insert">
      <label class="field">
        <span>{{ videoOnly ? 'YouTube 影片網址' : '網址或 <iframe> 嵌入程式碼' }}</span>
        <input v-if="videoOnly" v-model="input" type="url" placeholder="https://www.youtube.com/watch?v=…" autofocus />
        <textarea v-else v-model="input" class="html-input embed-dialog__code" rows="3" placeholder="<iframe src=&quot;https://…&quot;></iframe>" autofocus></textarea>
        <small v-if="!videoOnly">例如 Google 地圖「分享 → 嵌入地圖」、Google 表單「傳送 → &lt;&gt;」複製的程式碼。只能嵌入 https:// 開頭的網址。</small>
      </label>
      <p v-if="parsed.problem" class="notice notice--error">{{ parsed.problem }}</p>
      <div class="field">
        <span>預覽</span>
        <iframe
          v-if="preview"
          :key="preview.src"
          class="embed-dialog__preview"
          :src="preview.src"
          :title="preview.title"
          :allow="preview.allow ?? undefined"
          :allowfullscreen="preview.allowfullscreen || undefined"
        ></iframe>
        <p v-else class="embed-dialog__empty">貼上網址後會顯示在這裡。</p>
      </div>
    </EditorDialog>
  </Teleport>
</template>
