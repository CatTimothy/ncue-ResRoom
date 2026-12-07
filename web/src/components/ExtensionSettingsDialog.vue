<script setup>
import { computed, ref, shallowRef } from 'vue';
import EditorDialog from './EditorDialog.vue';
import { useEditor } from '../composables/useEditor.js';
import { extensionMeta } from '../extensions/meta.js';
import { EXTENSIONS } from '../extensions/index.js';
import { isSettingShown, settingGroups, settingRange } from '../shared/extensionSettings.js';
import { saveExtensionSettings } from '../lib/api.js';
import { extensionSettings, extensionStates } from '../lib/siteConfig.js';

// 所有擴充功能共用一個視窗，欄位依 meta.js 的 settings 產生
// secret 的設定（例如密碼）不會傳到網站：欄位一開始是空的，留空表示不變更，勾選「清除」才會刪掉
const { dialog, form, changed, busy, error, show, run } = useEditor({ values: {}, clear: {} });
const extension = ref(null); // 基本資料（meta.js）
const secretsSet = ref([]); // 已經設定的 secret
let original = {};
/** 擴充功能自己的設定元件（web index.js 的 settingsPanel，選填），放在一般設定下方 */
const panel = shallowRef(null);

function open(key) {
  extension.value = extensionMeta(key);
  panel.value = EXTENSIONS.find((item) => item.key === key)?.settingsPanel ?? null;
  original = extensionSettings(key);
  secretsSet.value = extensionStates.value?.find((item) => item.key === key)?.secretsSet ?? [];
  show({ values: { ...original }, clear: {} });
}

/** 全部換回 meta.js 的預設值（已設定的 secret 會清除）；按「儲存」後才生效 */
function resetDefaults() {
  form.values = Object.fromEntries(Object.entries(extension.value.settings).map(([name, setting]) => [name, setting.default]));
  form.clear = Object.fromEntries(secretsSet.value.map((name) => [name, true]));
}

/** 有要顯示的項目的分區 */
const visibleGroups = computed(() => (extension.value ? settingGroups(extension.value) : [])
  .filter((group) => group.items.some(([, setting]) => isSettingShown(setting, form.values))));

/** secret 的欄位說明 */
const secretHint = (name) => (secretsSet.value.includes(name) ? '已設定；留空表示不變更。' : '尚未設定。');

/** 數值設定的「不限」：勾選時存 0，取消時回到預設值 */
function setUnlimited(name, on) {
  form.values[name] = on ? 0 : extension.value.settings[name].default;
}

/** 數值設定的說明：範圍與預設值 */
const numberHint = (setting) => `${settingRange(setting)}（預設 ${setting.default}）。`;

const submit = () => run(async () => {
  // 只儲存改過的項目，其他的繼續使用 meta.js 的預設值
  const changes = Object.fromEntries(Object.entries(form.values).filter(([name, value]) => (
    extension.value.settings[name].secret ? value !== '' : value !== original[name]
  )));
  for (const name of secretsSet.value) if (form.clear[name] && !changes[name]) changes[name] = '';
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
    <!-- 依 meta.js 的 group 分區；showWhen 不符合的項目不顯示，例如外部伺服器的欄位只在執行方式是外部時 -->
    <fieldset v-for="group in visibleGroups" :key="group.title" class="settings-section">
      <legend v-if="group.title">{{ group.title }}</legend>
      <template v-for="[name, setting] in group.items">
        <div v-if="isSettingShown(setting, form.values)" :key="name" class="field">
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
              v-else-if="setting.type === 'text' && setting.secret"
              v-model.trim="form.values[name]"
              type="password"
              autocomplete="off"
              :maxlength="setting.maxLength ?? 200"
              :placeholder="secretsSet.includes(name) ? '••••••••' : ''"
              :disabled="form.clear[name]"
            />
            <input v-else-if="setting.type === 'text' && setting.format === 'color'" v-model="form.values[name]" type="color" />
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
          <label v-if="setting.secret && secretsSet.includes(name)" class="document-check">
            <input v-model="form.clear[name]" type="checkbox" />
            清除
          </label>
          <small v-if="setting.description || setting.type === 'number' || setting.secret">{{ setting.type === 'number' ? numberHint(setting) : '' }}{{ setting.secret ? secretHint(name) : '' }}{{ setting.description }}</small>
        </div>
      </template>
    </fieldset>
    <div>
      <button type="button" class="button button--small button--quiet" @click="resetDefaults">全部回復預設值</button>
    </div>
    <component :is="panel" v-if="panel" />
  </EditorDialog>
</template>
