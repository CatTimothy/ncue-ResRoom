/** 擴充功能的基本資料，見 ../announcements/meta.js */
export default {
  key: 'DOCUMENTS',
  label: '文件下載',
  description: '上傳申請表等文件，依分類列出供訪客下載。',
  path: '/documents',
  order: 30,
  system: true,
  permissions: { MANAGE_DOCUMENTS: '文件' },
  // 內文的 PDF、Word 預覽（./preview.js）；網站在 <html> 加上 data-documents-preview 等屬性，樣式依此調整
  settings: {
    preview: {
      type: 'toggle',
      label: '預覽功能',
      description: '內文的 PDF、Word 文件顯示預覽，訪客可以自己展開或收起。關閉時只顯示下載連結。',
      default: true,
      attribute: true,
    },
    previewHeight: {
      type: 'select',
      label: '預覽高度',
      description: '內文的文件預覽框的高度。',
      default: 'normal',
      options: { short: '較矮', normal: '標準', tall: '較高' },
      attribute: true,
    },
  },
};
