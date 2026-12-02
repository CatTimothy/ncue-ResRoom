<script setup>
import { AI_CRAWLERS } from '../../shared/aiCrawlers.js';

/** robots.txt 的 Content-Signal */
const SIGNALS = {
  signalSearch: { label: '搜尋', hint: '建立搜尋索引、顯示搜尋結果。' },
  signalAiInput: { label: 'AI 回答', hint: 'AI 回答問題時引用網站內容。' },
  signalAiTrain: { label: 'AI 訓練', hint: '用網站內容訓練或微調 AI 模型。' },
};

/** 整份網站設定，由 SiteSettings.vue 載入與儲存 */
const form = defineModel({ type: Object, required: true });
</script>

<template>
  <div class="settings-group">
    <div class="field-row">
      <label v-for="(signal, field) in SIGNALS" :key="field" class="field">
        <span>{{ signal.label }}</span>
        <select v-model="form[field]">
          <option value="YES">允許</option>
          <option value="NO">不允許</option>
          <option value="UNSET">不表態</option>
        </select>
        <small>{{ signal.hint }}</small>
      </label>
    </div>
    <small>寫在 <a href="/robots.txt" target="_blank" rel="noopener">robots.txt</a> 的 <a href="https://contentsignals.org/" target="_blank" rel="noopener">Content-Signal</a>。這是對內容用途的聲明，不會阻擋爬蟲讀取網站。</small>
    <div class="field">
      <label class="document-check">
        <input v-model="form.serveLlmsTxt" type="checkbox" />
        提供 llms.txt
      </label>
      <small>給 AI 工具讀取的網站摘要（/llms.txt）與全文（/llms-full.txt）。</small>
    </div>
    <div class="field">
      <label class="document-check">
        <input v-model="form.blockAiCrawlers" type="checkbox" />
        阻擋 AI 爬蟲
      </label>
      <small>在 robots.txt 要求這些爬蟲不要讀取網站：{{ AI_CRAWLERS.join('、') }}。是否遵守由爬蟲決定。</small>
    </div>
  </div>
</template>
