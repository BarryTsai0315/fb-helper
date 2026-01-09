# Facebook Noise Blocker

> A Chrome Extension to filter out unwanted content on Facebook

**Version:** 0.1.0

---

## 功能特色 (Features)

### ✅ 已實現 (Implemented)
- **贊助廣告過濾** - 自動偵測並摺疊 Facebook 上的贊助貼文（Sponsored Posts）
  - 支援繁體中文「贊助」標籤
  - 支援英文「Sponsored」標籤
  - 能夠偵測 Facebook 的混淆技巧（將「贊」和「助」拆分到不同 HTML 元素）
- **摺疊式介面** - 被過濾的貼文會縮減為 50px 的細橫槓，不佔用動態牆空間
- **點擊切換** - 點擊摺疊欄可以展開查看內容，再點擊即可摺疊

### 🚧 規劃中 (Planned)
- 課程販售貼文偵測（基於關鍵字和評分系統）
- Engagement Bait 偵測（騙讚/騙留言類貼文）
- 使用者自訂過濾規則
- 統計資訊面板

---

## 安裝方式 (Installation)

### 方法一：開發者模式載入 (Developer Mode)

1. 下載或 Clone 此專案：
   ```bash
   git clone https://github.com/your-username/fb-helper.git
   cd fb-helper
   ```

2. 開啟 Chrome 瀏覽器，前往擴充功能管理頁面：
   ```
   chrome://extensions/
   ```

3. 啟用右上角的「開發人員模式」(Developer mode)

4. 點擊「載入未封裝項目」(Load unpacked)

5. 選擇本專案的 `fb-helper` 資料夾

6. 完成！擴充功能圖示應該會出現在工具列

### 方法二：Chrome Web Store (未來)
> 目前尚未上架 Chrome Web Store，敬請期待

---

## 使用說明 (Usage)

1. **安裝完成後**，前往 [Facebook](https://www.facebook.com)
2. 瀏覽動態牆時，贊助貼文會自動被摺疊成細橫槓
3. 摺疊欄會顯示：`🛡️ [已摺疊] 贊助廣告 (Sponsored) (點擊查看)`
4. **點擊摺疊欄**可展開查看完整內容
5. **再點擊貼文**可重新摺疊

---

## 檔案結構 (File Structure)

```
fb-helper/
├── manifest.json       # Chrome Extension 設定檔
├── content.js          # 核心過濾邏輯
├── styles.css          # 摺疊樣式
├── icon.png            # 擴充功能圖示 (128x128)
└── README.md           # 說明文件
```

---

## 技術細節 (Technical Details)

### 偵測機制

本擴充功能採用以下策略偵測贊助廣告：

1. **Split Element Detection（分離元素偵測）**
   - 掃描所有 `<span>` 元素
   - 尋找單獨包含「贊」字的元素
   - 在其父層容器中尋找「助」字
   - 組合確認為「贊助」標籤

2. **Direct Keyword Match（直接關鍵字匹配）**
   - 偵測英文「Sponsored」關鍵字
   - 確保僅匹配短文本（避免誤判）

3. **Container Traversal（容器遍歷）**
   - 從偵測到的標籤往上遍歷 DOM 樹
   - 尋找 `role="article"` 或 `data-pagelet^="FeedUnit"`
   - 若無標準屬性，使用深度啟發式演算法（往上 15 層）

### 效能優化

- **去重標記** - 使用 `data-fnb-checked` 屬性避免重複掃描
- **限制掃描頻率** - 每 1.5 秒執行一次（可調整）
- **輕量級 CSS** - 使用原生 CSS transform，無需 JavaScript 動畫

### 相容性

- **Chrome/Edge** - 支援 Manifest V3
- **Facebook 版本** - 適用於 2026 年 1 月版本的 Facebook 網頁版
- **語言** - 繁體中文 & English

---

## 開發者資訊 (Development)

### Debug 模式

若要啟用詳細 console log，請修改 `content.js` 的第 8 行：

```javascript
const CONFIG = {
    DEBUG: true,  // 設為 true 啟用 debug 訊息
    SCAN_INTERVAL_MS: 1500
};
```

### 自訂掃描間隔

修改 `SCAN_INTERVAL_MS` 的值（單位：毫秒）：
- 預設：1500ms (1.5 秒)
- 更快速：1000ms (1 秒) - 較耗效能
- 較省電：3000ms (3 秒) - 可能延遲偵測

### 擴展過濾規則

未來版本將支援更多過濾條件，目前可在 `content.js` 的 `huntAndBlock()` 函數中新增自訂檢查邏輯。

---

## 已知問題 (Known Issues)

1. **Facebook DOM 結構變動** - Facebook 經常更新其網頁結構，可能導致偵測失效
2. **動態載入延遲** - 快速滾動時，部分新載入貼文可能有 1-2 秒的偵測延遲
3. **誤判可能性** - 極少數情況下可能誤判非贊助貼文（可點擊展開檢視）

---

## 版本歷史 (Changelog)

### v0.1.0 (2026-01-09)
- ✨ 初始版本發布
- ✅ 實現贊助廣告偵測（中文/英文）
- ✅ 摺疊式 UI 介面
- ✅ 點擊切換展開/摺疊
- ✅ 支援 Facebook 混淆標籤偵測

---

## 授權 (License)

MIT License - 詳見 LICENSE 檔案

---

## 貢獻 (Contributing)

歡迎提交 Issue 或 Pull Request！

如果你發現新的贊助廣告模式未被偵測到，請提供：
1. 截圖
2. Console log（開啟 DEBUG 模式）
3. 該貼文的 HTML 結構（右鍵 > 檢查元素）

---

## 聯絡方式 (Contact)

- GitHub Issues: [提交問題](https://github.com/your-username/fb-helper/issues)
- Email: your.email@example.com

---

**免責聲明**: 本擴充功能僅供個人使用，不代表 Meta/Facebook 官方立場。使用本擴充功能的風險由使用者自行承擔。
