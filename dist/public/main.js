'use strict';

{
    // ============================================
    // === Options 界面：排序插件總開關 ===
    // ============================================
    const STORAGE_KEY_SORT_ENABLED = 'hfs_fixed_folder_order_enabled';
    const TOGGLE_ID = 'fixed-folder-order-toggle';

    function isLocalStorageSupported() {
        try {
            localStorage.setItem('__t', '1');
            localStorage.removeItem('__t');
            return true;
        } catch (e) {
            return false;
        }
    }

    function getSortEnabled() {
        if (!isLocalStorageSupported()) return true;
        const val = localStorage.getItem(STORAGE_KEY_SORT_ENABLED);
        return val === null ? true : val === 'true';   // 默認開啟
    }

    function setSortEnabled(value) {
        if (isLocalStorageSupported()) {
            localStorage.setItem(STORAGE_KEY_SORT_ENABLED, value ? 'true' : 'false');
        }
    }

    // 向 Options 對話框注入開關
    function insertSortToggle() {
        const optionsDialog = document.querySelector('.dialog[aria-modal="true"]');
        if (!optionsDialog || document.getElementById(TOGGLE_ID)) return;

        const themeSelect = document.getElementById('option-theme');
        if (!themeSelect) return;

        const toggleHTML = `
          <div id="${TOGGLE_ID}" style="display:block;margin-top:1em">
            <label style="display:block;cursor:pointer">
              <input type="checkbox" id="fixed-folder-order-checkbox">
              Enable Custom Sorting
            </label>
          </div>
        `;
        themeSelect.insertAdjacentHTML('afterend', toggleHTML);

        const checkbox = document.getElementById('fixed-folder-order-checkbox');
        checkbox.checked = getSortEnabled();
        checkbox.addEventListener('change', (e) => {
            setSortEnabled(e.target.checked);
            if (typeof HFS.reloadList === 'function') HFS.reloadList();
        });
    }

    // 監聽 Options 對話框出現
    function initOptionsObserver() {
        const observer = new MutationObserver(() => {
            const title = document.querySelector('.dialog-title')?.textContent || '';
            if (title.includes('Options')) {
                setTimeout(insertSortToggle, 100);
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(initOptionsObserver, 500));
    } else {
        setTimeout(initOptionsObserver, 500);
    }

    // ============================================
    // === 原有排序邏輯 ===
    // ============================================
    function getConfig() {
        return HFS.getPluginConfig()
    }

    function wildcardToRegex(pattern) {
        const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
        return new RegExp('^' + escaped.replace(/\*/g, '.*') + '$', 'i')
    }

    function getPatternsFromConfig(configKey) {
        const cfg = getConfig()
        return String(cfg[configKey] || '')
            .split(/\r?\n/)
            .map(x => x.trim())
            .filter(Boolean)
            .map(pattern => ({
                pattern,
                regex: wildcardToRegex(pattern)
            }))
    }

    function getFirstMatchingIndex(name, patterns) {
        for (let i = 0; i < patterns.length; i++) {
            if (patterns[i].regex.test(name))
                return i
        }
        return -1
    }

    function shouldHandle() {
        const cfg = getConfig()
        if (cfg.scope === 'global') return true
        return (HFS.state.uri || '/') === '/'
    }

    function isCommentOrderEnabled() {
        const cfg = getConfig()
        return cfg.commentOrderEnabled === true
    }

    function getTagPrefix(tag) {
        if (!tag) return ''
        const match = tag.match(/^(.+?)(\d*)$/)
        return match ? match[1] : tag
    }

    HFS.onEvent('sortCompare', ({ a, b }) => {
        // 開關關閉時不介入排序，返回 0 交給原生邏輯
        if (!getSortEnabled()) return 0

        if (!shouldHandle()) return 0

        const nameA = a.n || a.name || ''
        const nameB = b.n || b.name || ''

        const isFolderA = !!(a.isFolder || a.p === 'd')
        const isFolderB = !!(b.isFolder || b.p === 'd')

        // 1. FOLDER FIRST
        if (isFolderA && !isFolderB) return -1
        if (!isFolderA && isFolderB) return 1

        // 2. DESCRIPT.ION TAG ORDER
        if (isCommentOrderEnabled()) {
            const tagPatterns = getPatternsFromConfig('commentOrder')

            if (tagPatterns.length > 0) {
                // 直接使用 HFS 原生提供的 comment 屬性
                const aTag = a.comment || ''
                const bTag = b.comment || ''

                const aTagPrefix = getTagPrefix(aTag)
                const bTagPrefix = getTagPrefix(bTag)

                const aTagIndex = getFirstMatchingIndex(aTagPrefix, tagPatterns)
                const bTagIndex = getFirstMatchingIndex(bTagPrefix, tagPatterns)

                const aHasTag = aTagIndex !== -1
                const bHasTag = bTagIndex !== -1

                if (aHasTag && !bHasTag) return -1
                if (!aHasTag && bHasTag) return 1

                if (aHasTag && bHasTag) {
                    if (aTagIndex !== bTagIndex) {
                        return aTagIndex - bTagIndex
                    }
                    return 0
                }
            }
        }

        // 3. FOLDER ORDER / FILE ORDER
        const orderConfigKey = isFolderA ? 'fixedOrder' : 'fileOrder'
        const orderPatterns = getPatternsFromConfig(orderConfigKey)

        if (orderPatterns.length > 0) {
            const aIndex = getFirstMatchingIndex(nameA, orderPatterns)
            const bIndex = getFirstMatchingIndex(nameB, orderPatterns)

            const aInOrder = aIndex !== -1
            const bInOrder = bIndex !== -1

            if (aInOrder && !bInOrder) return -1
            if (!aInOrder && bInOrder) return 1
            if (aInOrder && bInOrder) return aIndex - bIndex
        }

        return 0
    })
}