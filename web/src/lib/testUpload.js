// 測試用：把 fetch 換成假的上傳，記錄每次送出的變數。只給 *.test.js 使用，網站不會載入
import { afterEach } from 'node:test';

const realFetch = globalThis.fetch;
const realTimeout = globalThis.setTimeout;

afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realTimeout;
});

/** 記錄每次上傳；回傳值由 respond(alt) 決定 */
export function mockUpload(respond = () => ({ data: { uploadPhoto: { id: '1' } } })) {
  const calls = [];
  globalThis.setTimeout = () => 0; // 提示文字的計時器不需要真的等待
  globalThis.fetch = async (_url, { body }) => {
    const { variables } = JSON.parse(body.get('operations'));
    calls.push(variables);
    const result = respond(variables.alt);
    if (result instanceof Error) throw result;
    if (result.status) return new Response('', { status: result.status });
    return new Response(JSON.stringify(result));
  };
  return calls;
}

export const item = (name) => ({ file: new File(['x'], name), alt: `說明 ${name}`, error: '' });
