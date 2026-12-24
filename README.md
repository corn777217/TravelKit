# 旅遊工具箱

出國旅遊用的小工具集合，純前端 PWA、無後端；資料只存在瀏覽器。目前功能：

1. **菜單翻譯**：拍照或從相簿加入多張菜單照片，選擇菜單語言與幣別（可自動判斷），由 AI（Google Gemini、OpenAI GPT 或 Anthropic Claude）翻譯成繁體中文。菜單上的標記（推薦、人氣、辣、限定…）以標籤顯示，價格同時顯示原幣與台幣。
2. **收據、告示・標示翻譯**：翻譯頁切換「收據」可一次翻多張收據（品項中文名、數量、金額與台幣、稅、付款方式、免稅），並比對品項加總與小計是否一致；「告示・標示」可翻譯告示、商品標示、藥品說明、票券等，列出重點提醒（禁止事項、過敏原、用量…）與全文對照。結果可一鍵複製文字，只保留最近一次，不另外存檔。
3. **餐廳**：把翻譯結果存成餐廳（或加到既有餐廳），照片一併保存；可修改店名、語言、幣別、服務費 %，以及新增／編輯／刪除品項。
4. **點餐**：選餐廳後用 +／− 點餐、填中文備註，計算總額（含服務費 %、時價品項另外提示）。「出示點餐單」時才把還沒翻的備註一次翻成餐廳的語言（不即時翻，省請求次數），並以餐廳語言全螢幕顯示點餐單，把手機拿給店員看即可。
5. **匯率**：外幣 ↔ 台幣雙向換算（輸入框可打 `980+550*2` 這類算式）、速查表、自訂匯率與刷卡手續費 %。

## 使用前設定

右上角齒輪 →「服務商」選 Google Gemini（預設，有免費額度）、OpenAI GPT 或 Anthropic Claude → 填入該服務商的 API Key →「測試連線」。三家的 Key 分開保存，切換服務商不會遺失；例如 Gemini 免費額度用完時可暫時切到其他家。

### 建立 Gemini API Key（免費）

1. 用 Google 帳號登入 <https://aistudio.google.com/apikey>，第一次使用要同意服務條款（會自動建立預設專案）。
2. 按「Create API key」，複製產生的 Key（`AIza` 開頭）。不需綁信用卡，免費額度內不會收費，超過只會被擋。
3. 貼到本工具的設定 →「測試連線」。新 Key 約需 1 分鐘才生效，剛建好失敗可稍等再試。
4. 建議：在 AI Studio 的 API Keys 頁面對這把 Key 選「Add restrictions」→ 只允許 Gemini API；部署到網站後可再到 Google Cloud Console 的「憑證」加上網站（HTTP referrer）限制，只允許你的網址使用。

模型預設 Gemini 3.5 Flash-Lite（回應最快）；字小、手寫或辨識不準時，可在設定改用 Gemini 3.8 Flash。

注意：免費額度內的內容（菜單照片、備註）會被 Google 用來改進產品；額度依專案計算，實際每分鐘／每日上限請看 <https://aistudio.google.com/rate-limit>，每日於美西午夜（台灣下午 3～4 點）重置。

### 其他服務商

- OpenAI：<https://platform.openai.com/api-keys>，模型預設 `gpt-6.2-sol`，請求帶 `store: false`。
- Anthropic：<https://console.anthropic.com/settings/keys>，模型預設 Opus 5.5；Opus／Sonnet 開啟伺服器端 fallback（`fallbacks: "default"`）。
- 模型改名或下架時，設定裡選「其他」自行輸入模型 ID 即可。
- Key 只存在這台裝置的 localStorage，照片直接從瀏覽器傳給服務商（三家 API 都允許瀏覽器直接呼叫）。建議為這個工具另建一把 Key，付費服務商請設定每月用量上限。

## 檔案

