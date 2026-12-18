# FB 廣告屏蔽大師 (Facebook Ad Blocker)

> A Chrome Extension to filter out unwanted content on Facebook / 自動過濾 Facebook 上的贊助廣告與干擾內容

**Version:** 0.1.0

![Feature Preview](assets/promo-1.png)

---

## 📖 簡介 (Introduction)

**FB 廣告屏蔽大師** 是一個開源的 Chrome 擴充功能，專為提升 Facebook 瀏覽體驗而設計。它能自動偵測並摺疊動態牆上的「贊助廣告」與「干擾貼文」，還給你一個乾淨的社群空間。

本擴充功能的主要目標是**不完全隱藏**內容，而是將其**摺疊**，讓使用者保有最終的選擇權。

---

## ✨ 功能特色 (Features)

### ✅ 目前功能
- **智慧廣告過濾**：自動識別並摺疊「贊助」(Sponsored) 貼文。
- **抗混淆偵測**：即使 Facebook 將「贊助」文字拆分成多個 HTML 元素，也能精準識別。
- **無干擾介面**：廣告被摺疊成一條細橫槓，保持動態牆整潔。
- **一鍵切換**：點擊摺疊欄即可展開查看內容，再次點擊即可收起。
- **效能優化**：使用輕量級偵測機制，不影響網頁瀏覽速度。

### 🚀 未來規劃
- [ ] 課程販售貼文偵測
- [ ] 釣魚/騙讚貼文 (Engagement Bait) 偵測
- [ ] 自訂關鍵字過濾
- [ ] 過濾統計儀表板

---

## 📸 實際效果 (Preview)

安裝後，您的 Facebook 瀏覽體驗將獲得顯著改善：

| 摺疊效果展示 | 操作示意 |
|:---:|:---:|
| ![Preview 2](assets/promo-2.png) | ![Preview 3](assets/promo-3.png) |

> 廣告不再佔用大量版面，僅保留一條可點擊的提示欄。

---

## 🛠️ 安裝方式 (Installation)

目前本擴充功能尚未上架 Chrome Web Store，請依照以下步驟手動安裝：

### 步驟 1：下載專案
1. 下載此專案的 ZIP 檔並解壓縮，或使用 Git Clone：
   ```bash
   git clone https://github.com/BarryTsai0315/fb-helper.git
   ```

### 步驟 2：載入擴充功能
1. 開啟 Chrome 瀏覽器，在網址列輸入並前往：`chrome://extensions/`
2. 開啟右上角的 **「開發人員模式」 (Developer mode)**。
3. 點擊左上角的 **「載入未封裝項目」 (Load unpacked)**。
4. 選擇本專案的資料夾 (`fb-helper`)。

![Installation Step](assets/promo-4.png)

### 步驟 3：開始使用
安裝完成後，重新整理 Facebook 頁面，擴充功能即會自動運作！

---

## 📖 使用說明 (Usage)

1. **自動運作**：瀏覽 Facebook 動態牆時，程式會自動掃描並摺疊廣告。
2. **查看內容**：若對某則被摺疊的廣告感興趣，點擊 **「🛡️ [已摺疊] 贊助廣告」** 橫條即可展開。
3. **重新摺疊**：展開後，再次點擊貼文內容區域，即可將其重新摺疊。

![Usage Demo](assets/promo-5.png)

---

## 🔧 技術細節 (Technical Details)

本擴充功能使用純 JavaScript (Vanilla JS) 開發，無需額外依賴庫。

- **偵測核心**：`content.js` 使用 MutationObserver 監聽 DOM 變動，只處理「剛插入」的節點並同步判斷（callback 在繪製前執行，不用 debounce 以免被持續變動推遲）；低頻 interval 掃整份文件作安全網。Facebook 把「贊助」標籤放在 closed Shadow DOM，因此改以 `chrome.dom.openOrClosedShadowRoot` 讀取其文字，再比對多語詞庫。
- **貼文外框**：Facebook 已移除 `role="article"`，改用版面結構判斷（高度夠、且父層是更高的垂直堆疊），不依賴 class 名稱。
- **失效偵測**：偵測到異常徵兆（標籤讀不到、訊號不一致、找不到外框、長時間零命中）時，頁面頂端會出現「擋廣告功能可能已失效」橫幅。
- **樣式處理**：`styles.css` 定義了摺疊狀態的視覺效果，使用 CSS Transform 確保動畫流暢。

### 測試
```bash
node --test test/detect.test.js
```

### 隱私與回報
- 失效橫幅的「回報問題」會開啟預填的 GitHub Issue，**必須由你手動送出**；「複製診斷資訊」則只複製到剪貼簿。
- 診斷內容**僅含計數與環境資訊**：擴充版本、Chrome 版本、介面語言、觸發原因、掃描統計。
- **不會**收集或上傳貼文內容、作者名稱、連結或任何個人資料，送出前可在橫幅內展開預覽。
- 擴充功能使用 `storage` 權限，僅用來記錄「同一版本每天最多提醒一次」。

### 自訂設定 (Developer)
若您是開發者，可在 `content.js` 中調整以下參數：
```javascript
const CONFIG = {
    DEBUG: false,           // 開啟 Console 除錯訊息
    VERBOSE_BANNER: false,  // 測試用：頁面右下角顯示偵錯面板，即時列出所有 log／warn／error 並可一鍵複製（僅本機顯示，不自動送出）
    SCAN_INTERVAL_MS: 1500, // 安全網掃描頻率 (毫秒)
    LABEL_RETRY_MS: 2000,   // 標籤文字尚未就緒時，持續重試多久才放棄 (毫秒)
    SETTLE_MS: 3000,        // 貼文掛載後等多久才評估「缺時間」訊號
    NOTICE_COOLDOWN_MS: 24 * 60 * 60 * 1000 // 失效橫幅提醒間隔
};
```

---

## 🤝 貢獻 (Contributing)

歡迎提交 Issue 回報問題，或發送 Pull Request 協助改進！
如果您發現有無法過濾的廣告，請提供該廣告的截圖或 HTML 結構以便分析。

---

## 📄 授權 (License)

MIT License
