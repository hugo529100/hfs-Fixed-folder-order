exports.version = 3.5
exports.description = "Folders first + DESCRIPT.ION comment tag ordering"
exports.apiRequired = 8.87
exports.repo = "hugo529100/hfs-Fixed-folder-order"
exports.frontend_js = "main.js"

// ============================================================
// 後端：自己讀 DESCRIPT.ION，把 HFS 沒送出來的 comment 補上
// ------------------------------------------------------------
// 為什麼要這樣做？
//   HFS 的 comment 是伺服器端從 descript.ion 讀出來的（src/comments.ts）。
//   這件事在 Linux 上有好幾個地方會靜默失敗，而前端只看得到「comment 是空的」：
//     * config.yaml 的 comments_storage 若被設成 'ion' 之類的非法值，
//       HFS 會判定「不使用 descript.ion」，於是全部項目都沒有 comment。
//     * 檔名大小寫：HFS 只認 descript.ion 與 DESCRIPT.ION，
//       Linux 檔名大小寫敏感，Descript.ion 這種混合大小寫就讀不到。
//     * 權限：HFS 服務使用者對 descript.ion 沒有讀取權（但看得到檔名）。
//     * 換行：CRLF 的 descript.ion 會讓 comment 結尾多一個 \r。
//   所以這裡用 onDirEntry 鉤子（HFS 3.4/3.5 都支援）在送給前端之前補 comment，
//   完全不依賴 HFS 那條路。HFS 已經有 comment 的項目一律不動。
// ============================================================
const fs = require('fs')
const path = require('path')

// Linux 大小寫敏感，所以把常見寫法都試一次
const ION_NAMES = ['descript.ion', 'DESCRIPT.ION', 'Descript.ion', 'Descript.Ion', 'descript.Ion']
const ION_TTL = 3000        // 同一個資料夾 3 秒內只讀一次
const ionCache = new Map()  // dir -> { at, exact, lower }

let getCfg = null
exports.init = api => { getCfg = api && api.getConfig }

function isDebug() {
    try { return !!getCfg && getCfg('debug') === true }
    catch (e) { return false }
}

function decodeIon(buf) {
    // 標籤是 ASCII，但檔名可能是中文；挑一個能正確解碼的編碼
    const encodings = ['utf-8', 'gb18030', 'big5', 'shift_jis', 'euc-kr', 'windows-1252']
    if (typeof TextDecoder === 'function')
        for (const enc of encodings) {
            try { return new TextDecoder(enc, { fatal: true }).decode(buf) }
            catch (e) { /* 換下一種 */ }
        }
    return buf.toString('latin1')
}

function parseIon(buf) {
    const exact = new Map()
    const lower = new Map()
    const text = decodeIon(buf)
    for (let line of text.split('\n')) {
        if (line.endsWith('\r'))
            line = line.slice(0, -1)
        if (line.charCodeAt(0) === 0xFEFF)   // 檔頭 BOM
            line = line.slice(1)
        if (!line)
            continue
        const quoted = line[0] === '"' ? 1 : 0
        const sep = quoted ? line.indexOf('"', 2) + 1 : line.indexOf(' ')
        if (sep <= 0)
            continue
        const name = line.slice(quoted, sep - quoted)
        if (!name)
            continue
        const comment = line.slice(sep + 1).replace(/\\n/g, '\n').trim()
        if (!comment)
            continue
        exact.set(name, comment)
        lower.set(name.toLowerCase(), comment)   // descript.ion 可能是 Windows 上寫的，大小寫不見得對得上
    }
    return { exact, lower }
}

function ionFor(folder) {
    const now = Date.now()
    const hit = ionCache.get(folder)
    if (hit && now - hit.at < ION_TTL)
        return hit
    let entry = { at: now, exact: null, lower: null, found: false }
    for (const name of ION_NAMES) {
        try {
            const file = path.join(folder, name)
            const st = fs.statSync(file)
            if (!st.isFile() || st.size > 4 * 1024 * 1024)   // 太誇張的檔案不值得讀
                continue
            const parsed = parseIon(fs.readFileSync(file))
            entry = { at: now, exact: parsed.exact, lower: parsed.lower, found: true, file: name }
            break
        }
        catch (e) { /* 換下一種檔名 */ }
    }
    if (!entry.found && isDebug())
        console.log('[Fixed-folder-order] no descript.ion in', folder)
    ionCache.set(folder, entry)
    return entry
}

