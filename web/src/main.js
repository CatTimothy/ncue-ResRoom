import '@fontsource/huninn/400.css';
import { createApp } from 'vue';
import { loadCurrentUser } from './lib/api.js';
import App from './App.vue';
import { router } from './router.js';
import './lib/theme.js';
import './style.css';

loadCurrentUser();
createApp(App).use(router).mount('#app');
