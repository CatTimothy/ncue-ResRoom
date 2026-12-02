<script setup>
import ImageField from '../../components/ImageField.vue';
import { DEFAULT_IMAGES } from '../../lib/siteConfig.js';

defineEmits(['error']);
/** 整份網站設定，由 SiteSettings.vue 載入與儲存 */
const form = defineModel({ type: Object, required: true });
</script>

<template>
  <div class="settings-group">
    <div class="field-row">
      <label class="field">
        <span>標題上方的文字（選填）</span>
        <input v-model="form.heroPrefix" maxlength="50" />
      </label>
      <label class="field">
        <span>標題</span>
        <input v-model="form.heroTitle" required maxlength="50" />
      </label>
    </div>
    <label class="field">
      <span>標題下方的文字（選填）</span>
      <input v-model="form.heroText" maxlength="200" />
    </label>
    <ImageField v-model="form.campusUrl" label="主視覺圖片" :fallback="DEFAULT_IMAGES.campusUrl" hint="建議用橫向的照片。" @error="$emit('error', $event)" />
    <label class="field">
      <span>主視覺圖片的說明</span>
      <input v-model="form.campusAlt" required maxlength="200" />
      <small>給看不到圖片的人，例如使用螢幕報讀軟體的訪客。</small>
    </label>
  </div>
</template>
