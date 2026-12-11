# 開源簡易官網管理系統

提供 pages、announcements、photos、documents 四種內容。需要 Node.js 24 以上與 PostgreSQL 13 以上。

## 目錄

- [啟動](#啟動)
- [前端](#前端)
  - [本地快取](#本地快取)
  - [管理內容](#管理內容)
  - [網站資料的輸出與匯入](#網站資料的輸出與匯入)
  - [靜態網站](#靜態網站)
  - [沒有 JavaScript 時](#沒有-javascript-時)
  - [搜尋引擎與 AI](#搜尋引擎與-ai)
  - [主題](#主題)
- [資料庫](#資料庫)
- [登入](#登入)
- [公告](#公告)
- [頁面](#頁面)
- [上傳限制](#上傳限制)
- [專案結構](#專案結構)
- [擴充功能](#擴充功能)
  - [留言系統（Artalk）](#留言系統artalk)
- [發布與更新](#發布與更新)
- [授權](#授權)

## 啟動

```sh
npm install
cp .env.example .env               # 填入 DATABASE_URL，資料庫需先建立
npm run dev                        # http://localhost:4000/graphql；第一次啟動會建立預設帳號
npm run create-user -- admin       # 忘記密碼時重設，或另外建立有全部權限的帳號
npm test                           # 需要 TEST_DATABASE_URL，帳號要有建立資料庫的權限
```

上傳檔案在 `DATA_DIR`（預設 `./data`），其他資料在 PostgreSQL，兩者都要備份。也可以在網站設定頁輸出整個網站的資料（見「網站資料的輸出與匯入」），有帳號管理權限時可以勾選一併輸出帳號（密碼雜湊）。啟動時會檢查 `DATA_DIR` 底下的 `uploads`、`display`、`previews` 能否寫入，沒有權限就直接結束並說明原因。

## 前端

`web/` 是 Vue 公開網站，頁面架構依原站：資源教室簡介、服務項目、最新消息、成員介紹、法令規章、活動剪影、位置圖、文件下載。先啟動 API，再執行：

```sh
cd web
npm install
npm run dev                        # http://localhost:5173，/graphql 與 /files 會轉到 API
npm test
npm run build                      # 輸出到根目錄的 public/，API 會直接提供
```

API 不在 `http://localhost:4000` 時，啟動前請設定 `API_URL`。

網站內建的網站設定與圖片（`web/public` 的標誌、網站圖示、主視覺）是通用的示範內容（DEMO SCHOOL）。第一次使用時，執行 `npm run seed-content` 匯入示範內容（`seed/`）：五個頁面、兩則公告、一本相簿、兩份文件和網站設定（網站設定與圖片在 `seed/site-config.json` 和 `seed/branding/`），並把這些頁面排進頁首選單（選單裡還沒有任何頁面時才會）。內容都是虛構的示範學校，圖片是插圖。`seed/` 和「輸出網站資料」的 ZIP 是同一種格式（見「網站資料的輸出與匯入」）。網站設定只會寫入還是示範預設值的欄位、圖片只在還沒上傳時設定，已經修改過的不會被覆蓋。自己的學校使用時，把 `seed/` 改成自己的內容再執行，或不執行、直接在網站上新增。可重複執行，不會覆蓋已存在的內容。沒有匯入時，頁首選單只有首頁、最新消息和活動剪影。

上線時先執行 `npm run build`（在根目錄執行即可，會呼叫 `web/` 的建置），再執行 `npm start`，網站和 API 都在同一個網址（`PORT`，預設 4000）。放在反向代理後方時，要保留原始 `Host` 標頭。`public/` 每次建置都會被清空重建，不要放自己的檔案。

相簿名稱寫成 `110(1)校外參訪活動` 時，會拆成學期標記和活動名稱。公告可設定發布時間，時間未到時只有登入後才看得到。相簿則有活動日期，「活動剪影」依活動日期由新到舊排列，並在相簿名稱下方直接顯示照片；沒有照片的相簿不會公開列出。不過已經知道網址的相簿和照片檔案仍可直接開啟。

公告清單的日期只顯示月日（例如 11月5日），年份標在每一年的開頭，左側的線條連起同一年的公告。公告的欄位對應學校公告系統（`saveAnnouncement` 更新時沒帶到的欄位不變）：公告標題、公告單位、瀏覽人次、公告日期（即發布時間）、截止日期、聯絡人、分機、詳細內容。截止日期只用於顯示，過期不會隱藏。瀏覽人次不計入登入後的瀏覽。Markdown 內容的單一換行會保留，貼上學校公告時不用另外調整分行。

內文中獨立成段的圖片（`![說明](網址)`）會用相簿的方式顯示，可以點開放大；相鄰的圖片合併成一組，只有一張時不裁切；和文字寫在同一段的圖片維持原樣。照片說明即圖片語法中的文字，預設為檔名。

頁尾的今日訪問人數以台灣時區計算，同一個瀏覽器一天只算一次（記在 `localStorage`），不需登入即可記錄，所以只適合當作參考數字。

最新消息和活動剪影的搜尋列，比對公告標題與發布日期（台灣時區），或相簿名稱與活動日期，例如 `115/11/4`、`2026-11`、`11/4`、`3月`。

### 本地快取

快取只為了瀏覽順暢，不做長期保存：

- 各頁的文字內容與照片清單存在 `sessionStorage`：關閉分頁就清除，最多保留 1 小時，單筆超過 256 KB 不存。開頁時先顯示快取，再到背景向 API 更新。
- 登入後新增、編輯或刪除內容時，會清除快取並重新取得目前頁面的內容。其他分頁或其他人的畫面會在下次開頁時更新。
- 照片的壓縮版由瀏覽器依 `Cache-Control` 快取 1 小時，所以已刪除的照片在看過的瀏覽器裡最多還會留 1 小時。原始檔和文件不快取。
- 修改快取資料的格式時，請更新 `web/src/lib/cache.js` 的版本號。

### 管理內容

按頁首右上角的「登入」會在目前的頁面上開啟登入視窗（舊的 `/login` 網址會回到首頁並開啟視窗），登入後留在原本的頁面。登入後，公告、相簿、照片、文件和頁面都會出現新增、編輯、刪除按鈕。公告和頁面按編輯後，會在原頁面直接切換成編輯模式（網址加上 `?edit=1`，新增時是 `?new=1`）；相簿、照片和文件則用視窗編輯。上傳照片時每張都有自己的說明，預設為檔名；之後在燈箱點說明文字就能直接修改。公告和頁面內文的圖片也一樣（需要該內容的權限），修改時會改寫內文裡的圖片語法；用 HTML 寫的頁面要到編輯畫面改。日期一律以民國輸入，例如 `115/11/04 15:20`。頁面的總覽在「所有頁面」（`/pages`），最上方是頁首選單（需要 `MANAGE_SITE_CONFIG`），下方列出網站功能（首頁、最新消息、活動剪影、文件下載）與所有頁面。有 `MANAGE_PAGES` 權限時，頁首會出現「新增頁面」按鈕。頁面網址的輸入框寫 `test` 會放在 `/pages/test`，開頭加上 `/`（例如 `/test`）會直接放在網站第一層（`pages.root`）；放在第一層時不能用 `announcements`、`photos`、`documents`、`pages`、`settings` 等網站已經用掉的網址（`web/src/shared/navigation.js` 的 `RESERVED_SLUGS`）。編輯頁面時也可以修改網址，頁首選單會跟著改，但其他內容裡連到舊網址的連結不會改。新增的頁面會自動加到主選單的最後，不想放在選單上時，到頁首選單拖到「未加入」。頁面會記錄建立時間（`created_at`）、最後修改時間與最後編輯的帳號；頁面最下方顯示「最後編輯於…，編輯者：…」，編輯者是那個帳號的顯示名稱，沒有設定顯示名稱時只顯示時間（見「登入」）。有 `MANAGE_SITE_CONFIG` 權限時，頁首會出現「網站設定」（`/settings`，頁尾的「編輯頁尾」連到其中的頁尾設定），分成網站、首頁、頁尾、主題、搜尋引擎與 AI、網站資料幾個子頁面（`web/src/views/settings/index.js`），可以修改：網站標題（瀏覽器分頁的標題）、標誌、網站圖示（favicon）、標誌旁的名稱、首頁的標題與主視覺圖片、頁尾的聯絡資訊（標題、電話、分機、開放時間、聯絡老師）、主題，以及搜尋引擎與 AI 能否使用網站內容。頁首選單（連結可以是頁面或首頁、最新消息、活動剪影、文件下載，存在 `navigation_links` 資料表）在「所有頁面」編輯。圖片透過 `uploadContentImage` 上傳，按「使用內建圖片」會改回 `web/public` 裡的圖片。Copyright 固定為 CatTimothy <dev@cattimothy.cc>（寫在 `web/src/components/SiteFooter.vue` 與 `src/static-site/index.js`），年份和今日訪問人數由系統產生。帳號用 `npm run create-user -- <username>` 建立。

公告和頁面使用像文書處理器的文字編輯器（Tiptap，`web/src/components/RichTextEditor.vue`，只在管理員開啟時下載）：直接看到排版後的樣子，工具列有段落樣式（內文、標題）、粗體、斜體、刪除線、連結、項目符號、編號、引言、分隔線、圖片、文件與表格。存檔仍是 Markdown，格式定義在 `web/src/lib/richText.js`；只提供 Markdown 寫得出來、網站也會顯示的格式，所以沒有底線、文字顏色與對齊。頁面也可以在編輯畫面改選 HTML，改用純文字的輸入框（切換格式不會轉換已輸入的內容）。工具列的「圖片」、把圖片拖進內容區或貼上，都會自動上傳並插入圖片。有 `MANAGE_DOCUMENTS` 權限且文件下載功能啟用時，工具列還有「文件」，也可以把文件拖進內容區（拖曳時游標會標示插入的位置）：文件會透過 `uploadDocument` 上傳並插入下載連結，同時列在「文件下載」頁；在該頁刪除文件後，內容裡的連結會失效。沒有任何公告、頁面或網站設定引用（`schema.sql` 的 `image_references`）、且超過 1 天的圖片，會在下次上傳內文圖片時清除。

### 網站資料的輸出與匯入

網站設定的「網站資料」（`/settings/data`）可以把網站輸出成一個 ZIP 檔，或匯入這樣的檔案，用來備份、直接修改後再匯入，或搬到另一個網站。需要帳號管理以外的所有權限（`src/lib/permissions.js` 的 `SITE_DATA_PERMISSIONS`），因為輸出包含未發布的內容，匯入會取代內容。也可以直接呼叫：`GET /site-data` 下載，`POST /site-data`（請求內容就是 ZIP 檔本身）匯入，都要帶登入的 cookie。

按「輸出網站資料」會開啟視窗（`web/src/components/ExportSiteDataDialog.vue`），勾選要輸出的項目（`web/src/shared/siteDataParts.js`，直接呼叫時寫成 `GET /site-data?parts=pages,announcements`，沒寫時是帳號以外的所有項目）：頁面（`pages`）、公告（`announcements`）、相簿與照片（`albums`）、文件（`documents`）、網站設定與頁首選單（`config`）、擴充功能的啟用狀態（`extensions`）、訪問統計（`visits`）、帳號與密碼（`users`）。

- 匯入時只取代資料裡有的項目，其他的維持原狀。包含哪些項目寫在 `site-data.json`（`{ "parts": ["pages", ...] }`）；沒有這個檔案時（`seed/`、舊版輸出的資料）視為所有內容，訪問統計與帳號則看有沒有 `visits.json`、`users.json`。
- 內文圖片跟著用到它的頁面、公告與網站設定一起輸出。匯入後，原本的內文圖片沒有任何內容在用的會刪除。
- 沒有勾選文件時，內文連到文件的網址維持原樣（`/files/...`），只有匯入回同一個網站時連得到。只取代文件而沒有取代內文時，內文裡連到舊文件的連結會失效。
- 只取代頁面時，頁首選單保留，但拿掉已經不存在的頁面；取代網站設定與頁首選單時，選單裡不存在的頁面會被略過。
- 帳號與密碼（預設不勾選，要有 `MANAGE_USERS`）是 `users.json`：每個帳號的帳號名稱、顯示名稱、權限與資料庫裡的密碼雜湊（`passwordHash`，不是密碼本身），匯入後用原本的密碼登入。雜湊仍可能被拿去離線猜密碼，這份檔案要妥善保管。

ZIP 裡的資料夾結構和專案的 `seed/` 一樣（程式在 `src/site-files/`），所以把 `seed/` 壓縮成 ZIP 也能直接匯入；整包放在一個資料夾裡壓縮也可以，匯入時會去掉最外層：

```text
site-data.json              包含的項目 { "parts": ["pages", "announcements", ...] }
site-config.json            網站設定，欄位名稱同 GraphQL；"images": { "logoUrl": "logo.webp" } 指向 branding/ 裡的圖片
navigation.json             頁首選單 { "utility": [{ "service": "HOME" }, { "page": "map" }], "main": [...] }
visits.json                 每日訪問人數
users.json                  帳號 [{ "username", "displayName", "permissions", "passwordHash" }]
extensions.json             擴充功能的狀態 { "PHOTOS": { "enabled": false, "settings": {} } }；沒有列出的視為啟用
pages/<slug>.md 或 .html     頁面；開頭的 front matter 寫 title、path（/about 在第一層，沒寫或 /pages/about 在 /pages 底下）、createdAt、updatedBy
announcements/<名稱>.md      公告；front matter 寫 title、publishedAt、unit、deadline、contactPerson、extension 等
albums/<資料夾>/             一本相簿；album.json 寫 name、eventDate 和每張照片的說明（沒寫的用檔名）
documents/<分類>/<檔名>      文件；資料夾就是分類，標題預設是檔名。documents.json 可以另外寫標題與分類
images/                     內文圖片，內文寫成 {{image:map.png}}；連到文件寫成 {{document:分類/檔名.pdf}}
branding/                   標誌、網站圖示、主視覺
```

front matter 的寫法如下，值可以是 JSON 或直接寫文字：

```markdown
---
title: 資源教室簡介
---

內文……
```

- 登入狀態不包含在內。頁面的 `updatedBy` 是最後編輯的帳號，匯入後沒有同名的帳號時不會記錄。
- 匯入有 `users.json` 的資料要有 `MANAGE_USERS`，會整份取代帳號：不在檔案裡的帳號刪除，其餘的更新密碼雜湊、權限與顯示名稱；密碼雜湊不同的帳號（包括匯入的人自己）會登出所有裝置。檔案裡至少要有一個有 `MANAGE_USERS` 的帳號，密碼雜湊要是 `src/lib/password.js` 的 scrypt 格式，否則整份不匯入。權限只保留這個網站有的。
- 匯入時先把圖片與文件寫進上傳資料夾，再用 `schema.sql` 的 `import_site()` 一次取代資料庫裡的資料；任何一步失敗，網站都維持原狀。成功後，被取代的相簿照片與文件檔案會被刪除。公告與相簿寫了 `id` 時沿用，網址不會改變。
- 瀏覽器會先讀出 ZIP 的檔案清單與 `site-data.json`，顯示會取代哪些項目與各類內容的數量，請管理員確認後才上傳（`web/src/lib/siteData.js`、`web/src/shared/zipIndex.js`）。上傳的 ZIP 會先存成暫存檔，所以要有足夠的磁碟空間；反向代理也要放寬請求大小與逾時限制。
- `npm run seed-content` 讀的也是這個格式，但只會補上沒有的內容，不會取代。
- 新增資料表或欄位時，輸出在 `src/site-files/export.js`（資料表屬於哪個項目寫在 `PART_TABLES`）、匯入在 `src/site-files/import.js`、讀取在 `src/site-files/read.js`；資料表也要加在 `schema.sql` 的 `site_data_tables()`。新增項目時加在 `web/src/shared/siteDataParts.js`。

### 靜態網站

網站設定頁的「下載靜態網站」（`GET /static-site`，需要 `MANAGE_SITE_CONFIG`）把目前公開的內容輸出成 HTML 檔並打包成 ZIP：首頁、最新消息與每則公告、活動剪影與每本相簿、文件下載、所有頁面，以及它們用到的照片（壓縮版）、文件、樣式與字型。每個網址是一個資料夾裡的 `index.html`，連結都是相對路徑，解壓縮後放到任何網頁伺服器就能瀏覽。

- 未發布的公告與沒有照片的相簿不包含在內；沒有登入、搜尋和瀏覽人次，公告的瀏覽人次是輸出當時的數字。主題切換、窄螢幕選單與照片燈箱由 `src/static-site/assets/site.js` 提供。
- 樣板在 `src/static-site/index.js`，樣式直接用 `web/` 建置出來的 CSS，所以要先在 `web/` 執行 `npm run build`。修改 `web/` 的版面時，這裡對應的樣板也要一起改。

### 沒有 JavaScript 時

關閉 JavaScript 的訪客也能瀏覽公開內容。伺服器提供 `index.html` 時（`src/http/static.js`），會把這個網址的頁面（頁首、選單、內容、頁尾）放進 `<noscript>`，並換上這一頁的標題；有 JavaScript 的瀏覽器會忽略 `<noscript>`，畫面不受影響。

- 頁面用的是靜態網站的樣板（`src/static-site/index.js`，連結是網站原本的網址），所以內容和「下載靜態網站」一樣：已發布的公告、有照片的相簿、文件與所有頁面。沒有主題切換、燈箱、登入與編輯；點照片會直接開啟圖片，窄螢幕時選單直接展開；顏色用網站設定的淺色主題。不是公開頁面的網址（例如 `/settings`）會顯示需要開啟 JavaScript。
- 所有頁面預先產生並放在記憶體裡（`src/http/noscript.js`），開頁時不用查資料庫。重新產生的時機：啟動時；會改變內容的 GraphQL mutation 與匯入網站資料之後（等 1 秒沒有新的修改才重建）；預約發布的公告到了發布時間；以及每小時一次（涵蓋直接修改資料庫等情況）。登入、瀏覽人次等不影響內容的 mutation 不會觸發，所以公告的瀏覽人次可能不是最新的。
- 新增不會改變公開內容的 mutation 時，加到 `src/graphql/index.js` 的 `NON_CONTENT_MUTATIONS`。

### 搜尋引擎與 AI

由 `src/http/seo.js` 產生，資料來自沒有 JavaScript 時的頁面（`src/http/noscript.js`），所以內容改變後會自動更新：

- 每個公開頁面的 `<head>`：這一頁的描述（取內文開頭）、`canonical` 網址、Open Graph 與 Twitter 分享資訊，以及 JSON-LD 結構化資料（首頁是 `WebSite` 與 `Organization`，公告是 `NewsArticle`，相簿是 `ImageGallery`，其他是 `WebPage`，並附上 `BreadcrumbList`）。不是公開頁面的網址（例如 `/settings`）加上 `noindex`。
- `/sitemap.xml`：所有公開頁面與最後修改時間。`/robots.txt`：允許所有爬蟲（包含 AI），但不收錄管理畫面與 API，並指向 sitemap，也用註解指向 `llms.txt` 與 `llms-full.txt`。其中的 `Content-Signal` 宣告內容能否用於搜尋、AI 回答與 AI 訓練，格式見 [contentsignals.org](https://contentsignals.org/)；在網站設定的「搜尋引擎與 AI」各自選擇允許（預設）、不允許或不表態。`Content-Signal` 只是宣告，不會阻擋爬蟲。
- `/llms.txt`：給 AI 工具的網站摘要（聯絡資訊、每頁一行連結與描述、文件清單）；`/llms-full.txt`：所有頁面與公告的全文。格式見 [llmstxt.org](https://llmstxt.org/)。在網站設定關閉「提供 llms.txt」後，兩個網址都回傳 404，`robots.txt` 與 `<head>` 也不再指向它們。
- `/announcements/rss.xml`：最新消息的 RSS（`src/http/rss.js`），只有已發布的公告。在「擴充功能」頁按最新消息的「設定」，可以開啟或關閉、調整公告數量，以及選擇提供全文或摘要。其他擴充功能也可以提供 RSS，見 [擴充功能開發說明](docs/extensions.md)。下載的靜態網站沒有 RSS。
- 網址的開頭用 `SITE_URL`（例如 `https://resroom.example.edu.tw`）；沒有設定時依請求的 `Host` 與 `X-Forwarded-Proto`。上線時建議設定，避免反向代理的設定影響 canonical 網址。
- 不想讓 AI 爬蟲讀取時，在網站設定開啟「阻擋 AI 爬蟲」，`robots.txt` 會對 `web/src/shared/aiCrawlers.js` 列出的爬蟲（`GPTBot`、`ClaudeBot` 等）加上 `Disallow: /`；是否遵守由爬蟲決定。

### 主題

網站有淺色和深色兩種主題。訪客可按頁首右上角的月亮／太陽圖示切換，選擇記在 `localStorage`；沒有選擇時用網站設定的預設主題（可設成依訪客裝置的設定）。網站設定可以修改兩種主題各自的背景、卡片與輸入框、文字、連結與重點、頁首與標記五種顏色，只會保存和內建顏色不同的部分。內建顏色寫在 `web/src/style.css` 開頭，其他顏色（次要文字、線條等）由這五種算出來。

照片可以一次選擇多張，共用同一個說明；說明會自動加上編號，上傳後可逐張修改。照片依序逐張上傳，某張失敗不影響其他張，失敗的照片會留在視窗內，可直接重試。

文件也可以一次選擇多份，標題直接用去掉副檔名的檔名。檔名開頭寫學年和學期時（例如 `115(1)伴讀申請表.pdf`），分類會是「115學年度第一學期」、標題是「伴讀申請表」；沒有寫的列在「其他文件」。視窗裡的「分類」欄位有填時會套用到這次上傳的所有文件，蓋過檔名的學期。手動輸入的分類寫成 `115(1)` 或 `115-1` 也會改成「115學年度第一學期」。已上傳的文件可以再修改標題和分類。在「文件下載」頁，每份文件前面都有勾選框，分類標題旁可以「全選此分類」；勾選後畫面上方會出現工具列，可以一次變更分類（`setDocumentsCategory(ids, category)`，留空移到「其他文件」）或刪除（`deleteDocuments(ids)`）。

## 資料庫

- 不使用 ORM。所有查詢都是 `db.prepare('... $1 ...').get / all / run(...)`，以具名的伺服器端 prepared statement 執行。
- 資料驗證盡量交給資料庫：欄位值的限制（`CHECK`）都在 `src/db/schema.sql`，多個資料表共用的限制寫成型別（`title_text`、`content_text`、`image_path`、`theme_colors`）。新增約束時，請到 `src/db/errors.js` 加上錯誤訊息；型別的約束名稱是「型別名稱_check」。
- 文字欄位頭尾的空白與換行由 `trim_columns` 觸發程序（`trim_text`）去除，查詢不用自己處理。要去除空白的欄位列在 `schema.sql` 最後的區塊；內文不要列進去（Markdown 的縮排有意義）。
- 欄位用 snake_case，查詢結果會自動轉成 camelCase，和 GraphQL 的欄位名稱一致。
- `schema.sql` 只會建立不存在的物件；上線後要改結構，需另外寫 `ALTER TABLE`，並確保可重複執行（可參考其中 `announcements` 的升級區塊）。

## 登入

查詢公開內容不需登入；編輯操作、未發布的公告、沒有照片的相簿和頁面的 `source` 都需要對應的權限。每個帳號可以勾選多項權限：

| 權限 | 可以做的事 |
|---|---|
| `MANAGE_ANNOUNCEMENTS` | 新增、編輯、刪除公告 |
| `MANAGE_ALBUMS` | 管理相簿與照片 |
| `MANAGE_DOCUMENTS` | 管理文件 |
| `MANAGE_PAGES` | 管理頁面 |
| `MANAGE_SITE_CONFIG` | 網站設定（標題、圖片、首頁文字、頁尾、主題、搜尋引擎與 AI） |
| `MANAGE_USERS` | 查看帳號清單、新增與刪除帳號、變更其他帳號的權限與顯示名稱 |

內文圖片的上傳需要 `MANAGE_ANNOUNCEMENTS`、`MANAGE_PAGES` 或 `MANAGE_SITE_CONFIG`。沒有權限時，畫面上不會顯示對應的按鈕，伺服器也會拒絕操作（錯誤代碼 `FORBIDDEN`）。

每個人都可以按頁首的「帳號設定」更改自己的顯示名稱與密碼；有 `MANAGE_USERS` 的人還會在同一個視窗看到帳號管理，可以新增帳號、編輯其他帳號的顯示名稱與權限，或刪除其他帳號。

- 顯示名稱（最多 50 字元）會公開顯示在這個帳號最後編輯的頁面下方，也顯示在頁首的帳號選單；留空就不顯示。登入用的帳號不會公開。
- 刪除帳號後，對方會立刻被登出；對方編輯過的內容都保留，頁面下方不再顯示編輯者。不能刪除自己，所以至少會留下一位可以管理帳號的人。

要新增權限時，依 `src/lib/permissions.js` 開頭的步驟修改。

```graphql
mutation { login(username: "admin", password: "...") { username } }
query { me { username permissions } }
mutation { logout }
mutation { changePassword(currentPassword: "...", newPassword: "...") }

# 需要 MANAGE_USERS
query { users { username permissions } }
mutation { createUser(username: "editor", password: "...", permissions: [MANAGE_ANNOUNCEMENTS, MANAGE_PAGES]) { username permissions } }
mutation { setUserPermissions(username: "editor", permissions: [MANAGE_ALBUMS]) { username permissions } }
mutation { deleteUser(username: "editor") }

# 顯示名稱：改自己的不需要權限，改別人的（加上 username）需要 MANAGE_USERS
mutation { setDisplayName(displayName: "王老師") { username displayName } }
query { page(slug: "about") { updatedAt updatedBy } }   # updatedBy 是顯示名稱，沒有時為 null
```

伺服器啟動時如果還沒有任何使用者，會自動建立預設帳號 `admin`，密碼 `admin123456789`，有全部權限（`src/lib/password.js` 的 `DEFAULT_USER`）。這組密碼是公開的，**請在第一次登入後立刻到「帳號設定」更改**。只要有帳號（不限 `admin`）的密碼是這組預設密碼：伺服器啟動時與該帳號登入時會在終端機顯示警告；該帳號登入後，頁首下方會一直顯示警告與更改密碼的按鈕；帳號管理的清單也會標示「使用預設密碼」（GraphQL 的 `User.usesDefaultPassword`）。已經有使用者時不會建立，刪除 `admin` 也不會再出現。

忘記密碼時用 `npm run create-user -- <username>` 重設，既有帳號的權限不變；也可以用它新增帳號，用指令新增的帳號有全部權限。

- 更改密碼後，同一帳號的所有裝置都會被登出，只有目前的裝置會換一個新的登入狀態。
- 權限變更會立即在伺服器生效，不需要重新登入；對方畫面上的按鈕要重新整理頁面才會更新。
- 不能變更自己的權限，所以至少會留下一位可以管理帳號的人。

- 登入狀態存在 7 天有效的 HttpOnly cookie，前端發送請求時要帶 `credentials: 'include'`。
- 同一來源對同一帳號 15 分鐘內嘗試超過 10 次就會暫時鎖定。
- `NODE_ENV=production` 時 cookie 只透過 HTTPS 傳送，並關閉 GraphiQL。
- 前端與 API 網址不同時要設定 `CORS_ORIGINS`，且兩者要在同一個網域底下。放在反向代理後方時，要保留原始 `Host` 標頭，否則請把網站網址加入 `CORS_ORIGINS`。

## 公告

欄位只有 `id`、`title`、`content`、`created_at`、`modified_at`、`published_at`；編輯時會更新 `modified_at`，`published_at` 可自訂。`content` 只支援 Markdown，內嵌 HTML 不會顯示。圖片的寫法：

```markdown
![合照](https://example.com/photo.jpg)
```

```graphql
mutation { saveAnnouncement(title: "標題", content: "**內容**") { id html createdAt modifiedAt } }
```

前端顯示時請用 `html` 欄位，它已轉換並消毒。

相簿用 `saveAlbum(id, name, eventDate)`、`deleteAlbum(id)` 管理，刪除時照片和檔案會一起刪除。照片用 `uploadPhoto(file, alt, albumId)`、`updatePhoto(id, alt, albumId)`、`deletePhoto(id)` 管理。

照片依檔案內容判斷格式，接受 JPEG、PNG、GIF、WebP、AVIF、TIFF；副檔名不影響判斷。HEIC 需先轉檔。

照片會保存原始檔，並另外產生網頁顯示用的壓縮版（WebP，長邊最多 1600 像素，去除 EXIF）。`url` 是壓縮版；`originalUrl` 是原始檔，一律以下載方式提供。原始檔存在 `DATA_DIR/uploads`，壓縮版存在 `DATA_DIR/display`，後者不需備份，缺少時會自動重新產生。

上傳時整個檔案會先讀進伺服器記憶體，所以實際可上傳的大小取決於伺服器的記憶體，反向代理也要放寬請求大小與逾時限制。

## 頁面

用 `slug` 新增或覆蓋頁面。內容可直接傳入 HTML 或 Markdown：

```graphql
mutation {
  savePage(slug: "about", title: "資源教室簡介", format: HTML, content: "<h2>簡介</h2>") { slug html }
}
```

也可以上傳 `.md` 或 `.html` 檔案，格式依副檔名判斷：

```sh
# login.json 與 operations.json 都請存成 UTF-8
# login.json：
# {"query":"mutation { login(username: \"admin\", password: \"...\") { username } }"}
# operations.json：
# {"query":"mutation ($file: File!) { savePage(slug: \"about\", title: \"簡介\", file: $file) { html } }","variables":{"file":null}}
curl http://localhost:4000/graphql -c cookies.txt -H "Content-Type: application/json" -d @login.json
curl http://localhost:4000/graphql -b cookies.txt -F "operations=<operations.json" -F map='{"0":["variables.file"]}' -F 0=@about.md
```

在 Windows 上，直接把中文寫在 curl 參數裡會變成亂碼，所以請像上面一樣從檔案讀取。

前端顯示時請用 `html` 欄位。頁面會移除 `<script>`、`<style>`、`style` 屬性與事件屬性；`<iframe>` 只保留 https 網址和站內 PDF 的預覽。文字編輯器的「嵌入」選單可以嵌入影片（YouTube）、文件，或用網址、`<iframe>` 程式碼嵌入其他網頁（例如 Google 地圖），存成 Markdown 裡獨立一行的 `<iframe>`。

Markdown 最外層自成一段、只有一個站內 PDF 或 Word（.doc、.docx）連結的段落（例如 `[簡章](/files/….pdf)`）會用瀏覽器內建的 PDF 檢視器顯示預覽（`/files/….pdf?inline`），上方保留下載連結，訪客可以按「預覽」展開或收起。連結標題寫 `"不預覽"` 時預設收起；文字編輯器裡可以按「取消預覽」切換，規則在 `web/src/extensions/documents/preview.js`。Word 文件第一次預覽時由伺服器用 LibreOffice 轉成 PDF，存在 `DATA_DIR/previews`（不需備份）；伺服器要安裝 LibreOffice，不在預設位置時用環境變數 `SOFFICE_PATH` 指定 `soffice` 的路徑，沒有安裝時預覽框會顯示「無法預覽」，啟動時也會提醒並說明安裝方式。「擴充功能」頁的「文件下載」可以關閉預覽功能（只顯示下載連結），或調整預覽的高度。文字編輯器的「文件」選單可以選擇已上傳的文件，或上傳新的文件。

HTML 格式的頁面在網站上放在 sandbox 的 iframe 裡顯示（`document` 欄位）：保留 `<style>` 與 `style` 屬性、不執行程式碼，樣式不會影響網站其他部分。編輯畫面可以上傳 `.html` 檔並即時預覽。靜態網站與 `<noscript>` 頁面仍使用 `html` 欄位。

## 上傳限制

| 類型 | 格式 | 上限 |
|---|---|---|
| 頁面、公告內容 | 頁面可上傳 `.md`、`.markdown`、`.html`、`.htm` | 2 MB |
| 照片、內文圖片 | JPEG、PNG、GIF、WebP、AVIF、TIFF（檢查檔案內容），照片的 `alt` 必填 | 不限 |
| 文件 | pdf、doc(x)、odt、xls(x)、ods、ppt(x)、odp、txt | 20 MB |

檔案網址是相對路徑（`/files/...`），前端與 API 網址不同時要自行加上 API 網址。

## 專案結構

```text
src/
├─ server.js          # 啟動入口
├─ app.js             # 組合各元件並分派 HTTP 請求
├─ db/                # schema.sql、連線與 prepare、約束錯誤訊息
├─ graphql/
│  ├─ index.js        # 合併核心與擴充功能的 schema、Yoga 設定
│  ├─ auth.js         # 登入與使用者
│  ├─ pages.js
│  ├─ navigation.js   # 頁首選單
│  └─ extensions.js   # 擴充功能的清單與啟用、停用
├─ extensions/        # 擴充功能的伺服器部分（見 docs/extensions.md）
├─ http/              # 檔案下載、網站資料的輸出與匯入、靜態網站下載、請求前置檢查
├─ site-files/        # 網站資料的資料夾格式（和 seed/ 相同）：讀取、輸出、匯入
├─ static-site/       # 靜態網站的樣板與前端程式
├─ lib/               # 登入狀態、密碼、權限檢查、錯誤、內容消毒、檔案儲存
└─ scripts/           # create-user、seed-content、extensions（擴充功能的產生與清單）
```

```text
web/src/
├─ main.js、App.vue、router.js、style.css   # 入口、外框、路由與全站樣式
├─ views/             # 有自己網址的頁面（首頁、所有頁面、網站設定等）
├─ components/        # 共用的元件（編輯視窗、文字編輯器、帳號管理等）
├─ extensions/        # 擴充功能的畫面、請求（api.js）與樣式（style.css）；最上層的 meta.js、index.js 由 npm run extensions:sync 產生
├─ composables/       # Vue 組合函式 use*.js（快取的內容、分頁清單、編輯狀態等）
├─ lib/               # 前端用的工具：GraphQL 與快取（api.js、cache.js）、網站設定、主題、文字編輯器的格式等
└─ shared/            # 伺服器也會 import 的模組：日期格式、網址與選單、權限、網站資料的項目與 ZIP 目錄。
                      # 只能用標準的 JavaScript，不能用 Vue 或瀏覽器才有的 API
```

測試（`*.test.js`）放在被測的檔案旁邊，在 `web/` 執行 `npm test`。

`src/graphql/` 的每個檔案都包含該功能的 GraphQL schema 和 resolver。新增核心功能後，要在 `src/graphql/index.js` 註冊；網站功能（有自己的網址的）寫成擴充功能。

## 擴充功能

最新消息、活動剪影、文件下載是隨系統提供的「系統擴充功能」。登入後在帳號選單的「擴充功能」（`/extensions`，需要網站設定的權限）可以停用或啟用：停用後，它的網址顯示找不到頁面，頁首選單的連結、首頁區塊、靜態網站與搜尋引擎資訊裡的頁面都不提供，API 回傳 `EXTENSION_DISABLED` 錯誤；已有的內容與選單位置都保留，重新啟用就恢復。

新增擴充功能：

```sh
npm run extensions:new -- event-signup --label 活動報名
```

會在 `web/src/extensions/event-signup/` 與 `src/extensions/event-signup/` 建立 `meta.js`、`index.js` 等可以直接執行的檔案。擴充功能的清單（`web/src/extensions/meta.js`、`web/src/extensions/index.js`、`src/extensions/index.js`）由 `npm run extensions:sync` 依資料夾自動產生，`npm run dev`、`npm test`、`npm run build` 前會自動執行，不要手動修改。

檔案結構、每個欄位、GraphQL 與靜態頁面的寫法見 [擴充功能開發說明](docs/extensions.md)。

### 留言系統（Artalk）

預設是「內建」：網站啟動時自動下載 [Artalk](https://artalk.js.org)（版本與 SHA-256 固定在 `src/extensions/artalk/install.js`），由網站啟動與管理，經 `/artalk` 提供，和網站同一個網域，不用另外架設。

- 留言存在網站的 PostgreSQL，資料表前綴 `atk_`，跟著資料庫一起備份。
- 第一次啟動時產生 `DATA_DIR/artalk/secrets.json`（Artalk 的 APP_KEY 與同步帳號用的管理員），要和 `DATA_DIR` 一起備份；遺失後已登入的留言者要重新登入。
- 網站帳號自動同步到 Artalk：有「網站設定」權限的帳號是 Artalk 管理員，以網站帳號登入後，在留言區的選單開啟 Artalk 後台審核留言。
- 主機不能連到 GitHub 時，先在能連線的環境執行 `npm run artalk:install`，再把 `DATA_DIR/artalk/bin` 複製過去。狀態與錯誤訊息在「網站設定 → 擴充功能 → 留言系統的設定」。
- 已經另外架設 Artalk 時，執行方式選「外部」並填寫伺服器網址與管理員帳號。升級前已經填了外部伺服器的網站會自動維持外部。

## 發布與更新

推送 `v1.2.3` 標籤時，GitHub Actions 會測試、建置、用 GPG 簽章並發布。網站主機用 `npm run update` 檢查簽章並更新，也可以排程自動執行。設定方式見 [發布與自動更新](docs/release.md)。

## 授權

[MIT](LICENSE)
