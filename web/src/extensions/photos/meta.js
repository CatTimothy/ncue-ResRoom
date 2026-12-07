/** 擴充功能的基本資料，見 ../announcements/meta.js */
export default {
  key: 'PHOTOS',
  label: '活動剪影',
  description: '以相簿整理活動照片，首頁顯示最新的相簿。',
  path: '/photos',
  order: 20,
  system: true,
  permissions: { MANAGE_ALBUMS: '相簿與照片' },
  settings: {
    homeAlbums: { group: '首頁與活動剪影', type: 'number', label: '首頁顯示的相簿數', description: '', unit: '本', default: 6, min: 1, max: 24 },
    albumSectionPhotos: {
      type: 'number', label: '相簿清單每本先顯示的照片數', description: '活動剪影頁每本相簿先顯示的張數，其餘在單本相簿頁。', unit: '張', default: 24, min: 4, max: 100,
    },
    // 分享上傳連結（src/extensions/photos/upload-links.js）
    linkMaxDays: { group: '分享上傳連結', type: 'number', label: '上傳連結的有效天數上限', description: '建立連結時最多可以設定幾天。', unit: '天', default: 365, min: 1, max: 365 },
    linkDefaultDays: {
      type: 'number', label: '上傳連結的預設有效天數', description: '不能超過有效天數上限。', unit: '天', default: 7, min: 1, max: 365, atMost: 'linkMaxDays',
    },
    linkMaxUploads: { type: 'number', label: '上傳連結的張數上限', description: '一個連結最多可以設定上傳幾張。', unit: '張', default: 1000, min: 1, max: 10000 },
    linkDefaultUploads: {
      type: 'number', label: '上傳連結的預設張數', description: '不能超過張數上限。', unit: '張', default: 100, min: 1, max: 10000, atMost: 'linkMaxUploads',
    },
    linkMaxFileMb: {
      type: 'number',
      label: '上傳連結每張照片的大小上限',
      description: '用上傳連結上傳時，每張照片的大小上限。有帳號的人上傳時依網站限制的「每個檔案的大小上限」。',
      unit: 'MB',
      default: 100,
      min: 1,
      max: 2048,
      unlimited: true,
    },
  },
};
