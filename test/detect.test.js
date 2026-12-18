// 執行：node --test test/detect.test.js
const test = require('node:test');
const assert = require('node:assert');
const { isSponsoredText, ariaLabelIsSponsored, findPostContainerByLayout, evaluateHealth, reportUrl, readShadowText } = require('../content.js');

// 以假節點重現 Console 實測鏈（depth 0 為標籤，往上為祖先）；heights/kids 取自 2026-10-01 實測
function buildChain(spec) {
    const nodes = spec.map(([h, kids]) => ({
        tagName: 'DIV', parentElement: null,
        children: { length: kids },
        getBoundingClientRect: () => ({ height: h })
    }));
    nodes.forEach((n, i) => { n.parentElement = nodes[i + 1] || null; });
    return nodes;
}

const MEASURED = [
    [20, 1], [20, 1], [16, 1], [45, 2], [35, 1], [48, 4], [48, 1], [760, 4], [760, 1], [760, 1],
    [760, 24], [760, 1], [760, 1], [760, 1], [760, 1], [0, 1], [760, 1], [760, 1], [760, 1], [760, 1],
    [760, 1], [760, 1], [760, 1], [760, 1], [760, 1], [760, 1], [18721, 38], [18721, 3], [18721, 1], [18983, 4]
];

test('贊助標籤：多語詞庫命中', () => {
    for (const t of ['贊助', '赞助', 'Sponsored', 'sponsored', ' Gesponsert ', '広告']) {
        assert.strictEqual(isSponsoredText(t), true, t);
    }
});

test('贊助標籤：時間、CTA、一般文字不誤中', () => {
    for (const t of ['3天', '3天前', '21小時前', 'Learn More', '來去逛逛', '', null, '這是一段很長的貼文內容超過二十個字所以不應該被當成標籤文字處理']) {
        assert.strictEqual(isSponsoredText(t), false, String(t));
    }
});

test('貼文外框：實測鏈命中第 25 層（feed 的直接子節點）', () => {
    const chain = buildChain(MEASURED);
    assert.strictEqual(findPostContainerByLayout(chain[0]), chain[25]);
});

test('貼文外框：不誤中 header（第 6 層，高 48）與同高度的內層（第 10 層）', () => {
    const chain = buildChain(MEASURED);
    const found = findPostContainerByLayout(chain[0]);
    assert.notStrictEqual(found, chain[6]);
    assert.notStrictEqual(found, chain[10]);
});

test('貼文外框：找不到 feed 結構時回傳 null', () => {
    const chain = buildChain([[300, 1], [300, 1], [300, 1]]);
    assert.strictEqual(findPostContainerByLayout(chain[0]), null);
});

test('失效判斷：各徵兆門檻', () => {
    const ok = { labelCandidates: 5, labelsRead: 5, posts: 10, adHits: 0, conflicts: 0, layoutFallbacks: 0 };
    assert.deepStrictEqual(evaluateHealth(ok), []);
    assert.deepStrictEqual(evaluateHealth({ ...ok, labelCandidates: 10, labelsRead: 0 }), ['shadow-unreadable']);
    assert.deepStrictEqual(evaluateHealth({ ...ok, conflicts: 2 }), ['signal-conflict']);
    assert.deepStrictEqual(evaluateHealth({ ...ok, layoutFallbacks: 2 }), ['container-fallback']);
    assert.deepStrictEqual(evaluateHealth({ ...ok, posts: 40, adHits: 0 }), ['zero-hits']);
    assert.deepStrictEqual(evaluateHealth({ ...ok, posts: 40, adHits: 1 }), []);
    assert.deepStrictEqual(evaluateHealth({ ...ok, errors: 1 }), ['exception']);
    assert.deepStrictEqual(evaluateHealth({ ...ok, errors: 0 }), []);
});

test('回報連結：指向 repo issues，且內容已編碼', () => {
    const url = reportUrl('統計: {"posts":3}');
    assert.ok(url.startsWith('https://github.com/BarryTsai0315/fb-helper/issues/new?title='));
    assert.ok(!url.includes(' '));
    assert.ok(decodeURIComponent(url).includes('統計: {"posts":3}'));
});

test('讀取標籤：初次載入貼文的惰性 <template shadowrootmode> 也讀得到（chrome.dom 讀不到時）', () => {
    const tpl = { tagName: 'TEMPLATE', hasAttribute: () => true, content: { textContent: '贊助' } };
    const root = { tagName: 'SPAN', shadowRoot: null, querySelectorAll: () => [tpl] };
    const r = readShadowText(root);
    assert.strictEqual(r.text, '贊助');
    assert.strictEqual(r.templates, 1);
    assert.strictEqual(r.roots, 0);
});

test('讀取標籤：真正的 shadow root 優先，且不重複讀 template', () => {
    const child = { tagName: 'SPAN', shadowRoot: { textContent: 'Sponsored' }, querySelectorAll: () => [] };
    const root = { tagName: 'SPAN', shadowRoot: null, querySelectorAll: () => [child] };
    const r = readShadowText(root);
    assert.strictEqual(r.text, 'Sponsored');
    assert.strictEqual(r.roots, 1);
    assert.strictEqual(r.templates, 0);
});

test('提早訊號：選單按鈕 aria-label 含「贊助內容」／Sponsored 才命中', () => {
    for (const l of ['開啟MongoDB贊助內容的功能表', '開啟Tripool 旅步贊助內容的功能表', 'Open menu for Sponsored content']) {
        assert.strictEqual(ariaLabelIsSponsored(l), true, l);
    }
});

test('提早訊號：一般貼文選單與含「廣告」的粉專名稱不誤中', () => {
    for (const l of ['對火星軍情局的這則貼文採取的動作', '對Doggo Studio 多狗工作室的這則貼文採取的動作',
        '對廣告狂人粉絲團的這則貼文採取的動作', '', null]) {
        assert.strictEqual(ariaLabelIsSponsored(l), false, String(l));
    }
});