// HFS 在把每個項目送給前端之前會呼叫這個鉤子（src/api.get_file_list.ts）
exports.onDirEntry = ({ entry, node, listUri }) => {
    try {
        if (!entry || entry.comment)          // HFS 已經給了就尊重它
            return
        if (node?.see_without_probing) return
        const src = node && node.source
        if (!src || typeof src !== 'string')  // 虛擬節點／遠端節點沒有本機路徑
            return
        const info = ionFor(path.dirname(src))
        if (!info.found)
            return
        const name = path.basename(src)
        if (!name)
            return
        const comment = info.exact.get(name) || info.lower.get(name.toLowerCase())
        if (comment)
            entry.comment = comment
    }
    catch (e) {
        if (isDebug())
            console.log('[Fixed-folder-order] onDirEntry failed:', String(e && e.message || e))
    }
}

exports.config = {
    // ============================================
    // === Configuration Group Selector ===
    // ============================================
    config_tab: {
        type: 'select',
        defaultValue: 'scope',
        options: {
            '1. Sorting Scope': 'scope',
            '2. Folder Order': 'folder',
            '3. Files Order': 'file',
            '4. Comment Order': 'comment',
            '5. Diagnostics': 'diag'
        },
        label: "Configuration Category",
        helperText: "Select a category to view and edit settings.",
        frontend: true
    },

    // ============================================
    // === 1. Sorting Scope ===
    // ============================================
    scope: {
        showIf: x => x.config_tab === 'scope',
        type: "select",
        label: "Sorting Scope",
        defaultValue: "global",
        frontend: true,
        options: {
            "Root directory only": "root",
            "Global (all folders)": "global"
        },
        helperText: "Choose whether the sorting rules apply only to the root directory or to every folder."
    },

    // ============================================
    // === 2. Folder Order ===
    // ============================================
    fixedOrderEnabled: {
        showIf: x => x.config_tab === 'folder',
        type: "boolean",
        label: "Enable Folder Order",
        defaultValue: true,
        frontend: true,
        helperText: "Turn the custom folder order on/off. Folders are still listed before files either way."
    },

    fixedOrder: {
        showIf: x => x.config_tab === 'folder',
        type: "string",
        label: "Folder Order",
        multiline: true,
        frontend: true,
        helperText: "One folder name per line. Folders listed here will appear first, in this exact order. The comparison is case-insensitive, and * works as a wildcard.",
        defaultValue:
`Radio
Musics
Movies
Youtube
Albums
Books
Tools`
    },

    // ============================================
    // === 3. File Order ===
    // ============================================
    fileOrderEnabled: {
        showIf: x => x.config_tab === 'file',
        type: "boolean",
        label: "Enable File Order",
        defaultValue: false,
        frontend: true,
        helperText: "Turn the custom file order on/off. Off by default: files keep HFS's normal order."
    },

    fileOrder: {
        showIf: x => x.config_tab === 'file',
        type: "string",
        label: "File Order",
        multiline: true,
        frontend: true,
        helperText: "One file pattern per line (wildcards supported). Files matching earlier patterns appear first.",
        defaultValue:
`*.mp4
*.mp3
*.jp*g
*.png
*.pdf`
    },

    // ============================================
    // === 4. Comment Order ===
    // ============================================
    commentOrderEnabled: {
        showIf: x => x.config_tab === 'comment',
        type: "boolean",
        label: "Enable DESCRIPT.ION Comment Sorting",
        defaultValue: true,
        frontend: true,
        helperText: "Sort entries according to tags found in DESCRIPT.ION comments."
    },

    commentOrder: {
        showIf: x => x.config_tab === 'comment' && x.commentOrderEnabled,
        type: "string",
        label: "Comment Tags Order",
        multiline: true,
        frontend: true,
        helperText: "One tag per line. Entries with earlier tags appear first. Wildcards are supported, so top* matches top, top1, top-something, ...",
        defaultValue:
`top
top*
featured
important`
    },

    // ============================================
    // === 5. Diagnostics ===
    // ============================================
    debug: {
        showIf: x => x.config_tab === 'diag',
        type: "boolean",
        label: "Debug log in browser console",
        defaultValue: false,
        frontend: true,
        helperText: "Prints which settings the frontend received, which entries it sees and how each comparison is decided. Also exposes __hfsFFO.diagnose() in the console, and logs missing descript.ion files to the server console."
    }
}
