import '@fontsource/huninn/400.css';
// 共用的樣式要在擴充功能的樣式（各自 index.js 載入的 style.css）之前
import './style.css';
import { createApp } from 'vue';
import { loadCurrentUser } from './lib/api.js';
import App from './App.vue';
import { router } from './router.js';
import './lib/theme.js';

loadCurrentUser();
createApp(App).use(router).mount('#app');
