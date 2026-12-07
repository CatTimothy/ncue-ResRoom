// 網站設定的子頁面，依畫面上的順序。新增一類設定時，加一個元件並列在這裡，選單與網址會自動出現
import CrawlersSection from './CrawlersSection.vue';
import DataSection from './DataSection.vue';
import ExtensionsSection from './ExtensionsSection.vue';
import FooterSection from './FooterSection.vue';
import GeneralSection from './GeneralSection.vue';
import HomeSection from './HomeSection.vue';
import LimitsSection from './LimitsSection.vue';
import PhotosSection from './PhotosSection.vue';
import SystemSection from './SystemSection.vue';
import ThemeSection from './ThemeSection.vue';

/** path 接在 /settings 後面；standalone 的子頁面不屬於設定表單，沒有儲存按鈕 */
const SECTIONS = [
  { path: '', label: '網站', component: GeneralSection },
  { path: 'home', label: '首頁', component: HomeSection },
  { path: 'footer', label: '頁尾', component: FooterSection },
  { path: 'theme', label: '主題', component: ThemeSection },
  { path: 'photos', label: '照片', component: PhotosSection },
  { path: 'limits', label: '網站限制', component: LimitsSection },
  { path: 'extensions', label: '擴充功能', component: ExtensionsSection, standalone: true },
  { path: 'crawlers', label: '搜尋引擎與 AI', component: CrawlersSection },
  { path: 'data', label: '網站資料', component: DataSection, standalone: true },
  { path: 'system', label: '系統', component: SystemSection, standalone: true },
];

/** 選單的連結 */
export const SETTINGS_LINKS = SECTIONS.map(({ path, label }) => ({ to: path ? `/settings/${path}` : '/settings', label }));

/** /settings 底下的路由 */
export const settingsRoutes = SECTIONS.map(({ path, label, component, standalone = false }) => ({
  path, component, meta: { title: `網站設定：${label}`, label, standalone },
}));
