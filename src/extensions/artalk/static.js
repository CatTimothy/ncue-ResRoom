// 最新留言在沒有 JavaScript 時的頁面與靜態網站。留言由 Artalk 的程式在瀏覽器載入，所以這裡只有說明
import meta, { LATEST_TITLE } from '../../../web/src/extensions/artalk/meta.js';
import { html, listMeta, page } from '../../static-site/template.js';

export default {
  async load() {
    return {};
  },

  pages: (site) => [{
    ...page(meta.path, LATEST_TITLE, () => html`
  <div class="page">
    <h1 class="stop">${LATEST_TITLE}</h1>
    <p>留言需要啟用瀏覽器的 JavaScript 才能顯示。</p>
  </div>`),
    meta: listMeta(LATEST_TITLE, `${site.config.siteTitle}的${LATEST_TITLE}。`, null),
  }],
};
