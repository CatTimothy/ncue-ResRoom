import { ref, watch } from 'vue';

// 相簿照片的顯示方式，訪客自己選，記在瀏覽器裡；同一頁的所有相簿一起切換
const STORAGE_KEY = 'photo-view';

/** 可以選的顯示方式，依按鈕的順序 */
export const PHOTO_VIEWS = [
  { key: 'large', label: '大圖' },
  { key: 'small', label: '小圖' },
  { key: 'list', label: '列表' },
];

function stored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return PHOTO_VIEWS.some((view) => view.key === value) ? value : 'large';
  } catch {
    return 'large'; // 瀏覽器不允許使用 localStorage
  }
}

export const photoView = ref(stored());

watch(photoView, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // 記不住也沒關係，這次瀏覽仍然有效
  }
});
