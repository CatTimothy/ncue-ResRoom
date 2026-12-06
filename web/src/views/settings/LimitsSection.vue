<script setup>
import { DEFAULT_LIMITS, LIMIT_GROUPS, LIMITS, UNLIMITED } from '../../shared/limits.js';

/** 整份網站設定，由 SiteSettings.vue 載入與儲存；這裡只編輯 form.limits */
const form = defineModel({ type: Object, required: true });

const groups = LIMIT_GROUPS.map((group) => ({
  ...group,
  items: Object.entries(LIMITS).filter(([, limit]) => limit.group === group.key),
}));

/** 「不限」勾選時存 0；取消時回到預設值 */
function setUnlimited(key, on) {
  form.value.limits[key] = on ? UNLIMITED : LIMITS[key].default;
}

/** 全部換回預設值；按「儲存」後才生效 */
function resetDefaults() {
  form.value.limits = { ...DEFAULT_LIMITS };
}
</script>

<template>
  <div class="settings-group">
    <small>每項都有允許的範圍，括號裡是預設值。儲存後立刻生效。只屬於某項功能的數值（例如文件、分享上傳連結）在「擴充功能」各自的設定裡。</small>
    <div>
      <button type="button" class="button button--small button--quiet" @click="resetDefaults">全部回復預設值</button>
    </div>
    <fieldset v-for="group in groups" :key="group.key" class="settings-group">
      <legend>{{ group.label }}</legend>
      <div class="field-row">
        <label v-for="[key, limit] in group.items" :key="key" class="field">
          <span>{{ limit.label }}{{ limit.unit ? `（${limit.unit}）` : '' }}</span>
          <input
            v-if="form.limits[key] !== UNLIMITED"
            v-model.number="form.limits[key]"
            type="number"
            :min="limit.min"
            :max="limit.max"
            step="1"
            required
          />
          <span v-else>不限大小</span>
          <small>{{ limit.min }} 到 {{ limit.max }}（預設 {{ limit.default }}）。{{ limit.hint }}</small>
        </label>
        <template v-for="[key, limit] in group.items" :key="`${key}-unlimited`">
          <label v-if="limit.unlimited" class="document-check">
            <input type="checkbox" :checked="form.limits[key] === UNLIMITED" @change="setUnlimited(key, $event.target.checked)" />
            「{{ limit.label }}」不限
          </label>
        </template>
      </div>
    </fieldset>
  </div>
</template>
