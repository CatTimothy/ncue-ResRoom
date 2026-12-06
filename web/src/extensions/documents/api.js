// 擴充功能的 GraphQL 請求；共用的 query、mutate 等在 ../../lib/api.js
import { deleter, mutate, publish, query, sendFile } from '../../lib/api.js';

// 文件
export const fetchDocuments = (limit, offset = 0) => query(
  `query ($limit: Int, $offset: Int) {
    documents(limit: $limit, offset: $offset) { id title category url filename size }
  }`,
  { limit, offset },
);

const sendDocument = ({ file, title, category }) => sendFile(
  'mutation ($file: File!, $title: String!, $category: String) { uploadDocument(file: $file, title: $title, category: $category) { id title url } }',
  { title, category },
  file,
);

/**
 * 依序上傳多份，一份失敗不影響其他份；回傳每份的結果（同 Promise.allSettled）。
 * 登入過期時後面的就不用試了。全部完成後只更新一次畫面。
 */
export async function uploadDocuments(documents) {
  const results = [];
  for (const document of documents) {
    try {
      results.push({ status: 'fulfilled', value: await sendDocument(document) });
    } catch (reason) {
      results.push({ status: 'rejected', reason });
      if (reason.expired) return results;
    }
  }
  if (results.some((result) => result.status === 'fulfilled')) publish('文件已上傳');
  return results;
}

export const updateDocument = ({ id, title, category }) => mutate(
  'mutation ($id: ID!, $title: String!, $category: String) { updateDocument(id: $id, title: $title, category: $category) { id } }',
  { id, title, category },
  '文件已儲存',
);

export const deleteDocument = deleter('deleteDocument', '文件已刪除');

/** 多選操作：回傳實際處理的份數 */
export const setDocumentsCategory = (ids, category) => mutate(
  'mutation ($ids: [ID!]!, $category: String) { setDocumentsCategory(ids: $ids, category: $category) }',
  { ids, category },
  `已變更 ${ids.length} 份文件的分類`,
);

export const deleteDocuments = (ids) => mutate(
  'mutation ($ids: [ID!]!) { deleteDocuments(ids: $ids) }',
  { ids },
  `已刪除 ${ids.length} 份文件`,
);
