<script setup>
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import { previewUrl } from './preview.js';

const props = defineProps(nodeViewProps);
const toggle = () => props.updateAttributes({ preview: !props.node.attrs.preview });
</script>

<template>
  <!-- 網站上訪客也能自己展開或收起；這裡設定的是預設要不要展開 -->
  <NodeViewWrapper class="doc-preview" contenteditable="false">
    <div class="doc-preview__head">
      <strong>{{ node.attrs.name || '文件' }}</strong>
      <button
        type="button"
        class="rich-text__button rich-text__button--text"
        :aria-pressed="node.attrs.preview"
        :title="node.attrs.preview ? '網站上預設收起預覽' : '網站上預設展開預覽'"
        :disabled="!editor.isEditable"
        @click="toggle"
      >
        {{ node.attrs.preview ? '取消預覽' : '顯示預覽' }}
      </button>
    </div>
    <iframe v-if="node.attrs.preview" :src="previewUrl(node.attrs.href)" :title="node.attrs.name" loading="lazy"></iframe>
  </NodeViewWrapper>
</template>
