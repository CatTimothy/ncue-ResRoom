import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embedFromInput } from './embed.js';

test('YouTube 影片網址換成嵌入網址', () => {
  for (const input of ['https://www.youtube.com/watch?v=abc_1-x&t=30s', 'https://youtu.be/abc_1-x?t=30', 'https://youtube.com/shorts/abc_1-x?start=30']) {
    assert.equal(embedFromInput(input).src, 'https://www.youtube.com/embed/abc_1-x?start=30');
  }
});

test('貼上嵌入程式碼時保留網址與標題', () => {
  const embed = embedFromInput('<iframe src="https://www.google.com/maps/embed?pb=1&amp;x=2" title="校園" width="600"></iframe>');
  assert.equal(embed.src, 'https://www.google.com/maps/embed?pb=1&x=2');
  assert.equal(embed.title, '校園');
});

test('其他網站不能嵌入', () => {
  for (const input of ['https://evil.example/x', '<iframe src="https://www.google.com/search?q=1"></iframe>', 'not a url']) {
    assert.throws(() => embedFromInput(input));
  }
});
