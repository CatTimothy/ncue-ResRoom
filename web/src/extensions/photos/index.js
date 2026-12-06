// 活動剪影（系統擴充功能）的網站部分：網址與首頁區塊
import Album from './Album.vue';
import Albums from './Albums.vue';
import HomeSection from './HomeSection.vue';
import meta from './meta.js';
import UploadByLink from './UploadByLink.vue';
import './style.css'; // 這個擴充功能自己的樣式

export default {
  ...meta,
  routes: [
    { path: meta.path, component: Albums, meta: { contentType: 'albumList' } },
    { path: `${meta.path}/upload/:token`, component: UploadByLink, props: true, meta: { title: '上傳照片' } },
    { path: `${meta.path}/:id`, component: Album, props: true, meta: { contentType: 'album' } },
  ],
  home: HomeSection,
  footer: null,
};
