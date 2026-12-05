<script setup>
/** 整份網站設定，由 SiteSettings.vue 載入與儲存 */
const form = defineModel({ type: Object, required: true });
</script>

<template>
  <div class="settings-group">
    <div class="field">
      <label class="document-check">
        <input v-model="form.stripExif" type="checkbox" />
        上傳時自動移除 EXIF
      </label>
      <small>
        移除照片裡的拍攝地點、拍攝時間、裝置型號等資訊，避免公開下載時外流。JPEG、PNG、WebP 不會重新壓縮，畫質不變；
        DNG 只移除 GPS 位置與 XMP，保留處理 RAW 需要的相機參數。只影響開啟之後上傳的照片；
        轉成 JPG、PNG 下載時也不保留這些資訊。網頁上顯示的壓縮版本來就不含 EXIF。
      </small>
    </div>
  </div>
</template>
