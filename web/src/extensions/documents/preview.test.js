import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPdfPreviewUrl, isPdfUrl } from './pdf.js';

test('只有網站上傳的 PDF 會預覽', () => {
  const pdf = '/files/0e2a6c1e-1111-4222-8333-444455556666.pdf';
  assert.ok(isPdfUrl(pdf));
  assert.ok(isPdfPreviewUrl(`${pdf}?inline`));
  for (const url of ['/files/0e2a6c1e-1111-4222-8333-444455556666.docx', 'https://x.example/a.pdf', '/files/a.pdf', null]) {
    assert.ok(!isPdfUrl(url));
  }
});
