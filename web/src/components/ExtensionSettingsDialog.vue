<script setup>
import { ref } from 'vue';
import EditorDialog from './EditorDialog.vue';
import { useEditor } from '../composables/useEditor.js';
import { extensionMeta } from '../extensions/meta.js';
import { settingRange } from '../shared/extensionSettings.js';
import { saveExtensionSettings } from '../lib/api.js';
import { extensionSettings } from '../lib/siteConfig.js';

// 所有擴充功能共用一個視窗，欄位依 meta.js 的 settings 產生
const { dialog, form, changed, busy, error, show, run } = useEditor({ values: {} });
const extension = ref(null); // 基本資料（meta.js）
let original = {};

function open(key) {
  extension.value = extensionMeta(key);
  original = extensionSettings(key);
  show({ values: { ...original } });
}

/** 全部換回 meta.js 的預設值；按「儲存」後才生效 */
function resetDefaults() {
  form.values = Object.fromEntries(Object.entries(extension.value.settings).map(([name, setting]) => [name, setting.default]));
}

/** 數值設定的「不限」：勾選時存 0，取消時回到預設值 */
function setUnlimited(name, on) {
  form.values[name] = on ? 0 : extension.value.settings[name].default;
}

/** 數值設定的說明：範圍與預設值 */
const numberHint = (setting) => `${settingRange(setting)}（預設 ${setting.default}）。`;

const submit = () => run(async () => {
  // 只儲存改過的項目，其他的繼續使用 meta.js 的預設值
  const changes = Object.fromEntries(Object.entries(form.values).filter(([name, value]) => value !== original[name]));
  if (Object.keys(changes).length) await saveExtensionSettings(extension.value.key, changes, extension.value.label);
  dialog.value.close();
});

defineExpose({ open });
</script>

<template>
  <EditorDialog
    ref="dialog"
    :title="`${extension?.label ?? ''}的設定`"
    submit-label="儲存"
    :busy="busy"
    :dirty="changed"
    :error="error"
    @submit="submit"
  >
    <div v-for="(setting, name) in extension?.settings" :key="name" class="field">
      <label v-if="setting.type === 'toggle'" class="document-check">
        <input v-model="form.values[name]" type="checkbox" />
        {{ setting.label }}
      </label>
      <label v-else class="field">
        <span>{{ setting.label }}{{ setting.unit ? `（${setting.unit}）` : '' }}</span>
        <select v-if="setting.type === 'select'" v-model="form.values[name]">
          <option v-for="(optionLabel, value) in setting.options" :key="value" :value="value">{{ optionLabel }}</option>
        </select>
        <input
          v-else-if="setting.type === 'text'"
          v-model.trim="form.values[name]"
          :type="setting.format === 'url' ? 'url' : 'text'"
          :maxlength="setting.maxLength ?? 200"
          :placeholder="setting.format === 'url' ? 'https://' : ''"
        />
        <span v-else-if="setting.unlimited && form.values[name] === 0">不限</span>
        <input v-else v-model.number="form.values[name]" type="number" required :min="setting.min" :max="setting.max" step="1" />
      </label>
      <label v-if="setting.type === 'number' && setting.unlimited" class="document-check">
        <input type="checkbox" :checked="form.values[name] === 0" @change="setUnlimited(name, $event.target.checked)" />
        不限
      </label>
      <small v-if="setting.description || setting.type === 'number'">{{ setting.type === 'number' ? numberHint(setting) : '' }}{{ setting.description }}</small>
    </div>
    <div>
      <button type="button" class="button button--small button--quiet" @click="resetDefaults">全部回復預設值</button>
    </div>
  </EditorDialog>
</template>
