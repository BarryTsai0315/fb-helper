// Facebook Noise Blocker - Linus Torvalds Edition
// "Talk is cheap. Show me the code."
// STRATEGY: 讀 closed shadow root 的贊助標籤 + 以版面結構找貼文外框 + 失效自我診斷

console.log("FB Noise Blocker: Active.");

const CONFIG = {
    DEBUG: true, // Keep debug on for now to see results
    VERBOSE_BANNER: true,     // 測試期：失效橫幅直接顯示完整錯誤訊息並可複製（正式發佈請改 false）
    SCAN_INTERVAL_MS: 1500,
    LABEL_RETRY_MS: 2000,     // 標籤文字尚未就緒時，持續重試多久才放棄
    SETTLE_MS: 3000,         // 貼文掛載後等多久才評估「缺時間」訊號（避免載入中誤判）
    REPO_ISSUES_URL: 'https://github.com/BarryTsai0315/fb-helper/issues/new',
    NOTICE_COOLDOWN_MS: 24 * 60 * 60 * 1000 // 失效橫幅：同一版本每天最多提醒一次
};

// 各語系「贊助」標籤詞庫（比對 shadow 內短文字，不比對貼文內文）
const SPONSORED_WORDS = [
    '贊助', '赞助', '廣告', '广告', 'Sponsored', 'Gesponsert', 'Sponsorisé',
    'Patrocinado', 'Sponsorizzato', 'スポンサー', '広告', '광고', 'Реклама'
];

// 提早訊號：貼文右上角「⋯」選單按鈕的 aria-label（例如「開啟MongoDB贊助內容的功能表」）。
// 這是普通 DOM 屬性、不在 shadow 內，隨貼文殼層出現，不必等延遲載入的標籤。
// 刻意比 SPONSORED_WORDS 窄（不含單獨的「廣告」），避免粉專名稱含「廣告」而誤判
const ARIA_SPONSORED_WORDS = ['贊助內容', '赞助内容', 'Sponsored', 'Gesponsert', 'Sponsorisé', 'Patrocinado', 'スポンサー', '광고'];
const ARIA_SELECTOR = '[aria-haspopup="menu"][aria-label]';

// 貼文外框的結構判定門檻（FB 已移除 role="article"／data-pagelet，只能靠版面）
const LAYOUT = { MIN_POST_HEIGHT: 150, FEED_HEIGHT_RATIO: 1.5, MIN_SIBLINGS: 3, MAX_DEPTH: 40 };

// 失效診斷：只存計數，絕不記錄貼文內容、作者或連結
const stats = {
    labelCandidates: 0, // 掃過的 span[aria-labelledby] 數
    labelsRead: 0,      // 其中成功讀到文字（shadow 或純文字）的數量
    posts: 0,           // 看過的貼文數（FB virtualization 重新掛載會重複計）
    adHits: 0,          // 命中的廣告數（標籤或 aria 提早訊號）
    ariaHits: 0,        // 其中由 aria 提早訊號命中的數量
    conflicts: 0,       // 缺時間但標籤未命中（疑似新格式）
    layoutFallbacks: 0, // 結構法找不到外框、退回舊邏輯的次數
    errors: 0           // 掃描過程中發生的例外數
};

// 事件緩衝：供偵錯面板與「複製完整訊息」使用。僅留在本機記憶體，不會自動送出
const DEBUG_CAP = 300;
const debugEntries = []; // 依時間順序的 log／warn／error；超過上限時優先丟最舊的 LOG，保留異常事件
const debugCounts = { WARN: 0, ERROR: 0 };
let panel = null;                // 偵錯面板（測試模式）
let panelRenderScheduled = false;

