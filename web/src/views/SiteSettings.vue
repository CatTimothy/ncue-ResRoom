<script setup>
import { watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import EditorForm from '../components/EditorForm.vue';
import { useEditor } from '../composables/useEditor.js';
import { useLeaveGuard } from '../composables/useEditMode.js';
import { can, currentUser, saveSiteSettings, userChecked } from '../lib/api.js';
import { siteConfig } from '../lib/siteConfig.js';
import { SETTINGS_LINKS } from './settings/index.js';
import { changedColors, withDefaultColors } from './settings/themes.js';

// 每類設定是一個子頁面（./settings/index.js），共用這一份表單
const route = useRoute();
const router = useRouter();
const { form, changed, busy, error, reset, markSaved, run } = useEditor({});
useLeaveGuard(changed);

function fill(config) {
  if (!config) return;
  reset({
    ...config,
    teachers: config.teachers.map((teacher) => ({ ...teacher })),
    limits: { ...config.limits },
    lightTheme: withDefaultColors('lightTheme', config.lightTheme),
    darkTheme: withDefaultColors('darkTheme', config.darkTheme),
  });
}

// 設定載入後填入表單；編輯中不被背景更新蓋掉
watch(siteConfig, (config) => {
  if (!changed.value) fill(config);
}, { immediate: true });

// 換到另一個子頁面時，放棄沒有儲存的修改（useLeaveGuard 已經確認過）
watch(() => route.path, () => {
  error.value = '';
  if (changed.value) fill(siteConfig.value);
});

const submit = () => run(async () => {
  await saveSiteSettings({
    ...form,
    lightTheme: changedColors('lightTheme', form.lightTheme),
    darkTheme: changedColors('darkTheme', form.darkTheme),
  });
  markSaved();
});
</script>

<template>
  <div class="page">
    <h1 class="stop">網站設定</h1>
    <p v-if="!userChecked || (currentUser && !form.siteTitle)" class="loading">載入中…</p>
    <p v-else-if="!can('MANAGE_SITE_CONFIG')">你沒有修改網站設定的權限。</p>

    <template v-else>
      <nav class="settings-nav" aria-label="網站設定的類別">
        <RouterLink v-for="link in SETTINGS_LINKS" :key="link.to" :to="link.to" active-class="" exact-active-class="is-current">{{ link.label }}</RouterLink>
      </nav>

      <RouterView v-slot="{ Component }">
        <component :is="Component" v-if="route.meta.standalone" />
        <EditorForm
          v-else
          class="form--page"
          heading="h2"
          :title="route.meta.label"
          submit-label="儲存"
          :busy="busy"
          :error="error"
          @submit="submit"
          @cancel="router.push('/')"
        >
          <component :is="Component" :model-value="form" @error="error = $event" />
        </EditorForm>
      </RouterView>
    </template>
  </div>
</template>
