# 發布與自動更新

## 流程

| 檔案 | 什麼時候執行 | 做什麼 |
| --- | --- | --- |
| `.github/workflows/ci.yml` | 只由 `release.yml` 呼叫 | 測試與建置；平常推送與 PR 不執行，開發時在本機執行 `npm test` |
| `.github/workflows/release.yml` | 推送 `v1.2.3` 標籤 | 先執行 CI，再打包、用 GPG 簽章並發布到 GitHub Releases |
| `.github/dependabot.yml` | 每週 | 為 npm 套件與 GitHub Actions 開更新的 PR |
| `src/scripts/update.js` | 在網站主機執行 `npm run update` | 下載最新版本、檢查簽章、安裝 |

## 防範第三方攻擊

- 測試與建置會執行 npm 套件，所以這些工作的權杖只能讀取，也拿不到 GPG 私鑰。
- 簽章的工作不安裝任何套件。原始碼直接從 git 打包，只有 `public/` 來自建置。
- 只使用 GitHub 官方的 Actions，並固定在 commit SHA。
- `npm ci --ignore-scripts` 只安裝 `package-lock.json` 記錄的內容，不執行套件的安裝程式；另外用 `npm audit signatures` 檢查 npm 的簽章。
- 網站主機只信任自己已經安裝的 `release-key.asc`。更新不會取代這個檔案，也不接受較舊的版本。

簽章能證明檔案來自這個發布流程、之後沒有被改過，不能證明內容沒有問題：建置用的 npm 套件如果被植入惡意程式，仍然可能影響 `public/`。合併 Dependabot 的 PR 前請看過內容。

## 第一次設定

私鑰只能由專案擁有者自己產生。請在自己的電腦執行，不要把私鑰或密碼貼給別人或放進專案。

1. 產生專門用來發布的金鑰（會詢問密碼），並記下指紋：

   ```sh
   gpg --quick-generate-key "ncue-ResRoom release" ed25519 sign 2y
   gpg --list-secret-keys --keyid-format long "ncue-ResRoom release"
   ```

2. 在 GitHub 的 Settings → Environments 建立 `release` 環境。Required reviewers 加上自己，Deployment branches and tags 只允許標籤 `v*`。

3. 把私鑰與密碼存成這個**環境**的 secret（不是整個儲存庫的 secret），金鑰不會經過螢幕：

   ```sh
   gpg --armor --export-secret-keys "ncue-ResRoom release" | gh secret set GPG_PRIVATE_KEY --env release
   gh secret set GPG_PASSPHRASE --env release
   ```

4. 把公鑰放進專案並提交：

   ```sh
   gpg --armor --export "ncue-ResRoom release" > release-key.asc
   ```

5. 建議另外在 Settings → Rules 保護 `main` 與 `v*` 標籤。私鑰與撤銷憑證（`~/.gnupg/openpgp-revocs.d`）請離線備份。

PowerShell 7.4 以前的 `|` 與 `>` 可能改變檔案內容，請用 Git Bash 執行。

## 發布新版本

```sh
npm version patch        # 或 minor、major；修改 package.json、提交並建立標籤
git push --follow-tags
```

到 Actions 核准 `release` 環境後就會發布。標籤和 `package.json` 的版本不一致、標籤不在 `main` 上，或簽章和 `release-key.asc` 不符時都會失敗。

## 網站主機

### 第一次安裝

需要 Node.js 24、`tar` 與 `gpg`。從 Releases 下載 `.tar.gz` 與 `.tar.gz.asc`，公鑰從專案擁有者取得並核對指紋，再檢查簽章：

```sh
gpg --import release-key.asc
gpg --verify ncue-resroom-v1.2.3.tar.gz.asc ncue-resroom-v1.2.3.tar.gz
mkdir resroom && tar -xzf ncue-resroom-v1.2.3.tar.gz -C resroom && cd resroom
npm ci --omit=dev --ignore-scripts
```

接著建立 `.env` 並用 `npm start` 啟動。`public/` 已經建置好，不用再建置。

### 更新

```sh
npm run update -- --check   # 只檢查
npm run update              # 安裝
```

`.env`、`data/` 與 `release-key.asc` 不會改變，原本的程式留在 `.update/previous`。在 `.env` 設定 `UPDATE_RESTART`（例如 `systemctl restart resroom`）時，更新後會執行它。

網站設定的「系統」也有重新啟動按鈕（需要網站設定的權限）：
- 有 `UPDATE_RESTART` 時執行它。網站的帳號要能執行這個指令，例如用 sudoers 允許 `systemctl restart resroom`。
- 沒有時，設定 `RESTART_ON_EXIT=1`，按鈕會以結束代碼 75 結束程式，由 systemd 重新啟動；服務要設 `Restart=always` 或 `Restart=on-failure`。
- 兩者都沒有設定時按鈕不能用，以免網站停下來就不再啟動。

以下情況會拒絕更新：簽章不正確、沒有 `release-key.asc`、目錄是 git 的工作目錄，或有自己加的擴充功能（請改用 git 更新並重新建置）。`DATA_DIR` 不要放在 `src`、`web`、`public` 等會被取代的資料夾裡。

### 自動更新

用 systemd 每天檢查一次。執行的帳號要能寫入網站的目錄，並能執行 `UPDATE_RESTART`：

```ini
# /etc/systemd/system/resroom-update.service
[Service]
Type=oneshot
User=resroom
WorkingDirectory=/opt/resroom
ExecStart=/usr/bin/npm run update

# /etc/systemd/system/resroom-update.timer
[Timer]
OnCalendar=*-*-* 04:00
RandomizedDelaySec=30m
Persistent=true
[Install]
WantedBy=timers.target
```

```sh
systemctl enable --now resroom-update.timer
```

新版本啟動時會自動更新資料表，還原程式不會還原資料庫，所以請定期備份 PostgreSQL 與 `DATA_DIR`。

### 更換金鑰

`release-key.asc` 可以同時放新舊兩把公鑰。每個網站主機都要手動換上新的檔案，這是刻意的：能自動更換的金鑰也能被攻擊者更換。
