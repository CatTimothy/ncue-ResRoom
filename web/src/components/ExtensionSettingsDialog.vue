<script setup>
import { ref } from 'vue';
import EditorDialog from './EditorDialog.vue';
import { useEditor } from '../composables/useEditor.js';
import { extensionMeta } from '../extensions/meta.js';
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
        <span>{{ setting.label }}</span>
        <select v-if="setting.type === 'select'" v-model="form.values[name]">
          <option v-for="(optionLabel, value) in setting.options" :key="value" :value="value">{{ optionLabel }}</option>
        </select>
        <input v-else v-model.number="form.values[name]" type="number" required :min="setting.min" :max="setting.max" />
      </label>
      <small v-if="setting.description">{{ setting.description }}</small>
    </div>
  </EditorDialog>
</template>
