import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { app, gql, upload, uploadJson, uploadsCount, UPLOAD_DOCUMENT } from '../../../test/helpers.js';

test('documents download with their original name', async () => {
  const { data } = await uploadJson(UPLOAD_DOCUMENT, { title: '申請表', category: '111-1' }, 'hello', '伴讀 申請表.odt');
  const doc = data.uploadDocument;
  assert.equal(doc.size, 5);

  const served = await fetch(app.base + doc.url);
  assert.equal(served.headers.get('content-type'), 'application/octet-stream');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    served.headers.get('content-disposition'),
    `attachment; filename*=UTF-8''${encodeURIComponent('伴讀 申請表.odt')}`,
  );

  // ?inline 只讓 PDF 與 Word 在瀏覽器裡開啟，其他文件仍然下載（Word 的結果依有沒有安裝 LibreOffice 而不同，這裡不測）
  assert.equal((await fetch(`${app.base}${doc.url}?inline`)).headers.get('content-type'), 'application/octet-stream');
  const pdf = (await uploadJson(UPLOAD_DOCUMENT, { title: '簡章' }, '%PDF-1.4', '簡章.pdf')).data.uploadDocument;
  const inline = await fetch(`${app.base}${pdf.url}?inline`);
  assert.equal(inline.headers.get('content-type'), 'application/pdf');
  assert.match(inline.headers.get('content-disposition'), /^inline;/);
  assert.match(inline.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.equal((await fetch(app.base + pdf.url)).headers.get('content-type'), 'application/octet-stream');
  await gql('mutation ($id: ID!) { deleteDocument(id: $id) }', { id: pdf.id });

  const count = uploadsCount();
  const bad = await uploadJson(UPLOAD_DOCUMENT, { title: 'x' }, 'x', 'a.exe');
  assert.match(bad.errors[0].message, /不支援/);
  assert.equal(uploadsCount(), count);

  await gql('mutation ($id: ID!) { deleteDocument(id: $id) }', { id: doc.id });
  assert.equal((await fetch(app.base + doc.url)).status, 404);
});

test('documents can be edited', async () => {
  const doc = (await uploadJson(UPLOAD_DOCUMENT, { title: '舊標題' }, 'x', 'a.pdf')).data.uploadDocument;
  const UPDATE = 'mutation ($id: ID!, $title: String!, $category: String) { updateDocument(id: $id, title: $title, category: $category) { title category } }';
  assert.deepEqual((await gql(UPDATE, { id: doc.id, title: ' 新標題 ', category: '112' })).data.updateDocument, { title: '新標題', category: '112' });
  assert.match((await gql(UPDATE, { id: '99999', title: 'x' })).errors[0].message, /找不到/);
  await gql(`mutation { deleteDocument(id: ${doc.id}) }`);
});

test('documents can be recategorized and deleted in bulk', async () => {
  const upload = async (name) => (await uploadJson(UPLOAD_DOCUMENT, { title: name }, name, `${name}.pdf`)).data.uploadDocument;
  const docs = [await upload('a'), await upload('b'), await upload('c')];
  const ids = docs.map((doc) => doc.id);
  const before = uploadsCount();

  const SET = 'mutation ($ids: [ID!]!, $category: String) { setDocumentsCategory(ids: $ids, category: $category) }';
  assert.equal((await gql(SET, { ids: [ids[0], ids[1], '99999'], category: ' 115學年度第一學期 ' })).data.setDocumentsCategory, 2);
  const categories = async () => Object.fromEntries((await gql('{ documents(limit: 100) { id category } }')).data.documents
    .filter((doc) => ids.includes(doc.id)).map((doc) => [doc.id, doc.category]));
  assert.deepEqual(await categories(), { [ids[0]]: '115學年度第一學期', [ids[1]]: '115學年度第一學期', [ids[2]]: null });
  assert.equal((await gql(SET, { ids: [ids[0]], category: null })).data.setDocumentsCategory, 1);
  assert.equal((await categories())[ids[0]], null);
  assert.match((await gql(SET, { ids, category: 'x'.repeat(101) })).errors[0].message, /category/);
  assert.match((await gql(SET, { ids: ['abc'] })).errors[0].message, /資料格式/);

  const DELETE = 'mutation ($ids: [ID!]!) { deleteDocuments(ids: $ids) }';
  assert.equal((await gql(DELETE, { ids: [] })).data.deleteDocuments, 0);
  assert.equal((await gql(DELETE, { ids: [ids[0], ids[1], '99999'] })).data.deleteDocuments, 2);
  assert.equal(uploadsCount(), before - 2);
  assert.deepEqual(Object.keys(await categories()), [ids[2]]);
  await gql(DELETE, { ids: [ids[2]] });
});
