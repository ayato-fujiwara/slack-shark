---
name: slack-shark-review
description: >-
  Conducts a structured quality, UI/E2E, output-file, and regression review of
  Slack Shark and generates standalone Japanese Markdown and HTML reports under
  docs/review-report/YYYY-MM-DD-NNN/. Use this skill whenever the user asks to
  review the app, run a diff or pre-release full review, check SES-NNN
  regressions, or follow review-instructions.md.
---

# Slack Shark Review Skill

Run token-efficient, reproducible reviews of Slack Shark without modifying app source code (`src/`, `e2e/`, `dist/`) or past reports (`docs/review-report/*`).

Read [references/review-criteria.md](./references/review-criteria.md) for the 7-axis scoring rubric, release judgment rules, `SES-NNN` status definitions, common test assets, and required report sections.

## 1. Choose the Review Mode

- **Diff Review (default, `--mode=diff`)**: Use for routine development, feature additions, and PR checks. Rely on automated Vitest + Playwright suite results for unchanged historical `SES-NNN` items, and focus inspection on `git diff <baseline>..HEAD` and newly affected UI/exports.
- **Full Review (`--mode=full`)**: Use before a production release or when explicitly requested. Adds 3-trial performance, main-thread responsiveness (`rAF` + Long Tasks), and 10-iteration memory checks (`performance.json`), plus full format coverage.
- **Pre-Collected Mode (sandboxed/cloud environments such as Codex Cloud)**: When local loopback servers or external CDNs are blocked and `collect-summary.json` already exists in the target report folder, skip browser collection and proceed directly from Step 3.

## 2. Step-by-Step Procedure

1. **Identify Baseline & Collect Mechanical Evidence**
   - Find the latest completed report (having both `review.md` and `review.html`) in `docs/review-report/` as the comparison baseline. Exclude incomplete folders from baseline comparison, but include them when incrementing `YYYY-MM-DD-NNN` (JST) and `SES-NNN` IDs.
   - Run the permanent collector ([collect.mjs](../../../scripts/review/collect.mjs)):
     - Diff mode: `npm run review:collect`
     - Full mode: `npm run review:collect -- --mode=full`
   - Do **not** rewrite throwaway PNG/GIF decoders, synthetic asset generators, or HTML converters from scratch.

2. **Conserve Context Tokens When Inspecting Data**
   - Read `collect-summary.json` and `results-summary.json` (a few KB) in the new report folder instead of reading the full per-frame `results.json` (hundreds of KB).
   - Visually inspect **only** screenshots flagged by `layoutAnomalies` / `outputAnomalies` (`borderTouchExports`, `violations`), Dark (`#1A1D21`) & Light (`#FFFFFF`) 32px/22px visibility samples, and new UI areas—typically 5 to 10 images rather than every screenshot.

3. **Audit Changed Code & Targeted Edge Cases**
   - Inspect `git diff <baseline-commit>..HEAD` across `loader → crop → mask → renderer → encoder → download` for coordinate mismatches, race conditions, stale state, resource leaks, and UI overflow (`320px`–`1440px`).
   - If browser execution is available, run focused Playwright checks only for new features or suspected edge cases uncovered during the code audit, saving extra screenshots (`NN-name.jpg`) and downloads (`exports/*`) into the active report folder, then re-run `npm run review:analyze -- <report-dir>` ([analyze.mjs](../../../scripts/review/analyze.mjs)).
   - Confirm current official Slack custom emoji requirements (cite check date in JST and source URL; separate required limits, recommendations, and project target `128×128 px` / `< 131,072 B` / `<= 50` frames / `loop=0` / `disposal=2`).

4. **Write `review.md` Only & Compile `review.html`**
   - Write `<report-dir>/review.md` in Japanese following Section 6 of [references/review-criteria.md](./references/review-criteria.md). Never hand-write `review.html` in LLM output.
   - Build and validate the standalone HTML report ([build-html.mjs](../../../scripts/review/build-html.mjs)):
     - With browser: `npm run review:html -- <report-dir> --verify-browser`
     - Without browser: `npm run review:html -- <report-dir>`

5. **Final Integrity Check**
   - Ensure `validation.ok === true` (0 broken relative/hash links, continuous `SES-001..SES-MAX` IDs, `Math.round(sum / 35 * 100)` score parity, and `exports/` vs `results.json` image count parity).
   - Stop any local preview servers started during targeted checks and run `git status --short` to verify that `docs/review-report/` artifacts are untracked/ignored and no app source files or past reports were modified.
   - Report clickable links to `review.html` and `review.md`, total score & diff, release judgment, severity counts, key improvements/issues, and unverified scope.