function serializeArg(a) {
    if (a && a.nodeType === 1) {
        return `<${a.tagName.toLowerCase()} h=${Math.round(a.getBoundingClientRect().height)} kids=${a.children.length}>`;
    }
    if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack}`;
    if (a !== null && typeof a === 'object') {
        try { return JSON.stringify(a); } catch (e) { return String(a); }
    }
    return String(a);
}

function pushDebug(level, msg, args) {
    debugEntries.push({ level, text: `[${new Date().toLocaleTimeString()}] ${level} ${msg} ${args.map(serializeArg).join(' ')}`.trim() });
    if (level !== 'LOG') debugCounts[level]++;
    if (debugEntries.length > DEBUG_CAP) {
        const i = debugEntries.findIndex(e => e.level === 'LOG');
        debugEntries.splice(i >= 0 ? i : 0, 1);
    }
    schedulePanelRender();
}

function log(msg, ...args) {
    pushDebug('LOG', msg, args);
    if (CONFIG.DEBUG) console.log(`[FNB] ${msg}`, ...args);
}

function warn(msg, ...args) {
    pushDebug('WARN', msg, args);
    console.warn(`[FNB] ${msg}`, ...args);
}

// ---------- 本機 Console 專用的除錯資訊（不進診斷、不上傳）----------

function describeNode(el) {
    if (!el) return null;
    return {
        tag: el.tagName,
        height: Math.round(el.getBoundingClientRect().height),
        children: el.children.length,
        classes: String(el.className || '').slice(0, 60)
    };
}

// 由下往上列出每層的高度與子節點數（格式同 Console 實測：層數|標籤|高度|子節點數）
function layoutChain(el, max = 30) {
    const lines = [];
    for (let i = 0, cur = el; cur && i < max; i++, cur = cur.parentElement) {
        lines.push(`${i}|${cur.tagName}|h=${Math.round(cur.getBoundingClientRect().height)}|kids=${cur.children.length}`);
    }
    return lines.join('\n');
}

// 貼文特徵摘要：用來判斷「缺時間」的貼文究竟是哪一類
function postContext(post) {
    const shadowLabels = [...post.querySelectorAll('span[aria-labelledby]')]
        .map(s => readShadowText(s).text || (s.textContent || '').trim())
        .filter(Boolean)
        .slice(0, 10);
    const anchor = post.querySelector('[data-ad-rendering-role="profile_name"]');
    const st = anchor && postState.get(anchor);
    // 貼文內所有 aria-label（去重、截短）：用來找出殼層階段就存在的提早訊號
    const ariaLabels = [...new Set([...post.querySelectorAll('[aria-label]')]
        .map(e => (e.getAttribute('aria-label') || '').trim().slice(0, 50)).filter(Boolean))].slice(0, 15);
    return {
        ...describeNode(post),
        ariaLabels,
        ageMs: st ? Date.now() - st.firstSeen : null, // 貼文被我們看到至今多久
        video: !!post.querySelector('video'),
        cta: !!post.querySelector('object[type="nested/pressable"]'),
        followBtn: !!post.querySelector('[data-ad-rendering-role="profile_name"] [role="button"]'),
        shadowLabels
    };
}

const REASON_HELP = {
    'shadow-unreadable': '掃描了多個標籤卻一個文字都讀不到：chrome.dom.openOrClosedShadowRoot 可能失效，或 FB 改了標籤的載體',
    'signal-conflict': '多篇貼文缺少時間文字，但贊助標籤沒命中：可能是新標籤格式／新語言，也可能只是該類貼文本來就沒有時間（請看上方各則「訊號不一致」的貼文特徵）',
    'container-fallback': '版面法多次找不到貼文外框：FB 版面結構可能改版（請看上方「版面法找不到貼文外框」的祖先鏈）',
    'zero-hits': '掃過大量貼文卻一則廣告都沒偵測到：標籤可能改了寫法（弱訊號，動態牆廣告偏少時也可能誤報）'
};

// ---------- 標籤判斷 ----------

function isSponsoredText(text) {
    const t = (text || '').trim().toLowerCase();
    if (!t || t.length > 20) return false;
    return SPONSORED_WORDS.some(w => t.includes(w.toLowerCase()));
}

function ariaLabelIsSponsored(label) {
    const t = (label || '').toLowerCase();
    return !!t && ARIA_SPONSORED_WORDS.some(w => t.includes(w.toLowerCase()));
}

// 擴充功能 content script 專屬 API 可讀 closed shadow root；讀不到時退回 open root
function openShadow(el) {
    try {
        if (typeof chrome !== 'undefined' && chrome.dom && chrome.dom.openOrClosedShadowRoot) {
            return chrome.dom.openOrClosedShadowRoot(el);
        }
    } catch (e) { /* 忽略，退回 open root */ }
    return el.shadowRoot || null;
}

// 讀取元素本身與所有後代 shadow root 內的文字；shadow host 常是內層 span，所以要往下找
function readShadowText(root) {
    let text = '';
    let roots = 0;
    let templates = 0;
    for (const node of [root, ...root.querySelectorAll('*')]) {
        const sr = openShadow(node);
        if (sr) {
            roots++;
            text += sr.textContent;
        } else if (node.tagName === 'TEMPLATE' && node.hasAttribute('shadowrootmode')) {
            // 頁面初次載入（伺服器直出）的貼文：<template shadowrootmode> 是惰性元素，沒被轉成真正的 shadow root，
            // chrome.dom 讀不到，但文字就在 template.content 裡
            templates++;
            text += node.content.textContent;
        }
    }
    return { text: text.trim(), roots, templates };
}

// ---------- 貼文外框 ----------

// 從元素往上，取第一個「高度夠、且父層是更高的垂直堆疊（feed）」的祖先
function findPostContainerByLayout(el) {
    let current = el;
    for (let depth = 0; current && current.parentElement && depth < LAYOUT.MAX_DEPTH; depth++) {
        const parent = current.parentElement;
        if (parent.tagName === 'BODY') break;
        const h = current.getBoundingClientRect().height;
        const parentH = parent.getBoundingClientRect().height;
        if (h >= LAYOUT.MIN_POST_HEIGHT
            && parentH >= h * LAYOUT.FEED_HEIGHT_RATIO
            && parent.children.length >= LAYOUT.MIN_SIBLINGS) {
            return current;
        }
        current = parent;
    }
    return null;
}

// 舊邏輯：僅作後備（role="article"／FeedUnit 已不存在，最後會退到猜第 15 層）
function legacyFindPostContainer(element) {
    let current = element;
    let depth = 0;
    const MAX_DEPTH = 25;

    while (current && current !== document.body && depth < MAX_DEPTH) {
        if (current.getAttribute('role') === 'article') return current;
        if (current.getAttribute('data-pagelet')?.startsWith('FeedUnit')) return current;
        current = current.parentElement;
        depth++;
    }

    let fallback = element;
    for (let i = 0; i < 15 && fallback.parentElement; i++) {
        fallback = fallback.parentElement;
        if (fallback.className && fallback.className.includes('x1yztbdb')) return fallback;
    }
    return fallback;
}

function locateContainer(element) {
    const byLayout = findPostContainerByLayout(element);
    if (byLayout) return byLayout;
    stats.layoutFallbacks++;
    warn('版面法找不到貼文外框，退回舊邏輯（FB 版面可能改版）。起點元素與祖先鏈（層數|標籤|高度|子節點數）：',
        element, '\n' + layoutChain(element));
    return legacyFindPostContainer(element);
}

// ---------- 掃描 ----------

const labelFirstTry = new WeakMap(); // 尚讀不到文字的標籤：自第一次嘗試起 LABEL_RETRY_MS 內持續重試
const labelGaveUp = new WeakSet();   // 已逾時警告過的標籤（避免重複警告與重複計數）
const postState = new WeakMap();     // profile_name 元素 → { firstSeen, seenPerf, done }
const POST_ANCHOR = '[data-ad-rendering-role="profile_name"]';

// 記錄貼文「首次出現」的時間點，用來量測「貼文出現 → 標籤讀到」的落差
function trackPost(anchor) {
    let st = postState.get(anchor);
    if (!st) {
        st = { firstSeen: Date.now(), seenPerf: performance.now(), done: false };
        postState.set(anchor, st);
        stats.posts++;
    }
    return st;
}

function trackPostsIn(root) {
    if (root.matches && root.matches(POST_ANCHOR)) trackPost(root);
    for (const anchor of root.querySelectorAll(POST_ANCHOR)) trackPost(anchor);
}

// 速度診斷：貼文本體出現多久後才讀到標籤、摺疊當下是否已在視窗內
function timingInfo(post, readAt) {
    const anchor = post.querySelector(POST_ANCHOR);
    const st = anchor && postState.get(anchor);
    const rect = post.getBoundingClientRect();
    return {
        postSeenToLabelMs: st ? Math.round(readAt - st.seenPerf) : '未知（貼文在監聽啟動前就存在，或外框內找不到 profile_name）',
        inViewport: rect.bottom > 0 && rect.top < window.innerHeight,
        top: Math.round(rect.top),
        tabHidden: document.hidden
    };
}

const LABEL_SELECTOR = 'span[aria-labelledby]:not([data-fnb-checked])';
const pendingLabels = new Set(); // 插入時 shadow 文字尚未就緒的標籤，逐幀重試
let pendingLoop = false;

// 訊號 A：贊助標籤（shadow 內文字）。回傳 true＝已處理完；false＝文字尚未就緒，稍後重試
function checkLabel(span) {
    if (span.hasAttribute('data-fnb-checked')) return true;

    // 包著「⋯」選單按鈕的 span 不是文字標籤（由 scanAria 處理），略過以免誤計數與誤警告
    if (span.querySelector(ARIA_SELECTOR)) {
        span.setAttribute('data-fnb-checked', 'menu');
        return true;
    }

    const readAt = performance.now();
    let { text, roots, templates } = readShadowText(span);
    if (!roots && !templates) text = (span.textContent || '').trim(); // 非 shadow 的純文字後備

    if (!text) {
        const first = labelFirstTry.get(span) || Date.now();
        labelFirstTry.set(span, first);
        if (Date.now() - first < CONFIG.LABEL_RETRY_MS) return false;
        // 逾時不再永久放棄：不標記 checked，讓整頁安全網掃描日後繼續重試；只在第一次逾時時計數與警告
        if (!labelGaveUp.has(span)) {
            labelGaveUp.add(span);
            stats.labelCandidates++;
            const target = (span.getAttribute('aria-labelledby') || '').split(/\s+/)
                .map(id => (document.getElementById(id) || {}).textContent).filter(Boolean).join(' | ');
            warn(`標籤在 ${CONFIG.LABEL_RETRY_MS}ms 內讀不到文字（shadowRoots=${roots} templates=${templates}），之後仍會重試。` +
                ` aria-labelledby 指向的元素文字：「${target || '（找不到）'}」 outerHTML 前 200 字：${span.outerHTML.slice(0, 200)} 元素：`, span);
        }
        return true;
    }

    // 若 labelFirstTry 有紀錄，代表插入當下讀不到、是重試後才讀到（可用來評估速度）
    const retriedMs = labelFirstTry.has(span) ? Date.now() - labelFirstTry.get(span) : 0;
    if (!labelGaveUp.has(span)) stats.labelCandidates++; // 先前逾時時已計過
    stats.labelsRead++;
    // 'shadow'＝貼文標頭的 shadow 標籤（代表該貼文已完成延遲載入）；'plain'＝一般文字（如連結卡片標題）
    span.setAttribute('data-fnb-checked', (roots || templates) ? 'shadow' : 'plain');
    log(`標籤已讀取：「${text}」 shadowRoots=${roots} templates=${templates} ${retriedMs ? `（重試 ${retriedMs}ms 後才讀到）` : '（插入當下即讀到）'}`);

    if (isSponsoredText(text)) {
        log('🎯 Detected Sponsored Label', text);
        const post = locateContainer(span);
        if (post) {
            const timing = timingInfo(post, readAt);
            if (post.classList.contains('fnb-noise-post') || post.classList.contains('fnb-revealed')) {
                log('標籤命中，但外框已被 aria 提早訊號先摺疊（不重複計數）', timing);
            } else {
                stats.adHits++;
                // 這則廣告在標籤命中當下，貼文內是否本來就有 aria 提早訊號？（用來評估提早訊號的涵蓋率）
                timing.ariaSignalPresent = !!findAriaSponsored(post);
                applyBlur(post, "贊助廣告 (Sponsored)");
                log('摺疊外框：', describeNode(post), post);
                log('⏱ 速度診斷：', { ...timing, labelToFoldMs: Math.round(performance.now() - readAt) });
            }
        }
    }
    return true;
}

function schedulePending() {
    if (pendingLoop || !pendingLabels.size) return;
    pendingLoop = true;
    requestAnimationFrame(() => {
        pendingLoop = false;
        for (const span of pendingLabels) {
            if (!span.isConnected || checkLabel(span)) pendingLabels.delete(span);
        }
        schedulePending();
    });
}

// root 預設為整份文件；observer 只傳入剛插入的節點，同步處理、不等頁面安靜
function scanLabels(root = document) {
    const spans = [];
    if (root !== document && root.matches && root.matches(LABEL_SELECTOR)) spans.push(root);
    spans.push(...root.querySelectorAll(LABEL_SELECTOR));
    for (const span of spans) {
        if (!checkLabel(span)) pendingLabels.add(span);
    }
    schedulePending();
}

function ariaSponsoredEl(el) {
    return !!(el.matches && el.matches(ARIA_SELECTOR) && ariaLabelIsSponsored(el.getAttribute('aria-label')));
}

function findAriaSponsored(root) {
    if (ariaSponsoredEl(root)) return root;
    for (const el of root.querySelectorAll(ARIA_SELECTOR)) {
        if (ariaSponsoredEl(el)) return el;
    }
    return null;
}

// 訊號 A'：選單按鈕 aria-label 含「贊助內容」。隨貼文殼層出現，不必等延遲載入的標籤，所以最早
function scanAria(root = document) {
    const hits = [];
    if (root !== document && ariaSponsoredEl(root)) hits.push(root);
    for (const el of root.querySelectorAll(ARIA_SELECTOR)) {
        if (ariaSponsoredEl(el)) hits.push(el);
    }
    for (const el of hits) {
        if (el.closest('.fnb-noise-post, .fnb-revealed')) continue; // 已處理，避免重複讀版面
        const readAt = performance.now();
        const post = locateContainer(el);
        if (!post || post.classList.contains('fnb-noise-post') || post.classList.contains('fnb-revealed')) continue;
        stats.adHits++;
        stats.ariaHits++;
        const timing = timingInfo(post, readAt);
        log('🎯 Detected Sponsored aria-label（貼文殼層階段即命中）', el.getAttribute('aria-label'));
        applyBlur(post, "贊助廣告 (Sponsored)");
        log('摺疊外框：', describeNode(post), post);
        log('⏱ 速度診斷（aria 提早訊號）：', { ...timing, signalToFoldMs: Math.round(performance.now() - readAt) });
    }
}

// 訊號 B（與語言無關）：貼文副標列缺少可見時間。僅用來偵測「標籤格式可能又變了」，不直接摺疊
function scanPosts() {
    const now = Date.now();
    for (const anchor of document.querySelectorAll(POST_ANCHOR)) {
        const st = trackPost(anchor);
        if (st.done || now - st.firstSeen < CONFIG.SETTLE_MS) continue;

        if (!st.post) st.post = locateContainer(anchor); // 只算一次，避免每輪重讀版面
        const post = st.post;
        if (!post) { st.done = true; continue; }

        // FB 延遲載入：貼文殼層可能存在十幾秒才補上標籤。標頭 shadow 標籤尚未載入時，
        // 「缺時間」只是還沒載入、不是真的缺，不能判定衝突，等載入後再評估
        if (!post.querySelector('span[data-fnb-checked="shadow"]')) continue;
        st.done = true;

        const handled = post.classList.contains('fnb-noise-post') || post.classList.contains('fnb-revealed');
        const hasTime = !!post.querySelector('span[aria-hidden="true"][id]');
        if (!hasTime && !handled) {
            stats.conflicts++;
            // 貼文元素與特徵摘要僅印在本機 Console 供開發者檢查，不進診斷、不上傳
            warn('訊號不一致：貼文缺少時間文字，但贊助標籤未命中（可能是新標籤格式、新語言，或該類貼文本來就沒有時間）。貼文特徵：',
                postContext(post), post);
        }
    }
}

// 各階段獨立 try/catch：任何一階段出錯都印出階段名稱與完整堆疊，且不影響其他階段
function safely(phase, fn) {
    try {
        fn();
    } catch (e) {
        stats.errors++;
        pushDebug('ERROR', `「${phase}」階段發生例外：`, [e]);
        console.error(`[FNB] 「${phase}」階段發生例外：${e && e.message}\n`, e);
    }
}

function scan() {
    safely('scanAria', () => scanAria());
    safely('scanLabels', () => scanLabels());
    safely('scanPosts', () => scanPosts());
    safely('checkHealth', () => checkHealth());
}

// ---------- 失效偵測 ----------

function evaluateHealth(s) {
    const reasons = [];
    if (s.labelCandidates >= 10 && s.labelsRead === 0) reasons.push('shadow-unreadable');
    if (s.conflicts >= 2) reasons.push('signal-conflict');
    if (s.layoutFallbacks >= 2) reasons.push('container-fallback');
    if (s.posts >= 40 && s.adHits === 0) reasons.push('zero-hits');
    if (s.errors >= 1) reasons.push('exception');
    return reasons;
}

let bannerShown = false;
let currentReasons = [];

function checkHealth() {
    if (bannerShown) return;
    const reasons = evaluateHealth(stats);
    if (!reasons.length) return;
    bannerShown = true; // 先佔位，避免非同步期間重複觸發
    currentReasons = reasons;
    warn('擋廣告功能可能失效。觸發原因與統計：', reasons, stats);
    for (const r of reasons) warn(`  • ${r}：${REASON_HELP[r]}`);
    expandDebugPanel();
    maybeShowBanner(reasons);
}

function buildDiagnostics(reasons) {
    let version = 'unknown';
    try { version = chrome.runtime.getManifest().version; } catch (e) { /* ignore */ }
    const chromeVer = (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || 'unknown';
    return [
        `擴充版本: ${version}`,
        `Chrome: ${chromeVer}`,
        `語言: ${navigator.language}`,
        `觸發原因: ${reasons.join(', ')}`,
        `統計: ${JSON.stringify(stats)}`
    ].join('\n');
}

// 完整訊息：含各事件的貼文特徵、祖先鏈、例外堆疊。僅顯示在本機偵錯面板／複製用，不進 GitHub Issue 預填內容
function buildFullDetails() {
    return [
        buildDiagnostics(currentReasons),
        '',
        '=== 失效原因說明 ===',
        ...(currentReasons.length
            ? currentReasons.map(r => `• ${r}：${REASON_HELP[r] || '（無說明）'}`)
            : ['（目前尚未觸發失效判斷）']),
        '',
        '=== 事件紀錄（時間順序：LOG／WARN／ERROR）===',
        ...(debugEntries.length ? debugEntries.map(e => e.text) : ['（無）'])
    ].join('\n');
}

// ---------- 偵錯面板（測試模式）：即時顯示所有 log／warn／error ----------

function schedulePanelRender() {
    if (!panel || panelRenderScheduled) return;
    panelRenderScheduled = true;
    requestAnimationFrame(() => {
        panelRenderScheduled = false;
        renderPanel();
    });
}

function renderPanel() {
    if (!panel) return;
    const body = panel.body;
    const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    body.textContent = '';
    for (const e of debugEntries) {
        const line = document.createElement('div');
        line.className = e.level;
        line.textContent = e.text;
        body.append(line);
    }
    panel.counts.textContent = `warn ${debugCounts.WARN} · error ${debugCounts.ERROR} · 廣告 ${stats.adHits} · 貼文 ${stats.posts}`;
    if (nearBottom) body.scrollTop = body.scrollHeight;
}

function expandDebugPanel() {
    if (!panel) return;
    panel.box.classList.remove('collapsed');
    panel.toggle.textContent = '收合';
}

function createDebugPanel() {
    if (panel || document.getElementById('fnb-debug-host')) return;
    const host = document.createElement('div');
    host.id = 'fnb-debug-host';
    const root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
        .box { position: fixed; right: 12px; bottom: 12px; z-index: 2147483646; width: min(640px, 92vw);
               background: #1f2937; color: #e5e7eb; font: 12px/1.5 ui-monospace, Menlo, monospace;
               border: 1px solid #4b5563; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.4); }
        .head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px;
                background: #111827; border-radius: 8px 8px 0 0; }
        .title { font-weight: 600; margin-right: auto; }
        .counts { color: #9ca3af; }
        button { font: inherit; cursor: pointer; border: 1px solid #6b7280; background: transparent;
                 color: #e5e7eb; border-radius: 4px; padding: 1px 8px; }
        button:hover { background: rgba(255,255,255,.12); }
        .body { max-height: 40vh; overflow: auto; padding: 4px 8px; user-select: text; }
        .body div { white-space: pre-wrap; word-break: break-all; border-bottom: 1px solid #374151; padding: 2px 0; }
        .LOG { color: #d1d5db; } .WARN { color: #fbbf24; } .ERROR { color: #f87171; }
        .collapsed .body { display: none; }
    `;

    const box = document.createElement('div');
    box.className = 'box';

    const head = document.createElement('div');
    head.className = 'head';
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = '🛡️ FNB 偵錯（測試模式，僅本機顯示）';
    const counts = document.createElement('span');
    counts.className = 'counts';

    const copy = document.createElement('button');
    copy.textContent = '複製全部';
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(buildFullDetails());
            copy.textContent = '已複製';
        } catch (e) {
            copy.textContent = '複製失敗（請手動選取）';
        }
        setTimeout(() => { copy.textContent = '複製全部'; }, 2000);
    };

    const clear = document.createElement('button');
    clear.textContent = '清除';
    clear.onclick = () => {
        debugEntries.length = 0;
        debugCounts.WARN = 0;
        debugCounts.ERROR = 0;
        renderPanel();
    };

    const toggle = document.createElement('button');
    toggle.textContent = '收合';
    toggle.onclick = () => {
        const collapsed = box.classList.toggle('collapsed');
        toggle.textContent = collapsed ? '展開' : '收合';
    };

    const body = document.createElement('div');
    body.className = 'body';

    head.append(title, counts, copy, clear, toggle);
    box.append(head, body);
    root.append(style, box);
    document.documentElement.appendChild(host);

    panel = { host, box, body, counts, toggle };
    renderPanel();
}

