exports.version = 2.3
exports.description = "Folders first + DESCRIPT.ION comment tag ordering"
exports.apiRequired = 8.87
exports.repo = "hugo529100/hfs-Fixed-folder-order"

exports.frontend_js = "main.js"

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
            '4. Comment Order': 'comment'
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
        defaultValue: "root",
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
    fixedOrder: {
        showIf: x => x.config_tab === 'folder',
        type: "string",
        label: "Folder Order",
        multiline: true,
        frontend: true,
        helperText: "One folder name per line. Folders listed here will appear first, in this exact order.",
        defaultValue:
`Musics
Movies
Youtube
Albums
Books
Tools`
    },

    // ============================================
    // === 3. File Order ===
    // ============================================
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
        defaultValue: false,
        frontend: true,
        helperText: "Sort entries according to tags found in DESCRIPT.ION comments."
    },

    commentOrder: {
        showIf: x => x.config_tab === 'comment' && x.commentOrderEnabled,
        type: "string",
        label: "Comment Tags Order",
        multiline: true,
        frontend: true,
        helperText: "One tag per line. Entries with earlier tags appear first.",
        defaultValue:
`top
featured
important`
    }
}