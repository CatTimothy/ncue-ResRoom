<script setup>
import { THEME_COLORS } from '../../lib/theme.js';
import { DEFAULT_COLORS, THEMES } from './themes.js';

/** 整份網站設定，由 SiteSettings.vue 載入與儲存 */
const form = defineModel({ type: Object, required: true });
</script>

<template>
  <div class="settings-group">
    <label class="field">
      <span>預設主題</span>
      <select v-model="form.defaultTheme">
        <option value="SYSTEM">依訪客裝置的設定</option>
        <option value="LIGHT">淺色</option>
        <option value="DARK">深色</option>
      </select>
      <small>訪客按頁首右上角的月亮／太陽圖示切換後，會改用自己的選擇。</small>
    </label>
    <div class="field-row">
      <div v-for="(theme, field) in THEMES" :key="field" class="field">
        <span>{{ theme.label }}</span>
        <label v-for="(label, key) in THEME_COLORS" :key="key" class="color-field">
          <input v-model="form[field][key]" type="color" />
          {{ label }}
        </label>
        <div>
          <button type="button" class="button button--small button--quiet" @click="form[field] = { ...DEFAULT_COLORS[field] }">還原內建顏色</button>
        </div>
      </div>
    </div>
  </div>
</template>
