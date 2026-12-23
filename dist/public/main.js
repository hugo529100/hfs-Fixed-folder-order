'use strict';
/* Fixed-folder-order — 前端部分 (v3.5)
 *
 * 這個檔案是在「瀏覽器」裡執行，跟 HFS 主機是 Windows 還是 Linux 沒有直接關係。
 * 既然如此，它就不該依賴任何「只在某種環境剛好成立」的東西。舊版有三個弱點，
 * 在 Linux/ARM 或換了瀏覽器之後都可能讓整個排位「靜默失效」：
 *
 *  1. 設定值：舊版在「排序當下」才呼叫 HFS.getPluginConfig()。那個函式是靠
 *     Error().stack 去猜「現在是哪個插件在問」（HFS 的 getPluginKey），
 *     保證正確的時機只有插件腳本被解析的那一刻；在排序回呼裡呼叫很容易拿到 {}，
 *     於是 fixedOrder 變成空的 → 自訂順序全部不比 → 看起來就是「沒效果」。
 *     → 新版先讀 window.HFS.plugins['Fixed-folder-order']（HFS 一定把標了
 *       frontend:true 的設定塞進這個物件），真的沒有才退回 getPluginConfig()，
 *       而且只呼叫一次並快取。
 *
 *  2. 排序事件：舊版用 HFS.onEvent()（註冊時同樣要通過 getPluginKey 的堆疊猜謎）。
 *     新版直接監聽 HFS hfsEvent 實際發出的 DOM 事件 `hfs.sortCompare`，
 *     把結果 push 進 detail.output —— 這正是 HFS 前端 sort() 用的 .find(Boolean)。
 *
 *  3. 名稱比對：HFS 伺服器對資料夾送的 n 會帶結尾 "/"（"Musics/"），DirEntry 才切掉。
 *     這裡兩邊都防禦：去結尾斜線、只取 basename、NFC 正規化、大小寫不敏感，
 *     所以 Linux 的檔名大小寫敏感也不會漏接。
 *
 *  4. 效能：舊版每次比較都對 localStorage 做「寫→刪→讀」，等於每次比較都碰一次
 *     儲存區；ARM/eMMC 上很可觀。新版只讀一次並快取。
 *
 *  5. 任何例外都包在 try/catch 裡，不會讓整個列表排序壞掉。
 *
 * 現場查修：把插件設定「5. 診斷」→「除錯記錄」打開，瀏覽器 Console 會印出
 * 它拿到哪些設定、看到哪些項目、每次比較的判定；或直接在 Console 執行
 *     __hfsFFO.diagnose()
 */