```
index.html                 主程式（PWA）
assets/app.js              畫面與流程（翻譯、餐廳、點餐、匯率、設定）
assets/ai.js               AI 共用：菜單／收據／一般照片的提示詞與輸出 JSON schema，依服務商分派
assets/docs.js             收據、告示・標示的結果畫面、加總檢查與複製文字
assets/ai-gemini.js        Gemini Interactions API（fetch + SSE 串流、JSON schema 輸出；不可送 Api-Revision header，CORS 會擋）
assets/ai-openai.js        OpenAI Responses API（fetch + SSE 串流、structured outputs）
assets/ai-anthropic.js     Anthropic Messages API（官方 SDK、structured outputs + 串流）
assets/rates.js            匯率（open.er-api.com，以 TWD 為基準快取 6 小時；自訂匯率、手續費）
assets/data.js             語言、幣別、給店員看的固定用語、模型清單
assets/store.js            localStorage（前綴 tk.）與 IndexedDB（照片）
assets/ui.js               共用小工具（$、esc、toast、fillSelect）
assets/style.css
sw.js, manifest.webmanifest, icon.svg, version.js
tests/e2e.html             模擬 AI API 的整合測試（不會真的呼叫 API、不花費用）
```

外部資源：

- Gemini：直接用 `fetch` 呼叫 `https://generativelanguage.googleapis.com/v1beta/interactions`
- OpenAI：直接用 `fetch` 呼叫 `https://api.openai.com/v1/responses`，不需額外套件
- [@anthropic-ai/sdk](https://www.npmjs.com/package/@anthropic-ai/sdk) 1.25.0：只有選 Claude 時才從 jsDelivr 載入（版本固定，首次使用後由 service worker 快取）
- 字型：[霞鶩文楷 TC（LXGW WenKai TC）](https://fonts.google.com/specimen/LXGW+WenKai+TC)，從 Google Fonts 載入，用於標題與按鈕；離線或載入失敗時改用系統楷體
- 匯率：[ExchangeRate-API open access](https://www.exchangerate-api.com/docs/free)（免金鑰、每日更新）

## 本機執行

相機、service worker 需要 https 或 localhost：

```sh
python -m http.server 8790 --bind 127.0.0.1
# 開啟 http://127.0.0.1:8790/
# 整合測試：http://127.0.0.1:8790/tests/e2e.html（會清除該網址下的 tk.* 資料）
```

手機使用需部署到 https（例如 GitHub Pages），再用瀏覽器「加入主畫面」。

## 資料

| 位置 | 內容 |
|---|---|
| localStorage `tk.settings` | 服務商、各服務商的 API Key 與模型、上次選的語言／幣別／分頁 |
| localStorage `tk.restaurants` | 餐廳與菜單品項 |
| localStorage `tk.orders` | 各餐廳目前的點餐內容與備註翻譯 |
| localStorage `tk.lastScan` | 最近一次菜單翻譯結果（未存成餐廳前不會遺失） |
| localStorage `tk.lastReceipt`, `tk.lastPhoto` | 最近一次收據、告示・標示翻譯結果 |
| localStorage `tk.rates`, `tk.customRates`, `tk.fee` | 匯率快取、自訂匯率、手續費 % |
| IndexedDB `travel-kit` / `photos` | 各餐廳的菜單照片（壓縮成長邊 1800px JPEG），`__scan` 為翻譯頁尚未存檔的照片 |

設定裡可匯出／匯入餐廳 JSON（不含照片），換手機時使用。

## 新增功能（例如分帳）

- 在 `index.html` 加一個 `<section class="tab" data-tab="xxx">` 與底部 `.tabbar` 按鈕（`data-go="xxx"`），並把 `.tabbar-inner` 的欄數加一。
- 功能程式建議獨立成 `assets/xxx.js`，共用 `ui.js`、`store.js`（`ls`、`uid`）、`data.js`（幣別、`fmtMoney`）、`rates.js`（`toTWD`）。
- 在 `app.js` 的 `go()` 加上切換到該分頁時的 render，並把新檔案加進 `sw.js` 的 `SHELL`、更新 `version.js`。
