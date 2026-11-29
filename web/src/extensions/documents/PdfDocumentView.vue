<script setup>
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import { pdfPreviewUrl } from './pdf.js';

const props = defineProps(nodeViewProps);
const toggle = () => props.updateAttributes({ preview: !props.node.attrs.preview });
</script>

<template>
  <NodeViewWrapper class="pdf-embed" contenteditable="false">
    <div class="pdf-embed__head">
      <strong>{{ node.attrs.name || 'PDF' }}</strong>
      <button
        type="button"
        class="rich-text__button rich-text__button--text"
        :aria-pressed="node.attrs.preview"
        :disabled="!editor.isEditable"
        @click="toggle"
      >
        {{ node.attrs.preview ? '取消預覽' : '顯示預覽' }}
      </button>
    </div>
    <iframe v-if="node.attrs.preview" :src="pdfPreviewUrl(node.attrs.href)" :title="node.attrs.name" loading="lazy"></iframe>
  </NodeViewWrapper>
</template>
