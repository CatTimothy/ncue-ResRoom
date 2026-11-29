import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPreviewable, isPreviewUrl } from './preview.js';

test('只有網站上傳的 PDF 與 Word 文件會預覽', () => {
  const id = '0e2a6c1e-1111-4222-8333-444455556666';
  for (const ext of ['pdf', 'doc', 'docx']) {
    assert.ok(isPreviewable(`/files/${id}.${ext}`));
    assert.ok(isPreviewUrl(`/files/${id}.${ext}?inline`));
  }
  for (const url of [`/files/${id}.xlsx`, 'https://x.example/a.pdf', '/files/a.pdf', null]) {
    assert.ok(!isPreviewable(url));
  }
});