function reportUrl(diagnostics) {
    const title = '[失效回報] 擋廣告功能可能失效';
    const body = `請描述你看到的狀況（請勿貼上個人貼文內容）：\n\n\n---\n自動診斷（僅含計數，不含貼文內容）：\n\`\`\`\n${diagnostics}\n\`\`\``;
    return `${CONFIG.REPO_ISSUES_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

async function maybeShowBanner(reasons) {
    let version = 'unknown';
    try { version = chrome.runtime.getManifest().version; } catch (e) { /* ignore */ }
    if (CONFIG.VERBOSE_BANNER) {
        showBanner(reasons); // 測試期：不套用冷卻，每次都顯示
        return;
    }
    try {
        const { fnbNotice } = await chrome.storage.local.get('fnbNotice');
        if (fnbNotice && fnbNotice.version === version
            && Date.now() - fnbNotice.at < CONFIG.NOTICE_COOLDOWN_MS) {
            return; // 冷卻中
        }
        await chrome.storage.local.set({ fnbNotice: { version, at: Date.now() } });
    } catch (e) {
        // storage 不可用：退化為每次載入頁面最多提醒一次
    }
    showBanner(reasons);
}

// 橫幅掛在自建 shadow root，避免被 FB 樣式污染；全程用 textContent，不用 innerHTML
function showBanner(reasons) {
    const diagnostics = buildDiagnostics(reasons);
    const host = document.createElement('div');
    host.id = 'fnb-banner-host';
    const root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
        .bar { position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;
               max-height: 90vh; overflow: auto;
               background: #b45309; color: #fff; font: 14px/1.5 system-ui, sans-serif;
               padding: 10px 16px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
        .msg { flex: 1 1 280px; }
        button { font: inherit; cursor: pointer; border: 1px solid #fff; background: transparent;
                 color: #fff; border-radius: 6px; padding: 4px 10px; }
        button:hover { background: rgba(255,255,255,.2); }
        details { flex-basis: 100%; }
        pre { margin: 6px 0 0; white-space: pre-wrap; background: rgba(0,0,0,.25);
              padding: 8px; border-radius: 6px; font-size: 12px; }
    `;

    const bar = document.createElement('div');
    bar.className = 'bar';

    const msg = document.createElement('span');
    msg.className = 'msg';
    msg.textContent = `⚠️ 擋廣告功能可能已失效，請聯繫開發人員。（原因：${reasons.join('、')}）`
        + (CONFIG.VERBOSE_BANNER ? ' 完整訊息請見右下角偵錯面板。' : '');

    const report = document.createElement('button');
    report.textContent = '回報問題';
    report.onclick = () => window.open(reportUrl(diagnostics), '_blank', 'noopener');

    const copy = document.createElement('button');
    copy.textContent = '複製診斷資訊';
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(diagnostics);
            copy.textContent = '已複製';
        } catch (e) {
            copy.textContent = '複製失敗';
        }
    };

    const close = document.createElement('button');
    close.textContent = '關閉';
    close.onclick = () => host.remove();

    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = '將送出的診斷內容（僅計數，不含貼文內容）';
    const pre = document.createElement('pre');
    pre.textContent = diagnostics;
    details.append(summary, pre);

    bar.append(msg, report, copy, close, details);
    root.append(style, bar);
    document.documentElement.appendChild(host);
}

