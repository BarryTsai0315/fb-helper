// Facebook Noise Blocker - Linus Torvalds Edition
// "Talk is cheap. Show me the code."
// FINAL STRATEGY: The "Zan-Zhu" Hunter

console.log("FB Noise Blocker: Active.");

const CONFIG = {
    DEBUG: true, // Keep debug on for now to see results
    SCAN_INTERVAL_MS: 1500
};

function log(msg, ...args) {
    if (CONFIG.DEBUG) console.log(`[FNB] ${msg}`, ...args);
}

// Find the post container by traversing up from the sponsored label
function findPostContainer(element) {
    let current = element;
    let depth = 0;

    // Configurable depth limit
    const MAX_DEPTH = 25;

    while (current && current !== document.body && depth < MAX_DEPTH) {
        // 1. Standard Article Role
        if (current.getAttribute('role') === 'article') {
            return current;
        }

        // 2. Data Pagelet (FeedUnit)
        if (current.getAttribute('data-pagelet')?.startsWith('FeedUnit')) {
            return current;
        }

        // 3. Fallback: Class-based heuristics (FB classes change, but some structure remains)
        // If we hit a very large container without a role, it might be the card
        // Note: This is risky, but better than doing nothing if role is missing

        current = current.parentElement;
        depth++;
    }

    // If we can't find a standard article, return the 15th parent
    // (heuristic based on typical FB DOM depth for sponsored labels)
    // or the element itself if we failed completely (just hide the label as last resort)
    let fallback = element;
    for(let i=0; i<15 && fallback.parentElement; i++) {
        fallback = fallback.parentElement;
        // Stop if we hit a likely container boundary
        if (fallback.className && fallback.className.includes('x1yztbdb')) { // Common wrapper class
             return fallback;
        }
    }
    return fallback;
}

// The Hunter Function
function huntAndBlock() {
    const spans = document.getElementsByTagName('span');

    for (let i = 0; i < spans.length; i++) {
        const span = spans[i];

        // Optimization: Skip already checked spans
        if (span.hasAttribute('data-fnb-checked')) continue;

        // Check 1: Is this a "贊" (Zan)?
        if (span.innerText === '贊') {
            // Found a potential start. Look at parent for "助" (Zhu)
            // The structure is usually: Container -> [Span(贊), Span(garbage), Span(助)]
            // Or Container -> Flex -> [Span(贊), Span(助)]

            let parent = span.parentElement;
            let foundZhu = false;

            // Look up to 3 levels for the partner character
            for(let level=0; level < 3; level++) {
                if(!parent) break;
                if(parent.innerText.includes('助')) {
                    foundZhu = true;
                    // Double check it's not a false positive (e.g. "贊助商")
                    // Real sponsored label usually contains ONLY these chars + garbage
                    break;
                }
                parent = parent.parentElement;
            }

            if (foundZhu) {
                // Confirm match
                span.setAttribute('data-fnb-checked', 'true');
                log("🎯 Detected Sponsored Label (Split 'Zan-Zhu')");

                // Find and block the post
                const post = findPostContainer(span);
                if (post) {
                    applyBlur(post, "贊助廣告 (Sponsored)");
                }
            }
        }

        // Check 2: Direct "Sponsored" text (English)
        if (span.innerText.includes('Sponsored')) {
             // Only block if it looks like a label (short length)
             if (span.innerText.length < 20) {
                 span.setAttribute('data-fnb-checked', 'true');
                 const post = findPostContainer(span);
                 if (post) applyBlur(post, "Sponsored Post");
             }
        }
    }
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
    // Run the hunter frequently
    setInterval(huntAndBlock, CONFIG.SCAN_INTERVAL_MS);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
