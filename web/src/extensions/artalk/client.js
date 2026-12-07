// 從 Artalk 伺服器載入它的前端（/dist/Artalk.js、/dist/Artalk.css），同一個伺服器只載入一次
const loading = new Map();

/** 伺服器網址去掉結尾的 / */
export const serverUrl = (server) => server.replace(/\/+$/, '');

/** 擴充功能設定 → 瀏覽器使用的 Artalk 網址：內建時是本站的 /artalk（src/extensions/artalk/proxy.js），外部時是設定的網址；沒有時是空字串 */
export const artalkServer = (settings) => (settings.mode === 'embedded' ? `${window.location.origin}/artalk` : serverUrl(settings.server));

function addStylesheet(href) {
  if (document.querySelector(`link[data-artalk="${CSS.escape(href)}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.artalk = href;
  document.head.append(link);
}

/** 回傳 Promise，完成時是 Artalk 的全域物件 */
export function loadArtalk(server) {
  const base = serverUrl(server);
  if (!loading.has(base)) {
    addStylesheet(`${base}/dist/Artalk.css`);
    loading.set(base, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `${base}/dist/Artalk.js`;
      script.async = true;
      script.onload = () => (window.Artalk ? resolve(window.Artalk) : reject(new Error('Artalk 沒有正確載入')));
      script.onerror = () => {
        loading.delete(base); // 下次再試
        script.remove();
        reject(new Error('無法連線到留言伺服器'));
      };
      document.head.append(script);
    }));
  }
  return loading.get(base);
}

/** HTML 轉成純文字；留言內容只當文字顯示，不放進頁面的 HTML */
export function plainText(markup) {
  return new DOMParser().parseFromString(String(markup ?? ''), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
}
