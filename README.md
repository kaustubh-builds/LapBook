# LapBook — Old Book Notebook

A lightweight, 100% offline-first **desktop notes application** built with **Tauri v2 + React + TypeScript + Tailwind CSS**, styled like a warm, tactile hardcover leather journal resting on a wooden desk.

---

## Key Features

- **Warm Parchment & Stitched Leather Aesthetic**
  - Top cream/parchment toolbar (`#F5EFE0`) with 3 tactile fountain-pen ink swatches: Charcoal Black (`#1C1B1A`), Royal Fountain Blue (`#1B3B6F`, default), and Oxblood Crimson (`#8B1E24`).
  - Collapsible dark saddle-brown leather spine sidebar (`#4A3222` → `#362317`) with dashed brass stitching, **`MY BOOKS`** library header, inline **`+ New Book`** creator, hover `...` menu (Rename / Move to Trash), and bookmark indicators.
  - No manual `+ New Page` button anywhere — turning past the final page/spread with **`Next >`** or **`Right Arrow` / `Ctrl+→`** auto-creates fresh blank pages seamlessly!
  - Fullscreen mode renders a **top-down open two-page hardcover spread** (leather edges on all four sides, layered stacked paper edges on both left and right, curved center spine gutter, and two independently editable pages side-by-side).
  - Aged parchment page (`#F4ECD8`) with pure-CSS/SVG paper fiber grain, subtle radial edge vignette, pink-red vertical margin line (`#E2A4A0`), and mathematically locked horizontal ruled lines (`#D6C7A9`).
- **5 Bundled Offline Handwriting Fonts**
  - `Caveat`, `Kalam`, `Patrick Hand`, `Shadows Into Light`, and `Dancing Script` bundled directly via `@fontsource/*` (zero internet required).
  - Integer-pixel ruled-line cadence (`getLineHeightPx`) and per-font baseline correction keep every line of handwriting seated naturally *on* the rule across `18px`–`36px`.
- **Realistic 3D Page-Turn Animation**
  - Hardware-accelerated CSS 3D flip (`perspective`, `transform-style: preserve-3d`, `rotateY`, dynamic spine drop-shadow, and subtle corner curl sheen) lasting `560ms` with forward (right-to-left) and backward (left-to-right) turns.
- **Safe 100% Local Storage (Zero Cloud)**
  - **Tauri Desktop Mode:** Writes to `Documents/OldBookNotes/` via `@tauri-apps/plugin-fs` using **atomic writes** (`*.tmp` → `rename`) to prevent corruption during crashes or power loss:
    - `books/{bookId}.json` — One self-contained file per Book / Notebook (`id`, `title`, `createdAt`, `updatedAt`, `currentSpreadIndex`, `pages[]`)
    - `backups/backup-{YYYY-MM-DD}.json` — Rolling daily library snapshots (up to 30 kept)
    - `trash/{bookId}.json` — Soft-deleted books with one-click Restore
    - `settings.json` — Preferences & initialization marker
  - **Seamless Legacy Migration:** Existing single-notebook `pages/page-*.json` or IndexedDB v1 pages automatically migrate into `"My First Notebook"`.
  - **Browser Dev Fallback:** Cleanly uses **IndexedDB** (v2, with `localStorage` tertiary fallback) when running outside Tauri during development or browser preview.
  - **Exports:** Current page, current book, or entire library to **Printable PDF**, **Markdown (`.md`)**, or **JSON backup**.
