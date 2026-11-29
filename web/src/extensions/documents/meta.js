/** 擴充功能的基本資料，見 ../announcements/meta.js */
export default {
  key: 'DOCUMENTS',
  label: '文件下載',
  description: '上傳申請表等文件，依分類列出供訪客下載。',
  path: '/documents',
  order: 30,
  system: true,
  permissions: { MANAGE_DOCUMENTS: '文件' },
  // 內文的 PDF、Word 預覽（./preview.js）；網站在 <html> 加上 data-documents-preview-toggle 等屬性，樣式依此調整
  settings: {
    previewToggle: {
      label: '訪客可切換預覽',
      description: '內文的文件預覽可以由訪客自己展開或收起。關閉時依編輯時的設定固定顯示，設為不預覽的只顯示下載連結。',
      default: true,
    },
    previewHeight: {
      label: '預覽高度',
      description: '內文的文件預覽框的高度。',
      default: 'normal',
      options: { short: '較矮', normal: '標準', tall: '較高' },
    },
  },
};
