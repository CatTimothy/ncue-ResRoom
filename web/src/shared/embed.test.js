import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embedFromInput } from './embed.js';

test('YouTube 影片網址換成嵌入網址', () => {
  for (const input of ['https://www.youtube.com/watch?v=abc_1-x&t=30s', 'https://youtu.be/abc_1-x?t=30', 'https://youtube.com/shorts/abc_1-x?start=30']) {
    assert.equal(embedFromInput(input, { videoOnly: true }).src, 'https://www.youtube.com/embed/abc_1-x?start=30');
  }
});

test('影片只接受 YouTube', () => {
  assert.throws(() => embedFromInput('https://example.com/video', { videoOnly: true }), /YouTube/);
});

test('貼上嵌入程式碼時保留網址、標題與屬性', () => {
  const embed = embedFromInput('<iframe src="https://www.google.com/maps/embed?pb=1&amp;x=2" title="校園" width="600" allow="fullscreen"></iframe>');
  assert.equal(embed.src, 'https://www.google.com/maps/embed?pb=1&x=2');
  assert.equal(embed.title, '校園');
  assert.equal(embed.allow, 'fullscreen');
  assert.equal(embed.allowfullscreen, false);
});

test('其他網站可以嵌入，但必須是 https', () => {
  assert.equal(embedFromInput('https://forms.example/x').title, 'forms.example');
  for (const input of ['http://example.com/x', 'javascript:alert(1)', '<iframe src="/files/a.pdf"></iframe>', 'not a url']) {
    assert.throws(() => embedFromInput(input));
  }
});
