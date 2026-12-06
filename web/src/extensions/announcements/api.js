// 擴充功能的 GraphQL 請求；共用的 query、mutate 等在 ../../lib/api.js
import { deleter, mutate, query, searchList } from '../../lib/api.js';

// 公告
const ANNOUNCEMENT_FIELDS = 'id title createdAt modifiedAt publishedAt';
const announcementWith = (extra) => (id) => query(
  `query ($id: ID!) { announcement(id: $id) { ${ANNOUNCEMENT_FIELDS} ${extra} } }`,
  { id },
);

export const fetchAnnouncements = searchList('announcements', ANNOUNCEMENT_FIELDS);
const ANNOUNCEMENT_INFO = 'unit deadline contactPerson extension';
export const fetchAnnouncement = announcementWith(`html ${ANNOUNCEMENT_INFO}`);
/** 編輯時才需要 Markdown 原文 */
export const fetchAnnouncementSource = announcementWith(`content ${ANNOUNCEMENT_INFO}`);

export const saveAnnouncement = ({ id = null, title, content, publishedAt, unit, deadline, contactPerson, extension }) => mutate(
  `mutation ($id: ID, $title: String!, $content: String!, $publishedAt: String, $unit: String, $deadline: String, $contactPerson: String, $extension: String) {
    saveAnnouncement(id: $id, title: $title, content: $content, publishedAt: $publishedAt, unit: $unit, deadline: $deadline, contactPerson: $contactPerson, extension: $extension) { id }
  }`,
  { id, title, content, publishedAt, unit, deadline, contactPerson, extension },
  id ? '公告已儲存' : '公告已新增',
);

export const deleteAnnouncement = deleter('deleteAnnouncement', '公告已刪除');

/** 不算內容修改，所以不清除快取；回傳目前的瀏覽人次 */
export const recordAnnouncementView = (id) => query('mutation ($id: ID!) { recordAnnouncementView(id: $id) }', { id });
