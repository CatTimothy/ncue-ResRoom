// 下載內建的 Artalk（留言系統）：npm run artalk:install。網站啟動時也會自動下載，這個指令給沒有網路的主機事先準備，
// 或下載失敗時手動重試。執行檔放在 DATA_DIR/artalk/bin，說明見 src/extensions/artalk/install.js
import { ARTALK_VERSION, installArtalk } from '../extensions/artalk/install.js';

try {
  const installed = await installArtalk({ dataDir: process.env.DATA_DIR || './data', log: console.log });
  if (!installed) console.log(`已經安裝 Artalk ${ARTALK_VERSION}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