function applyBlur(node, reason) {
    // Avoid double blocking
    if (node.classList.contains('fnb-noise-post')) return;

    // Skip if we accidentally grabbed the whole body
    if (node === document.body || node.tagName === 'HTML') return;

    node.classList.add('fnb-noise-post');

    const label = document.createElement('div');
    label.className = 'fnb-warning-label';
    label.innerHTML = `<span>🛡️ [已摺疊] ${reason} (點擊查看)</span>`;

    // Toggle function
    const toggleVisibility = (e) => {
        e.stopPropagation();
        e.preventDefault();

        if (node.classList.contains('fnb-revealed')) {
            node.classList.remove('fnb-revealed');
            node.classList.add('fnb-noise-post');
            node.style.cursor = 'pointer';
        } else {
            node.classList.remove('fnb-noise-post');
            node.classList.add('fnb-revealed');
            node.style.cursor = 'pointer';
        }
    };

    // Attach click handler to both label AND the post itself
    label.onclick = toggleVisibility;
    node.onclick = toggleVisibility;
    node.style.cursor = 'pointer';

    if (getComputedStyle(node).position === 'static') {
        node.style.position = 'relative';
    }

    node.appendChild(label);
    log(`✅ BLOCKED: ${reason}`);
}

function init() {
    if (CONFIG.VERBOSE_BANNER) createDebugPanel();
    let version = 'unknown';
    try { version = chrome.runtime.getManifest().version; } catch (e) { /* ignore */ }
    log(`啟動 v${version}｜chrome.dom.openOrClosedShadowRoot 可用=${!!(typeof chrome !== 'undefined' && chrome.dom && chrome.dom.openOrClosedShadowRoot)}｜設定：`, CONFIG);
    scan();
    // 動態載入時，在節點「剛插入」的當下就處理：MutationObserver callback 是 microtask，
    // 在繪製之前執行，所以只掃 addedNodes、同步判斷同步摺疊，廣告才有機會不被看到。
    // 不用 debounce／節流：FB 的 DOM 持續變動，延後處理只會讓廣告先露出。
    // 低頻 interval 作安全網（掃整份文件，並評估需等 SETTLE_MS 的「缺時間」訊號）
    new MutationObserver((records) => {
        safely('observer', () => {
            for (const record of records) {
                if (record.type === 'attributes') { // aria-label 在節點插入後才被設定的情況
                    scanAria(record.target);
                    continue;
                }
                for (const node of record.addedNodes) {
                    if (node.nodeType !== 1) continue;
                    trackPostsIn(node);
                    scanAria(node);   // 最早的訊號：貼文殼層的選單按鈕 aria-label
                    scanLabels(node); // 其次：標頭 shadow 標籤
                }
            }
        });
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
    setInterval(scan, CONFIG.SCAN_INTERVAL_MS);
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
}

// 供 node --test 使用；瀏覽器 content script 環境沒有 module，此段不會執行
if (typeof module !== 'undefined') {
    module.exports = { isSponsoredText, ariaLabelIsSponsored, findPostContainerByLayout, evaluateHealth, reportUrl, readShadowText, LAYOUT };
}
