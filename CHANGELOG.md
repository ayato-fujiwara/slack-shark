# Changelog

## [0.5.1](https://github.com/ayato-fujiwara/slack-shark/compare/v0.5.0...v0.5.1) (2026-12-22)

[日本語で読む](https://github.com/ayato-fujiwara/slack-shark/blob/v0.5.1/CHANGELOG.ja.md#v051)

### Bug Fixes

* Play every motion sample in the list without hovering, so you can compare them at a glance on desktop and phones. When the system asks for reduced motion, only the selected one plays.
* Show the outline suggestion as a button so it reads as clickable. ([8bcadb1](https://github.com/ayato-fujiwara/slack-shark/commit/8bcadb1bc0a05398a516ef7192599e77baa9616e))

## [0.5.0](https://github.com/ayato-fujiwara/slack-shark/compare/v0.4.1...v0.5.0) (2026-12-20)

[日本語で読む](https://github.com/ayato-fujiwara/slack-shark/blob/v0.5.0/CHANGELOG.ja.md#v050)

### Features

* Save from one place: a primary save button and an "ほかの保存" menu for PNG, copy to clipboard, emoji packs, the starter set, linked tiles, and per-speed export.
* Find settings faster: the right panel shows the basics and keeps position, angle, flip, colour and GIF options folded; view options sit in one "表示" menu.
* Make emoji from text alone or add text to an image, with bundled pop and rounded Japanese fonts that load on demand.
* Export emoji packs with per-item names and durations, linked tiles for large emoji, several images at once, and original GIFs at a different speed or frame range.
* Undo and redo edits, compare with the original image by clicking a toggle, and confirm destructive actions in an in-app dialog that names what will happen.
* Edit on phones with motions in one swipeable row, 44px touch targets, live previews while a panel is open, speed controls under "モーション", and the save menu reachable from the folded header.
* Keep working offline after the first visit.
* Read the interface more easily: text is 12px or larger with 14px section headings, selected options share one colour, and wording is unified (トリミング, 背景を消す, コマ, 保存).

### Bug Fixes

* Animate motion thumbnails only when selected or hovered, and respect the reduced-motion setting.
* Explain, while typing, when Japanese, spaces or symbols are dropped from an emoji name.
* Keep long automatic names, the mask editor guidance and the sample description from being cut off, and match the header tab order to the wide layout.

## [0.4.1](https://github.com/ayato-fujiwara/slack-shark/compare/v0.4.0...v0.4.1) (2026-12-14)

[日本語で読む](https://github.com/ayato-fujiwara/slack-shark/blob/v0.4.1/CHANGELOG.ja.md#v041)

### Bug Fixes

* Recompute the bounding box and enclosing circle on high-resolution vector renders so small cropped SVG, PDF, and PDF-compatible Illustrator regions do not clip at the corners during rotation. ([f202186](https://github.com/ayato-fujiwara/slack-shark/commit/f202186ce0684885d3c2e6d65f70800e67054207))
* Shorten and clamp the over-limit size status in the collapsed mobile header so it never overlaps adjacent buttons on 320px and 380px screens. ([f202186](https://github.com/ayato-fujiwara/slack-shark/commit/f202186ce0684885d3c2e6d65f70800e67054207))

## [0.4.0](https://github.com/ayato-fujiwara/slack-shark/compare/v0.3.0...v0.4.0) (2026-12-13)

[日本語で読む](https://github.com/ayato-fujiwara/slack-shark/blob/v0.4.0/CHANGELOG.ja.md#v040)

### Features

* Read Japanese release notes from the version badge, browse earlier releases, and open the original English notes on GitHub.
* Choose from 24 motion presets, including nine new ones for bowing, showing a check mark, thinking, dashing, sweating, flattening, floating hearts, confetti, and diving.
* Collapse the header on phones while keeping the file picker, output size, and save button in reach. Motion previews and labels now fit on narrow screens.
* Animate the shark logo on hover or tap without triggering editor actions. ([70ef73a](https://github.com/ayato-fujiwara/slack-shark/commit/70ef73a5c4704a41c66432ff283480264553c522))

### Bug Fixes

* Keep Live and Split previews sharp on high-density displays and preserve fine details in cropped or enlarged SVG, PDF, and PDF-compatible Illustrator files when exporting GIFs and PNGs.
* Play the first logo animation even when the shark image is still loading. ([d57f836](https://github.com/ayato-fujiwara/slack-shark/commit/d57f8368e53de091c1d728020bf6de9a594de916))

## [0.3.0](https://github.com/ayato-fujiwara/slack-shark/compare/v0.2.0...v0.3.0) (2026-12-13)


### Features

* pan and pinch to zoom the preview on touch screens and keep narrow controls in view ([f5ed6ff](https://github.com/ayato-fujiwara/slack-shark/commit/f5ed6ffb0009896ce30ab5d6fb78284eacbe8840))


### Bug Fixes

* keep the original GIF thumbnail moving with its actual frame delays ([bc20ce6](https://github.com/ayato-fujiwara/slack-shark/commit/bc20ce686f7a0ad23fe89bbd2bd4cd887d7353ba))
* protect crop edits, keep AI cutout responsive and retryable, and prevent duplicate or blocked downloads ([55fdc4a](https://github.com/ayato-fujiwara/slack-shark/commit/55fdc4abe002c8fe67438a84886915ed4ff2ac41))

## [0.2.0](https://github.com/ayato-fujiwara/slack-shark/compare/v0.1.0...v0.2.0) (2026-12-13)


### Features

* add Slack Shark onboarding tour, magnetic cutout, smart auto-crop, and brush size preview ([081c687](https://github.com/ayato-fujiwara/slack-shark/commit/081c68792ff1923a644c67d389015dcd377c457f))
* nudge preview images with the arrow keys ([98a9aaa](https://github.com/ayato-fujiwara/slack-shark/commit/98a9aaa3a6a7aad72d9bb1f0121ef603f51e4d8c))
* restore the detected subject selection in the initial crop editor ([2f4a053](https://github.com/ayato-fujiwara/slack-shark/commit/2f4a05376dbe06b010a5a88c3a811f88fba653e5))
* save editable Slack Shark projects and recover the latest session ([9b2d9d0](https://github.com/ayato-fujiwara/slack-shark/commit/9b2d9d031e631d5789eb949ad7099b2e035903d0))
* suggest a subject-aware crop when opening photos ([4452d64](https://github.com/ayato-fujiwara/slack-shark/commit/4452d6484e3a1ff91a63528449c0d65cacf40378))


### Bug Fixes

* keep resuming a draft read-only across tabs ([dd53f90](https://github.com/ayato-fujiwara/slack-shark/commit/dd53f90511c148985f5ed8c7e7aff2231a5bfc2a))
* leave more headroom for small faces in automatic crops ([19ad9ef](https://github.com/ayato-fujiwara/slack-shark/commit/19ad9ef5225d7ac3fada52fa331deb95e8fc6cd5))
* prioritize faces in automatic crop suggestions ([e0c82f3](https://github.com/ayato-fujiwara/slack-shark/commit/e0c82f372d36cf4af2ab76647084b0f7c1518874))

## [0.1.0](https://github.com/ayato-fujiwara/slack-shark/releases/tag/v0.1.0) (2026-12-12)

### Features

* `.ai` / `.psd` / `.png` / `.jpg` / `.heic` / `.gif` / `.svg` / `.webp` / `.pdf` のクライアント完結デコードと初回・非破壊トリミング機能
* ブラウザ内 AI 被写体自動切り抜き（`@imgly/background-removal`）および手動赤マスクブラシエディタ
* 最小外接円（MEC）自動フィット・4×スーパーサンプリング・128 KB 未満自動最適化付き GIF89a / PNG 書き出し
* 16 種類のライブモーションプリセット・6 段階速度比較マトリクス・ミリ秒＆パラメータ差分連動の絵文字自動命名・ZIP 一括保存
* ヘッダーへのバージョンバッジ表示および Release Please による自動リリース管理
