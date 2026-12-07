// 網站設定「系統」的重新啟動（src/graphql/system.js）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gql, login, loginWith, post, start, USER } from './helpers.js';

const RESTART = 'mutation { restartSite }';
const INFO = '{ siteRestart { available method } }';

test('without a configured way to restart, the button is unavailable', async () => {
  assert.deepEqual((await gql(INFO)).data.siteRestart, { available: false, method: 'none' });
  assert.match((await gql(RESTART)).errors[0].message, /UPDATE_RESTART/);
});

test('restarting runs the configured restart after answering, and needs MANAGE_SITE_CONFIG', async (t) => {
  let runs = 0;
  const site = await start({ restart: { method: 'command', run: () => { runs += 1; } } });
  t.after(() => site.stop());
  const admin = (await login(USER.username, USER.password, site.base)).headers;
  const ask = async (query, headers) => (await post(site.base, query, {}, headers)).json();

  assert.deepEqual((await ask(INFO, admin)).data.siteRestart, { available: true, method: 'command' });
  assert.equal((await ask(RESTART, {})).errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.equal((await ask(RESTART, admin)).data.restartSite, true);
  assert.equal(runs, 0); // 回應送出後才重新啟動
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  assert.equal(runs, 1);
});

test('only accounts with MANAGE_SITE_CONFIG can see or use the restart', async () => {
  const editor = await loginWith('restart.editor', ['MANAGE_PAGES']);
  assert.equal((await gql(INFO, {}, editor)).errors[0].extensions.code, 'FORBIDDEN');
  assert.equal((await gql(RESTART, {}, editor)).errors[0].extensions.code, 'FORBIDDEN');
});