(function () {
    'use strict';

    var PLUGIN_NAME = 'Fixed-folder-order';
    var VERSION = '3.5';
    var STORAGE_KEY = 'hfs_fixed_folder_order_enabled';
    var TOGGLE_ID = 'fixed-folder-order-toggle';

    // 與 plugin.js 的 defaultValue 一致：只在「設定完全不存在」時墊檔；
    // 使用者把某欄清成空字串時仍然尊重空字串。
    var DEFAULTS = {
        scope: 'global',
        fixedOrderEnabled: true,
        fixedOrder: 'Radio\nMusics\nMovies\nYoutube\nAlbums\nBooks\nTools',
        fileOrderEnabled: false,
        fileOrder: '*.mp4\n*.mp3\n*.jp*g\n*.png\n*.pdf',
        commentOrderEnabled: true,
        commentOrder: 'top\ntop*\nfeatured\nimportant'
    };

    // ============================================================
    // 小工具
    // ============================================================
    function safe(fn, dflt) {
        try { return fn() } catch (e) { return dflt }
    }

    function hfs() {
        return safe(function () { return window.HFS }, null);
    }

    function norm(s) {
        s = (s === undefined || s === null) ? '' : String(s);
        safe(function () { s = s.normalize('NFC') });
        return s;
    }

    function normUri(u) {
        return '/' + norm(u).replace(/^\/+/, '').replace(/\/+$/, '');
    }

    function isArray(v) {
        return Object.prototype.toString.call(v) === '[object Array]';
    }

    // 頁面載入時的網址路徑就是這個站台的根（反代到 /hfs3/ 也成立）
    var ROOT_PATH = safe(function () { return decodeURI(location.pathname) || '/' }, '/');

    // ============================================================
    // Options 界面：排序插件總開關
    // ============================================================
    var storageOk = null;
    function isLocalStorageSupported() {
        if (storageOk !== null) return storageOk;
        storageOk = safe(function () {
            localStorage.setItem('__hfs_ffo_t', '1');
            localStorage.removeItem('__hfs_ffo_t');
            return true;
        }, false);
        return storageOk;
    }

    var enabledCache = null;
    function getSortEnabled() {
        if (enabledCache !== null) return enabledCache;
        if (!isLocalStorageSupported()) { enabledCache = true; return true }
        var val = safe(function () { return localStorage.getItem(STORAGE_KEY) }, null);
        enabledCache = (val === null || val === undefined) ? true : val === 'true';   // 預設開啟
        return enabledCache;
    }

    function setSortEnabled(value) {
        enabledCache = !!value;
        if (isLocalStorageSupported())
            safe(function () { localStorage.setItem(STORAGE_KEY, value ? 'true' : 'false') });
    }

    // 其他視窗改了開關時同步
    safe(function () {
        window.addEventListener('storage', function (e) {
            if (e && e.key === STORAGE_KEY)
                enabledCache = (e.newValue === null) ? true : e.newValue === 'true';
        }, false);
    });

    function insertSortToggle() {
        var optionsDialog = document.querySelector('.dialog[aria-modal="true"]');
        if (!optionsDialog || document.getElementById(TOGGLE_ID)) return;

        var themeSelect = document.getElementById('option-theme');
        if (!themeSelect) return;

        var toggleHTML = ''
            + '<div id="' + TOGGLE_ID + '" style="display:block;margin-top:1em">'
            + '  <label style="display:block;cursor:pointer">'
            + '    <input type="checkbox" id="fixed-folder-order-checkbox">'
            + '    Enable Custom Sorting'
            + '  </label>'
            + '</div>';
        themeSelect.insertAdjacentHTML('afterend', toggleHTML);

        var checkbox = document.getElementById('fixed-folder-order-checkbox');
        if (!checkbox) return;
        checkbox.checked = getSortEnabled();
        checkbox.addEventListener('change', function (e) {
            setSortEnabled(!!(e.target && e.target.checked));
            if (typeof HFS.reloadList === 'function') HFS.reloadList();
        });
    }

    function initOptionsObserver() {
        if (typeof MutationObserver !== 'function') return;
        var observer = new MutationObserver(function () {
            var titleEl = document.querySelector('.dialog-title');
            var title = (titleEl && titleEl.textContent) || '';
            if (title.indexOf('Options') >= 0)
                setTimeout(insertSortToggle, 100);
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', function () { setTimeout(initOptionsObserver, 500) });
    else
        setTimeout(initOptionsObserver, 500);

    // ============================================================
    // 設定讀取（重點：不要靠 getPluginConfig 的堆疊猜謎）
    // ============================================================
    var cfgFallback = null;
    var cfgSource = '';

    function looksLikeConfig(c) {
        return !!c && typeof c === 'object'
            && (c.fixedOrder !== undefined || c.fileOrder !== undefined
                || c.commentOrder !== undefined || c.scope !== undefined
                || c.commentOrderEnabled !== undefined || c.debug !== undefined);
    }

    // 插件資料夾若被改名（Linux 大小寫），HFS.plugins 的鍵就不叫 Fixed-folder-order。
    // 那就掃一遍，找出唯一帶 fixedOrder 的設定。
    function scanPlugins() {
        var all = safe(function () { return hfs() && hfs().plugins }, null);
        if (!all) return null;
        for (var k in all) {
            if (!Object.prototype.hasOwnProperty.call(all, k)) continue;
            var c = all[k];
            if (c && typeof c === 'object'
                && (c.fixedOrder !== undefined || c.commentOrderEnabled !== undefined))
                return c;
        }
        return null;
    }

    function getConfig() {
        // HFS 會把所有 frontend:true 的設定放進 window.HFS.plugins[插件名]
        var live = safe(function () {
            var H = hfs();
            return (H && H.plugins) ? H.plugins[PLUGIN_NAME] : null;
        }, null);
        if (looksLikeConfig(live)) { cfgSource = 'HFS.plugins'; return live }

        if (cfgFallback === null) {
            var scanned = scanPlugins();
            if (looksLikeConfig(scanned)) {
                cfgFallback = scanned;
                cfgSource = 'HFS.plugins(scan)';
            }
            else {
                var c = safe(function () {
                    var H = hfs();
                    return (H && typeof H.getPluginConfig === 'function') ? H.getPluginConfig() : null;
                }, null);
                cfgFallback = looksLikeConfig(c) ? c : {};
                cfgSource = looksLikeConfig(c) ? 'getPluginConfig' : 'none';
            }
        }
        return cfgFallback;
    }

    function rawOf(key) {
        var v = getConfig()[key];
        if (v === undefined) v = DEFAULTS[key];
        if (v === undefined || v === null) return '';
        if (isArray(v)) return v.join('\n');   // 有些環境會把多行設定用陣列送過來
        return String(v);
    }

    function isOn(key) {
        var v = getConfig()[key];
        if (v === undefined) v = DEFAULTS[key];
        return v === true || v === 'true' || v === 1 || v === '1';
    }

    var debugCache = null;
    function isDebug() {
        if (debugCache === null) debugCache = isOn('debug');
        return debugCache;
    }

    function log() {
        if (!isDebug() || typeof console === 'undefined' || !console.log) return;
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[Fixed-folder-order]');
        console.log.apply(console, args);
    }

    // ============================================================
    // 規則編譯（依原始字串快取，設定沒變就不重編）
    // ============================================================
    var patternCache = {};

    function wildcardToRegex(pattern) {
        var p = norm(pattern).trim();
        if (p.slice(-1) === '/') p = p.slice(0, -1);          // 允許清單裡寫 "Musics/"
        var escaped = p.replace(/[.+^${}()|[\]\\]/g, '\\$&'); // 只留 * 當萬用字元
        return new RegExp('^' + escaped.replace(/\*/g, '.*') + '$', 'i');
    }

    function patternsFor(key) {
        var raw = rawOf(key);
        var hit = patternCache[key];
        if (hit && hit.raw === raw) return hit.list;

        var list = [];
        var lines = raw.split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line) continue;
            var rx = safe(function (ln) { return wildcardToRegex(ln) }.bind(null, line), null);
            if (rx) list.push({ raw: line, regex: rx });
        }

        patternCache[key] = { raw: raw, list: list };
        return list;
    }

    function firstMatch(name, patterns) {
        if (!name) return -1;
        for (var i = 0; i < patterns.length; i++)
            if (patterns[i].regex.test(name)) return i;
        return -1;
    }

    // ============================================================
    // 項目欄位（不同 HFS 版本／不同環境都可能給得不一樣）
    // ============================================================
    function entryName(e) {
        if (!e) return '';
        var n = (typeof e.name === 'string' && e.name) ? e.name : e.n;
        n = norm(n);
        if (n.slice(-1) === '/') n = n.slice(0, -1);      // 伺服器對資料夾送 "Musics/"
        if (n.indexOf('/') >= 0) n = n.slice(n.lastIndexOf('/') + 1);
        return n.trim();
    }

    function isFolder(e) {
        if (!e) return false;
        if (e.isFolder === true) return true;
        if (e.isFolder === false) return false;
        // 沒有 isFolder 時的退路：HFS 的資料夾 n 一律以 "/" 結尾
        return typeof e.n === 'string' && e.n.slice(-1) === '/';
    }

    // 註解標籤：沿用舊版 /^(.+?)(\d*)$/ 把 "top1" 收成 "top"，
    // 但先試完整字串，再試收斂後的版本。
    function tagPrefix(comment) {
        var m = /^(.+?)(\d*)$/.exec(comment);
        return m ? m[1] : comment;
    }

    function tagIndex(e, patterns) {
        if (!e) return -1;
        var raw = e.comment;
        if (raw === undefined || raw === null || raw === '') return -1;
        var text = norm(raw);
        var whole = text.trim();
        var i = firstMatch(whole, patterns);
        if (i >= 0) return i;
        i = firstMatch(tagPrefix(whole), patterns);
        if (i >= 0) return i;
        // 多行註解（或結尾帶 \r）：逐行再試一次，取最靠前的標籤
        var lines = text.split(/\r\n|\r|\n/);
        for (var k = 0; k < lines.length; k++) {
            var line = lines[k].trim();
            if (!line) continue;
            var j = firstMatch(line, patterns);
            if (j >= 0) return j;
            j = firstMatch(tagPrefix(line), patterns);
            if (j >= 0) return j;
        }
        return -1;
    }

    // ============================================================
    // 排序範圍
    // ============================================================
    function currentUri() {
        var H = hfs();
        return safe(function () {
            return (H && H.state && H.state.uri) ? String(H.state.uri) : '/';
        }, '/');
    }

    function shouldHandle() {
        var scope = getConfig().scope;
        if (scope === undefined) scope = DEFAULTS.scope;
        // 只有明確設成 'root' 才限制在根目錄；其餘（含 global、空值）一律處理，
        // 寧可多排，也不要像舊版那樣在非 '/' 的部署下靜默不排。
        if (scope !== 'root') return true;
        var cur = currentUri();
        if (cur === '' || cur === '/') return true;
        var override = safe(function () { return window.__hfsFFO_rootUri; }, null);
        var root = override ? String(override) : ROOT_PATH;
        return normUri(cur) === normUri(root);
    }

    // ============================================================
    // 真正在用的比較函式
    // ============================================================
    function compareFixedFolderOrder(a, b) {
        if (!a || !b) return 0;
        if (!getSortEnabled()) return 0;        // 總開關關閉
        if (!shouldHandle()) return 0;

        var folderA = isFolder(a);
        var folderB = isFolder(b);

        // 1. 資料夾優先
        if (folderA && !folderB) return -1;
        if (!folderA && folderB) return 1;

        // 2. DESCRIPT.ION 註解標籤順序
        if (isOn('commentOrderEnabled')) {
            var tagPatterns = patternsFor('commentOrder');
            if (tagPatterns.length) {
                var ta = tagIndex(a, tagPatterns);
                var tb = tagIndex(b, tagPatterns);
                if (ta >= 0 && tb < 0) return -1;
                if (ta < 0 && tb >= 0) return 1;
                if (ta >= 0 && tb >= 0 && ta !== tb) return ta - tb;
                // 同一個標籤時「不要」return 0（舊版就是這樣把第 3 步吃掉），
                // 繼續往下用資料夾／檔案的固定順序細分。
            }
        }

        // 3. 資料夾順序 / 檔案順序（各有獨立開關，預設：資料夾開、檔案關）
        var orderPatterns = null;
        if (folderA) {
            if (isOn('fixedOrderEnabled')) orderPatterns = patternsFor('fixedOrder');
        }
        else {
            if (isOn('fileOrderEnabled')) orderPatterns = patternsFor('fileOrder');
        }
        if (orderPatterns && orderPatterns.length) {
            var ia = firstMatch(entryName(a), orderPatterns);
            var ib = firstMatch(entryName(b), orderPatterns);
            if (ia >= 0 && ib < 0) return -1;
            if (ia < 0 && ib >= 0) return 1;
            if (ia >= 0 && ib >= 0 && ia !== ib) return ia - ib;
        }

        return 0;
    }

    // 除錯用：把「為什麼回這個值」講清楚
    function explain(a, b) {
        var folderA = isFolder(a), folderB = isFolder(b);
        var orderPatterns = null;
        if (folderA) {
            if (isOn('fixedOrderEnabled')) orderPatterns = patternsFor('fixedOrder');
        }
        else {
            if (isOn('fileOrderEnabled')) orderPatterns = patternsFor('fileOrder');
        }
        orderPatterns = orderPatterns || [];
        var tagPatterns = patternsFor('commentOrder');
        return {
            a: entryName(a) + (folderA ? '/' : ''),
            b: entryName(b) + (folderB ? '/' : ''),
            ia: firstMatch(entryName(a), orderPatterns),
            ib: firstMatch(entryName(b), orderPatterns),
            ta: tagIndex(a, tagPatterns),
            tb: tagIndex(b, tagPatterns),
            aComment: a && a.comment,
            bComment: b && b.comment,
            result: safe(function () { return compareFixedFolderOrder(a, b) }, 'ERROR')
        };
    }

    // ============================================================
    // 診斷資料
    // ============================================================
    var diag = {
        version: VERSION,
        samples: [],
        explained: 0,
        errors: 0,
        lastError: null,
        config: function () { return getConfig() },
        source: function () { return cfgSource },
        patterns: function (k) { return patternsFor(k).map(function (p) { return p.raw }) },
        diagnose: function () {
            var withComment = 0;
            for (var i = 0; i < diag.samples.length; i++)
                if (diag.samples[i].comment && diag.samples[i].comment !== '(no comment field)' && diag.samples[i].comment !== '(empty)')
                    withComment++;
            var out = {
                version: VERSION,
                pluginLoaded: true,
                configSource: cfgSource,
                config: getConfig(),
                scope: rawOf('scope'),
                currentUri: currentUri(),
                rootPath: ROOT_PATH,
                sortEnabled: getSortEnabled(),
                folderOrderEnabled: isOn('fixedOrderEnabled'),
                fixedOrder: patternsFor('fixedOrder').map(function (p) { return p.raw }),
                fileOrderEnabled: isOn('fileOrderEnabled'),
                fileOrder: patternsFor('fileOrder').map(function (p) { return p.raw }),
                commentOrderEnabled: isOn('commentOrderEnabled'),
                commentOrder: patternsFor('commentOrder').map(function (p) { return p.raw }),
                // 樣本裡「有 comment」的筆數：0 代表 HFS 根本沒送 comment（伺服器端問題，不是排序邏輯）
                samplesWithComment: withComment + '/' + diag.samples.length,
                samples: diag.samples,
                errors: diag.errors,
                lastError: diag.lastError
            };
            if (typeof console !== 'undefined' && console.log)
                console.log('[Fixed-folder-order] diagnose', out);
            return out;
        }
    };
    window.__hfsFFO = diag;

    function rememberSample(e) {
        if (!e) return;
        var n = entryName(e);
        var c = e.comment === undefined ? '(no comment field)' : e.comment;
        for (var i = 0; i < diag.samples.length; i++)
            if (diag.samples[i].n === n) return;
        if (diag.samples.length >= 12) return;
        diag.samples.push({
            n: n,
            rawN: e.n,
            isFolder: isFolder(e),
            comment: c,
            keys: safe(function () { return Object.keys(e).join(',') }, '')
        });
    }

    // ============================================================
    // 註冊到 HFS 的排序事件
    // HFS 前端的 hfsEvent() 對 document 發 'hfs.<事件>' CustomEvent，
    // detail = { params, output, order }，排序器取 output.find(Boolean)。
    // 直接掛 DOM 事件可以完全避開 getPluginKey 的堆疊解析。
    // ============================================================
    var registered = 'none';

    function onSortCompare(ev) {
        var d = ev && ev.detail;
        if (!d) return;
        var p = (d.params !== undefined) ? d.params : d;   // 保險：舊版可能把 params 當 detail
        var a = p && p.a, b = p && p.b;

        // 一律留少量樣本（10 筆以內，成本可忽略），讓 __hfsFFO.diagnose() 不必先開除錯就能看
        if (diag.samples.length < 10) {
            rememberSample(a);
            rememberSample(b);
        }

        if (isDebug() && diag.explained < 12) {
            diag.explained++;
            log('compare ' + safe(function () { return JSON.stringify(explain(a, b)) }, '?'));
        }

        var result;
        try {
            result = compareFixedFolderOrder(a, b);
        } catch (err) {
            diag.errors++;
            diag.lastError = String((err && err.message) || err);
            if (diag.errors === 1 && typeof console !== 'undefined' && console.error)
                console.error('[Fixed-folder-order] compare failed', err);
            return;
        }
        if (!result) return;
        if (isArray(d.output)) d.output.push(result);
    }

    if (document && typeof document.addEventListener === 'function') {
        document.addEventListener('hfs.sortCompare', onSortCompare, false);
        registered = 'hfs.sortCompare';
    }

    // 保險：萬一某版本不發 DOM 事件，再用官方 API 補一份。
    // 重複 push 無害：排序器對 output 只取第一個非 0 值。
    if (registered === 'none') {
        var H = hfs();
        if (H && typeof H.onEvent === 'function') {
            safe(function () {
                H.onEvent('sortCompare', function (params, extra) {
                    var r = 0;
                    try { r = compareFixedFolderOrder(params && params.a, params && params.b) }
                    catch (e) { return 0 }
                    if (r && extra && isArray(extra.output)) extra.output.push(r);
                    return r;
                });
            });
            registered = 'HFS.onEvent';
        }
    }

    // 載入時把設定解析一次（這也是 getPluginConfig() 唯一可靠的時機），並固定印一行，
    // 方便在 Linux 現場確認「插件到底有沒有載入、設定有沒有拿到」。
    safe(function () {
        var bootCfg = getConfig();
        if (typeof console !== 'undefined' && console.log)
            console.log('[Fixed-folder-order] v' + VERSION + ' ready'
                + ' | config=' + cfgSource
                + ' | scope=' + rawOf('scope')
                + ' | folderOrder=' + isOn('fixedOrderEnabled') + '(' + patternsFor('fixedOrder').length + ')'
                + ' | fileOrder=' + isOn('fileOrderEnabled') + '(' + patternsFor('fileOrder').length + ')'
                + ' | comments=' + isOn('commentOrderEnabled')
                + ' | event=' + registered
                + ' | root=' + ROOT_PATH
                + ' | debug=' + (bootCfg.debug === true));
    });

    log('debug enabled, __hfsFFO.diagnose() available');
})();
