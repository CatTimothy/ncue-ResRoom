<script setup>
import ImageField from '../../components/ImageField.vue';
import { DEFAULT_IMAGES } from '../../lib/siteConfig.js';

defineEmits(['error']);
/** 整份網站設定，由 SiteSettings.vue 載入與儲存 */
const form = defineModel({ type: Object, required: true });
</script>

<template>
  <div class="settings-group">
    <label class="field">
      <span>網站標題</span>
      <input v-model="form.siteTitle" required maxlength="100" />
      <small>顯示在瀏覽器分頁上，例如「最新消息｜{{ form.siteTitle }}」。</small>
    </label>
    <label class="field">
      <span>標誌旁的名稱（選填）</span>
      <input v-model="form.logoText" maxlength="50" />
    </label>
    <div class="field-row">
      <ImageField v-model="form.logoUrl" label="標誌" :fallback="DEFAULT_IMAGES.logoUrl" hint="顯示在頁首，高度約 44 像素；建議用透明背景的圖片。" @error="$emit('error', $event)" />
      <ImageField v-model="form.faviconUrl" label="網站圖示（favicon）" :fallback="DEFAULT_IMAGES.faviconUrl" hint="顯示在瀏覽器分頁上，建議用正方形的圖片。" @error="$emit('error', $event)" />
    </div>
  </div>
</template>
