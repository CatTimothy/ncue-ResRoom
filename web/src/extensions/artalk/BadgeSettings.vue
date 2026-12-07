<script setup>
import { onMounted, ref } from 'vue';
import { can, fetchUsers } from '../../lib/api.js';
import { extensionSettings } from '../../lib/siteConfig.js';
import { fetchArtalkBadges, setArtalkBadge } from './api.js';

// 擴充功能設定視窗裡的「各帳號的徽章」（index.js 的 settingsPanel）：每個帳號可以有自己的徽章，留空時用上面的預設徽章。
// 每一列各自儲存，和視窗的「儲存」無關
const rows = ref(null); // [{ username, label, isAdmin, name, color, saved: { name, color } }]
const busy = ref('');
const message = ref('');
const error = ref('');

/** 留空時會用的預設徽章，顯示在欄位裡當提示 */
function defaultBadge(row) {
  const settings = extensionSettings('ARTALK');
  return (row.isAdmin ? settings.adminBadge : settings.userBadge) || '不更改';
}

onMounted(async () => {
  if (!can('MANAGE_USERS')) return;
  try {
    const [users, badges] = await Promise.all([fetchUsers(), fetchArtalkBadges()]);
    const own = new Map(badges.map((badge) => [badge.username, badge]));
    const color = extensionSettings('ARTALK').badgeColor;
    rows.value = users.map((user) => {
      const badge = own.get(user.username) ?? { name: '', color };
      return {
        username: user.username,
        label: user.displayName ? `${user.displayName}（${user.username}）` : user.username,
        email: user.email,
        isAdmin: user.permissions.includes('MANAGE_SITE_CONFIG'),
        name: badge.name,
        color: badge.color,
        saved: { name: badge.name, color: badge.color },
      };
    });
  } catch (reason) {
    error.value = reason.message;
  }
});

const isChanged = (row) => row.name.trim() !== row.saved.name || (row.name.trim() && row.color !== row.saved.color);

async function save(row) {
  busy.value = row.username;
  message.value = '';
  error.value = '';
  try {
    const note = await setArtalkBadge(row.username, row.name, row.color);
    row.name = row.name.trim();
    row.saved = { name: row.name, color: row.color };
    message.value = `${row.label} 的徽章${row.name ? `已改成「${row.name}」` : '已改回預設'}。${note}`;
  } catch (reason) {
    error.value = reason.message;
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <section class="artalk-badges" aria-labelledby="artalk-badges-title">
    <h3 id="artalk-badges-title">各帳號的徽章</h3>
    <p v-if="!can('MANAGE_USERS')"><small>需要「帳號管理」權限才能設定各帳號的徽章。</small></p>
    <template v-else>
      <small>每個帳號可以有自己的徽章，留空時用上面的預設徽章。每一列按「套用」各自儲存，不用按視窗的「儲存」。</small>
      <p v-if="!rows && !error" class="loading">載入中…</p>
      <ul v-if="rows" class="artalk-badges__list">
        <li v-for="row in rows" :key="row.username">
          <span class="artalk-badges__user">
            {{ row.label }}
            <small v-if="!row.email">（沒有 Email，不會同步）</small>
          </span>
          <input
            v-model="row.name"
            maxlength="20"
            :placeholder="defaultBadge(row)"
            :aria-label="`${row.label} 的徽章文字`"
            :disabled="busy === row.username"
          />
          <input v-model="row.color" type="color" :aria-label="`${row.label} 的徽章顏色`" :disabled="busy === row.username || !row.name.trim()" />
          <button
            type="button"
            class="button button--small button--quiet"
            :disabled="busy !== '' || !isChanged(row)"
            @click="save(row)"
          >{{ busy === row.username ? '處理中…' : '套用' }}</button>
        </li>
      </ul>
      <p v-if="message" role="status" class="notice">{{ message }}</p>
      <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
    </template>
  </section>
</template>
