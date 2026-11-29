<script setup>
// HTML 格式的頁面：放在 iframe 裡，頁面自己的樣式不會影響網站，網站的樣式也不會影響它。
// sandbox 不含 allow-scripts，內容裡的程式碼不會執行；所以可以加 allow-same-origin，讓網站量高度、處理連結
import { onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

const props = defineProps({
  /** 整份網頁或一段 HTML */
  html: { type: String, required: true },
  title: { type: String, default: '頁面內容' },
});

const router = useRouter();
const frame = ref(null);
const height = ref(240);
let observer = null;

// 字型和文字顏色跟著網站；連結預設開新分頁（站內連結見 onClick）。
// 放在內容前面就好：瀏覽器會把它們歸進 <head>，內容自己的 <html>、<head> 也會合併進來
const { fontFamily, color } = getComputedStyle(document.body);
const HEAD = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>:root{color-scheme:light dark}body{margin:0;font-family:${fontFamily.replace(/[<"]/g, '')};color:${color};line-height:1.8;overflow-wrap:anywhere}img,video,iframe{max-width:100%}</style>`;

// 編輯時每打一個字都重新載入會閃爍，停下來才更新
const srcdoc = ref(HEAD + props.html);
let timer = 0;
watch(() => props.html, (html) => {
  clearTimeout(timer);
  timer = setTimeout(() => { srcdoc.value = HEAD + html; }, 400);
});

/** 站內連結用網站的路由換頁；頁內的 # 連結捲到該處；其他連結開新分頁 */
function onClick(event) {
  const link = event.target.closest?.('a[href]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const href = link.getAttribute('href');
  if (href.startsWith('#')) {
    event.preventDefault();
    link.ownerDocument.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ behavior: 'smooth' });
    return;
  }
  const url = new URL(link.href, window.location.href);
  if (url.origin === window.location.origin && !url.pathname.startsWith('/files/')) {
    event.preventDefault();
    router.push(url.pathname + url.search + url.hash);
  }
}

/** 內容載入後量高度（<html> 本身的高度；scrollHeight 至少是 iframe 的高度，內容變短時不會縮回來），之後內容大小改變也跟著調整 */
function onLoad() {
  observer?.disconnect();
  const doc = frame.value?.contentDocument;
  if (!doc) return;
  const measure = () => {
    height.value = Math.ceil(doc.documentElement.getBoundingClientRect().height) || 240;
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(doc.documentElement);
  doc.addEventListener('click', onClick);
}

onBeforeUnmount(() => {
  clearTimeout(timer);
  observer?.disconnect();
});
</script>

<template>
  <iframe
    ref="frame"
    class="html-frame"
    :srcdoc="srcdoc"
    :title="title"
    sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
    :style="{ height: `${height}px` }"
    @load="onLoad"
  ></iframe>
</template>
