import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientIp, clientProto } from './client-ip.js';

const req = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });

test('without trusted proxies the connection address is used and forwarded headers are ignored', () => {
  assert.equal(clientIp(req('203.0.113.9', { 'x-forwarded-for': '6.6.6.6' })), '203.0.113.9');
  assert.equal(clientIp(req('::ffff:203.0.113.9')), '203.0.113.9');
  assert.equal(clientProto(req('1.1.1.1', { 'x-forwarded-proto': 'https' })), 'http');
});

test('a proxy header such as CF-Connecting-IP is used only behind trusted proxies, and only when it holds an IP', () => {
  // Cloudflare → nginx → 網站：X-Forwarded-For 是「訪客, Cloudflare」，CF-Connecting-IP 是訪客
  const behindCloudflare = req('127.0.0.1', { 'x-forwarded-for': '198.51.100.7, 172.70.1.2', 'cf-connecting-ip': '198.51.100.7' });
  assert.equal(clientIp(behindCloudflare, 1), '172.70.1.2'); // 只數一層會拿到 Cloudflare 的 IP
  assert.equal(clientIp(behindCloudflare, 2), '198.51.100.7');
  assert.equal(clientIp(behindCloudflare, 1, 'CF-Connecting-IP'), '198.51.100.7');
  assert.equal(clientIp(req('127.0.0.1', { 'cf-connecting-ip': '2001:db8::1' }), 1, 'CF-Connecting-IP'), '2001:db8::1');
  // 沒有可信任的代理時不採用；標頭不是 IP 時改數層數
  assert.equal(clientIp(req('203.0.113.9', { 'cf-connecting-ip': '6.6.6.6' }), 0, 'CF-Connecting-IP'), '203.0.113.9');
  assert.equal(clientIp(req('127.0.0.1', { 'cf-connecting-ip': '<script>', 'x-forwarded-for': '198.51.100.8' }), 1, 'CF-Connecting-IP'), '198.51.100.8');
});

test('with trusted proxies the address the nearest trusted proxy saw is used, not one the visitor made up', () => {
  // nginx（127.0.0.1）在前面：它把訪客的位址加在最後面
  assert.equal(clientIp(req('127.0.0.1', { 'x-forwarded-for': '198.51.100.7' }), 1), '198.51.100.7');
  // 訪客自己送了假的 X-Forwarded-For，nginx 接在後面：取最後一個
  assert.equal(clientIp(req('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }), 1), '198.51.100.7');
  // CDN → nginx → 網站：兩層
  assert.equal(clientIp(req('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7, 192.0.2.10' }), 2), '198.51.100.7');
  // 標頭比設定的層數少時，取最遠的
  assert.equal(clientIp(req('127.0.0.1', {}), 1), '127.0.0.1');
  assert.equal(clientProto(req('127.0.0.1', { 'x-forwarded-proto': 'https' }), 1), 'https');
});