- **Tasteful Old-Book Comforts**
  - Synthesized **Web Audio API** page-turn paper rustle, nib whisper, ink tap, and silk ribbon swish (zero external audio files, mute toggle in toolbar).
  - Drop-down **crimson silk ribbon bookmark** at the top-right edge of pinned pages.
  - Custom **fountain-pen colored caret** matching whichever ink is active.
  - Quiet faded sepia footer with creation date, page number, and word count.
  - Evening **Candlelight** warm amber desk-lamp mode.
  - Per-page **Undo / Redo** plus safe Trash Bin with immediate Undo toast.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+F` | Search across all books and pages |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | Bold / Italic / Underline |
| `Alt+1` / `Alt+2` / `Alt+3` | Switch to Black / Blue / Red ink |
| `Ctrl+PageUp` / `Ctrl+PageDown` | Previous / Next page or spread |
| `Alt+Left` / `Alt+Right` | Previous / Next page or spread |
| `Ctrl+Left` / `Ctrl+Right` | Previous / Next page or spread (auto-creates past end!) |
| `ArrowLeft` / `ArrowRight` | Previous / Next page or spread when outside text inputs |
| `PageUp` / `PageDown` | Previous / Next page or spread |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo edits |
| `F11` | Toggle Fullscreen Two-Page Hardcover Spread |
| `Esc` | Close modal / popover / `MY BOOKS` drawer or exit Fullscreen |

---

## Project Structure

```text
├── src/
│   ├── components/
│   │   ├── BookPage.tsx         # Aged parchment sheet, ruled-line math, caret & ink handling
│   │   ├── FocusFloatingBar.tsx # Minimal hover bar shown during Fullscreen Focus Mode
│   │   ├── Icons.tsx            # Crisp inline SVG icons (nib, ribbon, lamp, etc.)
│   │   ├── LeatherSidebar.tsx   # Stitched leather spine index & bookmark filter
│   │   ├── PageFlipStage.tsx    # Hardware-accelerated 3D CSS page-turn stage
│   │   ├── SaveInfoPopover.tsx  # Local storage info, exports, backups, and Trash Bin
│   │   ├── SearchModal.tsx      # Instant live search with highlighting & keyboard nav
│   │   └── Toolbar.tsx          # Top parchment bar (inks, fonts, nav, toggles)
│   ├── constants/
│   │   └── notebookConfig.ts    # Palettes, fonts, ruled-line math & starter pages
│   ├── hooks/
│   │   └── useNotebook.ts       # State, debounced auto-save, undo/redo, flip, fullscreen
│   ├── services/
│   │   ├── soundEffects.ts      # Pure Web Audio API paper/nib sound synthesizer
│   │   └── storageService.ts    # Atomic Tauri FS storage + IndexedDB/localStorage fallback
│   ├── styles/
│   │   └── index.css            # Parchment grain, leather texture, 3D keyframes, print CSS
│   ├── types/
│   │   └── notebook.ts          # Shared TypeScript interfaces matching JSON disk schema
│   ├── utils/
│   │   └── sanitize.ts          # Safe HTML sanitization, plain-text & Markdown export
│   ├── App.tsx                  # Main application shell & keyboard shortcuts
│   └── main.tsx                 # Bundles all 5 offline @fontsource handwriting fonts
├── src-tauri/
│   ├── capabilities/default.json # Least-privilege permissions scoped to Documents/OldBookNotes
│   ├── icons/                    # Multi-resolution PNG & Windows ICO assets
│   ├── src/lib.rs                # Tauri v2 plugin registration & folder path helper
│   ├── src/main.rs               # Windows desktop entry point
│   ├── build.rs                  # Tauri build script
│   ├── Cargo.toml                # Minimal Rust dependencies (fs + dialog plugins)
│   └── tauri.conf.json           # Window geometry, offline CSP & bundle configuration
└── vite.config.ts
```

---

## Development & Windows Desktop Build

### Web / UI Preview (no Rust required)
```bash
npm install
npm run dev       # http://localhost:1420 (uses IndexedDB fallback)
npm run build     # Typechecks + builds production assets into dist/
```

### Native Windows Desktop App (Tauri v2)
Requires **Rust (`rustup`)**, **Microsoft C++ Build Tools**, and **WebView2 Runtime** (pre-installed on Windows 11/10):
```bash
winget install --id Rustlang.Rustup -e
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"

# After restarting your terminal so cargo/cl are on PATH:
npm run tauri dev     # Live desktop development window
npm run tauri build   # Produces lightweight Windows .exe / .msi installer
```
