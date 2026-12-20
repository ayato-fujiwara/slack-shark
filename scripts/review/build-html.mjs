#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { ROOT_DIR, resolveTargetReportDir } from './init-dir.mjs';

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getImageDimensions(bytes, ext) {
  try {
    if (ext === '.png' && bytes.length >= 24) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { width: dv.getUint32(16), height: dv.getUint32(20) };
    }
    if (ext === '.gif' && bytes.length >= 10) {
      return { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) };
    }
    if ((ext === '.jpg' || ext === '.jpeg') && bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = bytes[i + 1];
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          const height = (bytes[i + 5] << 8) | bytes[i + 6];
          const width = (bytes[i + 7] << 8) | bytes[i + 8];
          return { width, height };
        }
        i += 2 + segLen;
      }
    }
  } catch {
    // fallback below
  }
  return { width: 1280, height: 800 };
}

function embedImage(reportDir, relSrc) {
  const cleanRel = relSrc.split('#')[0].split('?')[0];
  const fullPath = path.resolve(reportDir, cleanRel);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Referenced image does not exist: ${relSrc} (${fullPath})`);
  }
  const bytes = fs.readFileSync(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.gif'
        ? 'image/gif'
        : ext === '.svg'
          ? 'image/svg+xml'
          : 'image/jpeg';
  const { width, height } = getImageDimensions(bytes, ext);
  return {
    dataUri: `data:${mime};base64,${bytes.toString('base64')}`,
    width,
    height,
  };
}

function renderInline(text, mdLinksCollector) {
  // Tokenize inline code spans first so inner characters are never altered
  const codeSpans = [];
  let working = text.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Unescape markdown-escaped pipes inside table cells or prose
  working = working.replace(/\\\|/g, '|');
  working = escapeHtml(working);

  // Links [label](href)
  working = working.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const rawHref = href.replace(/&amp;/g, '&').trim();
    if (mdLinksCollector) mdLinksCollector.push(rawHref);
    const isExternal = /^https?:\/\//i.test(rawHref);
    const attrs = isExternal ? ' target="_blank" rel="noreferrer"' : '';
    return `<a href="${escapeHtml(rawHref)}"${attrs}>${label}</a>`;
  });

  // Bold **...**
  working = working.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // Restore code spans
  working = working.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)]);
  return working;
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
    } else if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseMarkdownToHtml(md, reportDir) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const toc = [{ id: 'intro', num: '00', label: '総評' }];
  const mdLinks = [];
  const imageRefs = [];
  const out = [];

  let inIntro = false;
  let sectionSeq = 0;
  let pendingAnchorId = null;
  let inFigureGrid = false;

  const closeFigureGrid = () => {
    if (inFigureGrid) {
      out.push('</div>');
      inFigureGrid = false;
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === '') {
      i++;
      continue;
    }

    // Standalone HTML anchor <a id="foo"></a>
    const anchorMatch = trimmed.match(/^<a\s+id="([^"]+)"\s*><\/a>$/);
    if (anchorMatch) {
      pendingAnchorId = anchorMatch[1];
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      closeFigureGrid();
      if (pendingAnchorId) {
        out.push(`<div id="${escapeHtml(pendingAnchorId)}"></div>`);
        pendingAnchorId = null;
      }
      const fence = fenceMatch[1];
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // H1
    if (trimmed.startsWith('# ')) {
      closeFigureGrid();
      const title = trimmed.slice(2).trim();
      out.push(`<section id="intro"><h1>${renderInline(title, mdLinks)}</h1>`);
      inIntro = true;
      i++;
      continue;
    }

    // H2
    if (trimmed.startsWith('## ')) {
      closeFigureGrid();
      if (inIntro) {
        out.push('</section>');
        inIntro = false;
      }
      sectionSeq++;
      const rawHeading = trimmed.slice(3).trim();
      const numMatch = rawHeading.match(/^(\d+)\.\s*(.+)$/);
      const numStr = String(numMatch ? Number(numMatch[1]) : sectionSeq).padStart(2, '0');
      const cleanHeading = numMatch ? numMatch[2].trim() : rawHeading;
      const secId = `s${sectionSeq}`;
      toc.push({ id: secId, num: numStr, label: cleanHeading });
      if (pendingAnchorId) {
        out.push(`<div id="${escapeHtml(pendingAnchorId)}"></div>`);
        pendingAnchorId = null;
      }
      out.push(`<h2 id="${secId}"><span>${numStr}</span>${renderInline(cleanHeading, mdLinks)}</h2>`);
      i++;
      continue;
    }

    // H3
    if (trimmed.startsWith('### ')) {
      closeFigureGrid();
      const h3Text = trimmed.slice(4).trim();
      const idAttr = pendingAnchorId ? ` id="${escapeHtml(pendingAnchorId)}"` : '';
      pendingAnchorId = null;
      out.push(`<h3${idAttr}>${renderInline(h3Text, mdLinks)}</h3>`);
      i++;
      continue;
    }

    // Side-by-side image pair on single line: ![a](p1) ![b](p2)
    const pairMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)\s+!\[([^\]]*)\]\(([^)]+)\)$/);
    if (pairMatch) {
      closeFigureGrid();
      const [, alt1, src1, alt2, src2] = pairMatch;
      imageRefs.push(src1, src2);
      const img1 = embedImage(reportDir, src1);
      const img2 = embedImage(reportDir, src2);
      const idAttr = pendingAnchorId ? ` id="${escapeHtml(pendingAnchorId)}"` : '';
      pendingAnchorId = null;
      out.push(
        `<div class="pair"${idAttr}>` +
          `<figure><button class="view" type="button" title="拡大表示" aria-label="${escapeHtml(alt1)}を拡大"><img alt="${escapeHtml(alt1)}" width="${img1.width}" height="${img1.height}" src="${img1.dataUri}"></button><figcaption>${escapeHtml(alt1)}</figcaption></figure>` +
          `<figure><button class="view" type="button" title="拡大表示" aria-label="${escapeHtml(alt2)}を拡大"><img alt="${escapeHtml(alt2)}" width="${img2.width}" height="${img2.height}" src="${img2.dataUri}"></button><figcaption>${escapeHtml(alt2)}</figcaption></figure>` +
          `</div>`,
      );
      i++;
      continue;
    }

    // Standalone image ![alt](src), optionally followed by a caption line like "**01** 初回の案内..."
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const [, alt, src] = imgMatch;
      imageRefs.push(src);
      const img = embedImage(reportDir, src);
      const figId = pendingAnchorId ? ` id="${escapeHtml(pendingAnchorId)}"` : '';
      pendingAnchorId = null;

      let captionHtml = escapeHtml(alt);
      let nextIdx = i + 1;
      while (nextIdx < lines.length && lines[nextIdx].trim() === '') nextIdx++;
      if (nextIdx < lines.length && /^\*\*[0-9a-zA-Z-]+\*\*/.test(lines[nextIdx].trim())) {
        captionHtml = renderInline(lines[nextIdx].trim(), mdLinks);
        i = nextIdx + 1;
      } else {
        i++;
      }

      if (!inFigureGrid) {
        out.push('<div class="grid">');
        inFigureGrid = true;
      }
      out.push(
        `<figure${figId}><button class="view" type="button" title="拡大表示" aria-label="${escapeHtml(alt)}を拡大"><img alt="${escapeHtml(alt)}" width="${img.width}" height="${img.height}" src="${img.dataUri}"></button><figcaption>${captionHtml}</figcaption></figure>`,
      );
      continue;
    }

    // Table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(lines[i + 1].trim())) {
      closeFigureGrid();
      const idAttr = pendingAnchorId ? ` id="${escapeHtml(pendingAnchorId)}"` : '';
      pendingAnchorId = null;
      const headers = splitTableRow(lines[i]);
      const aligns = splitTableRow(lines[i + 1]).map((cell) => {
        const c = cell.trim();
        if (c.startsWith(':') && c.endsWith(':')) return 'center';
        if (c.endsWith(':')) return 'right';
        return null;
      });
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      let tableHtml = `<div class="scroll" tabindex="0"${idAttr}><table><thead><tr>`;
      headers.forEach((h, idx) => {
        const al = aligns[idx] ? ` align="${aligns[idx]}"` : '';
        tableHtml += `<th${al}>${renderInline(h, mdLinks)}</th>`;
      });
      tableHtml += '</tr></thead><tbody>';
      for (const r of rows) {
        tableHtml += '<tr>';
        headers.forEach((_, idx) => {
          const al = aligns[idx] ? ` align="${aligns[idx]}"` : '';
          tableHtml += `<td${al}>${renderInline(r[idx] ?? '', mdLinks)}</td>`;
        });
        tableHtml += '</tr>';
      }
      tableHtml += '</tbody></table></div>';
      out.push(tableHtml);
      continue;
    }

    // Unordered list
    if (/^-\s+/.test(trimmed)) {
      closeFigureGrid();
      if (pendingAnchorId) {
        out.push(`<div id="${escapeHtml(pendingAnchorId)}"></div>`);
        pendingAnchorId = null;
      }
      const items = [];
      while (i < lines.length && /^-\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^-\s+/, ''));
        i++;
      }
      out.push(`<ul>${items.map((it) => `<li>${renderInline(it, mdLinks)}</li>`).join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      closeFigureGrid();
      if (pendingAnchorId) {
        out.push(`<div id="${escapeHtml(pendingAnchorId)}"></div>`);
        pendingAnchorId = null;
      }
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      out.push(`<ol>${items.map((it) => `<li>${renderInline(it, mdLinks)}</li>`).join('')}</ol>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      closeFigureGrid();
      const bqLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        bqLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push(`<blockquote><p>${renderInline(bqLines.join(' '), mdLinks)}</p></blockquote>`);
      continue;
    }

    // Paragraph (highlight score banner in intro if bold score line)
    closeFigureGrid();
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('|') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('~~~') &&
      !lines[i].trim().startsWith('![') &&
      !/^<a\s+id="/.test(lines[i].trim()) &&
      !/^-\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    const rawP = pLines.join(' ');
    const isScoreBanner = inIntro && /^\*\*\d+\s*\/\s*100/.test(rawP);
    const idAttr = pendingAnchorId ? ` id="${escapeHtml(pendingAnchorId)}"` : '';
    pendingAnchorId = null;
    const clsAttr = isScoreBanner ? ' class="score"' : '';
    out.push(`<p${idAttr}${clsAttr}>${renderInline(rawP, mdLinks)}</p>`);
  }

  closeFigureGrid();
  if (inIntro) out.push('</section>');

  return { bodyHtml: out.join('\n'), toc, mdLinks, imageRefs };
}

function buildStandaloneHtml({ folderName, bodyHtml, toc }) {
  const m = folderName.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{3})$/);
  const headerBadge = m ? `REVIEW　${m[1]}.${m[2]}.${m[3]}　/　${m[4]}` : `REVIEW　${folderName}`;
  const titleDate = m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : folderName;
  const navHtml = toc
    .map((t) => `<a href="#${escapeHtml(t.id)}"><span>${escapeHtml(t.num)}</span>${escapeHtml(t.label)}</a>`)
    .join('');

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Slack Shark 総合レビュー｜${escapeHtml(titleDate)}</title>
<style>
:root{color-scheme:light;--ink:#172e43;--a:#006a67;--soft:#eef6f5;--rule:#d6e1e5;--back:#f7f9fa}
*{box-sizing:border-box}
body{margin:0;font:15px/1.85 -apple-system,BlinkMacSystemFont,"Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif;color:var(--ink);background:var(--back);overflow-wrap:anywhere}
header{background:#142b40;color:#b5e9de;letter-spacing:.14em;font-size:.74rem;font-weight:650;border-top:5px solid #2cc7aa}
header div{max-width:1410px;margin:auto;display:flex;justify-content:space-between;align-items:center;padding:17px 4%}
header b{color:white;letter-spacing:.04em}
.layout{display:grid;grid-template-columns:240px minmax(0,1fr);gap:4%;max-width:1410px;margin:auto;padding:0 4% 80px}
nav{align-self:start;position:sticky;top:8px;max-height:calc(100vh - 24px);overflow:auto;padding:32px 0}
nav a{font-size:13px;display:flex;align-items:baseline;gap:12px;line-height:1.55;padding:10px 6px;text-decoration:none;color:#37536c;border-bottom:1px solid var(--rule)}
nav a span{font:600 12px ui-monospace,monospace;color:#087469}
nav a:hover,nav a[aria-current]{color:#005955;background:#e1f2ee}
main{min-width:0}h1,h2,h3{line-height:1.45;letter-spacing:.01em;text-wrap:pretty}h1{margin:0;font-size:clamp(23px,3.1vw,39px);letter-spacing:-.035em}
h1+p{color:#486277;font-size:13px;margin:.6rem 0 1.5rem}
.score{font-size:clamp(16px,1.85vw,23px);padding:14px 20px;background:#dbf4ec;border-left:4px solid var(--a);color:#065b54;line-height:1.7}
#intro{padding-top:36px}
h2{font-size:clamp(20px,2vw,26px);margin:60px 0 24px;padding:20px 0 0;border-top:2px solid #344f66;display:flex;gap:16px;align-items:baseline}
h2 span{font-size:.74em;color:var(--a);font-variant-numeric:tabular-nums}h3{font-size:18px;margin:32px 0 14px}
p,ul,ol{margin:.8em 0 1.1em}li{margin-bottom:9px}ul,ol{padding-left:1.4em}
blockquote{margin:1em 0;padding:10px 16px;background:#eaf2f4;border-left:4px solid #346278;border-radius:6px}
code{font:.9em/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:#205566;background:#e7eef1;border-radius:3px;padding:2px 4px;overflow-wrap:anywhere}
a{color:var(--a);text-underline-offset:.18em}
.scroll{margin:18px 0 22px;overflow:auto;width:100%;background:white;border:1px solid var(--rule);border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:13.5px;line-height:1.7;min-width:660px;font-variant-numeric:tabular-nums}
#intro table{min-width:355px}
th,td{padding:12px;border-bottom:1px solid #e3ebed;text-align:left;vertical-align:top}
th{white-space:nowrap;background:#e7f0f1;color:#244e59;font-size:12px;font-weight:700}
td:first-child{font-weight:600;min-width:115px}td[align=right],th[align=right]{text-align:right;white-space:nowrap}td code{font-size:12px}
tr:last-child td{border:0}tbody tr:nth-child(even){background:#fafcfd}tbody tr:hover{background:var(--soft)}
#s1~.scroll:first-of-type tr:last-child{background:#dcf4ec;font-weight:650}
td a{font-weight:bold}
.grid,.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:22px 18px;margin:18px 0}
figure{margin:0;border-radius:10px;overflow:hidden;border:1px solid var(--rule);background:white}
figure:target{outline:4px solid #139f8e;outline-offset:3px}figcaption{padding:12px 16px;font-size:14px}figcaption strong{color:var(--a)}
button{cursor:pointer;font:inherit}.view{display:block;padding:0;border:0;width:100%;cursor:zoom-in;background:#142232}
.view img{display:block;width:100%;height:auto;object-fit:contain;max-height:530px}
.pair{max-width:520px}.pair .view{padding:20px}.pair img{width:128px;max-width:100%;margin:auto}
dialog{padding:12px;border:0;border-radius:12px;background:#122334;color:white;width:fit-content;max-width:97vw;max-height:97vh}
dialog::backdrop{background:#051323da}dialog img{display:block;width:auto;max-width:92vw;max-height:78vh;margin:auto}
dialog div{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0 0;font-size:14px;max-width:88vw}
dialog button{background:#daf5ed;color:#10344a;border:0;border-radius:6px;white-space:nowrap;padding:6px 14px}
:focus-visible{outline:3px solid #008978;outline-offset:3px}.view:focus-visible{outline-offset:-4px}[id]{scroll-margin-top:24px}
@media(max-width:1020px){.layout{display:block;padding:0 4vw 50px}nav{position:static;display:flex;max-width:100%;gap:10px;overflow-x:auto;padding:10px 0 2px}nav a{flex-shrink:0;gap:6px;padding:8px 4px}#intro{padding-top:20px}}
@media(max-width:690px){body{font-size:14px}header div{letter-spacing:.045em;font-size:11px}h2{margin-top:42px;gap:10px}h3{font-size:16px}th,td{padding:9px 10px}.grid{grid-template-columns:minmax(0,1fr)}.pair{gap:10px}#intro td:first-child{min-width:0}#intro table{min-width:300px;font-size:12px}#intro th,#intro td{padding:9px 5px}.score{padding:12px 14px}.scroll{border-radius:6px}}
@media print{body{background:white}.layout{display:block;padding:0}nav,header,dialog{display:none}table,.scroll table{min-width:0;font-size:9pt}th,td{padding:4px}th{white-space:normal}figure,tr{break-inside:avoid}.scroll{overflow:visible}.view img{max-height:220px}}
pre{overflow:auto;padding:12px;background:#e7eef1;border-radius:8px}pre code{white-space:pre-wrap;word-break:break-word;background:none;padding:0}
</style>
</head>
<body>
<header><div><b>SLACK SHARK</b><span>${escapeHtml(headerBadge)}</span></div></header>
<div class="layout">
<nav aria-label="目次">${navHtml}</nav>
<main>
${bodyHtml}
</main>
</div>
<dialog id="lightbox" aria-label="画像の拡大表示">
  <img id="lightbox-img" alt="">
  <div>
    <span id="lightbox-cap"></span>
    <button type="button" id="lightbox-close">閉じる (Esc)</button>
  </div>
</dialog>
<script>
(() => {
  const dlg = document.getElementById('lightbox');
  const dlgImg = document.getElementById('lightbox-img');
  const dlgCap = document.getElementById('lightbox-cap');
  const closeBtn = document.getElementById('lightbox-close');
  let opener = null;

  document.querySelectorAll('button.view').forEach((btn) => {
    btn.addEventListener('click', () => {
      const img = btn.querySelector('img');
      if (!img || !dlg) return;
      opener = btn;
      dlgImg.src = img.src;
      dlgImg.alt = img.alt || '';
      const cap = btn.closest('figure')?.querySelector('figcaption')?.textContent || img.alt || '';
      dlgCap.textContent = cap;
      dlg.showModal();
      closeBtn.focus();
    });
  });

  function closeLightbox() {
    if (dlg.open) dlg.close();
  }
  closeBtn?.addEventListener('click', closeLightbox);
  dlg?.addEventListener('click', (e) => {
    if (e.target === dlg) closeLightbox();
  });
  dlg?.addEventListener('close', () => {
    if (opener) opener.focus();
  });
})();
</script>
</body>
</html>
`;
}

function validateReport({ reportDir, md, html, mdLinks, imageRefs }) {
  const errors = [];

  // 1. Check relative file/image references in Markdown
  for (const ref of [...imageRefs, ...mdLinks]) {
    if (/^(https?:|mailto:|#|file:|conversation:)/i.test(ref)) continue;
    const clean = ref.split('#')[0].split('?')[0];
    if (!clean) continue;
    if (!fs.existsSync(path.resolve(reportDir, clean))) {
      errors.push(`Missing relative Markdown target: ${ref}`);
    }
  }

  // 2. Check HTML id uniqueness and #hash link targets
  const idSet = new Set();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    if (idSet.has(m[1])) errors.push(`Duplicate HTML id: #${m[1]}`);
    idSet.add(m[1]);
  }
  for (const m of html.matchAll(/\bhref="#([^"]+)"/g)) {
    if (!idSet.has(m[1])) errors.push(`Broken internal HTML anchor: #${m[1]}`);
  }

  // 3. Check SES-NNN ID continuity (1..max)
  const sesNums = [...new Set([...md.matchAll(/\bSES-(\d{3})\b/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  if (sesNums.length > 0) {
    const maxId = sesNums[sesNums.length - 1];
    for (let n = 1; n <= maxId; n++) {
      if (!sesNums.includes(n)) {
        errors.push(`Missing SES-${String(n).padStart(3, '0')} in sequence SES-001..SES-${String(maxId).padStart(3, '0')}`);
      }
    }
  }

  // 4. Check 7-axis score arithmetic if present
  const axisScores = [];
  for (const line of md.split('\n')) {
    const m = line.match(/^\|\s*[①②③④⑤⑥⑦][^|]*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/);
    if (m) axisScores.push(Number(m[2]));
  }
  if (axisScores.length === 7) {
    const sum = axisScores.reduce((a, b) => a + b, 0);
    const expectedTotal = Math.round((sum / 35) * 100);
    const totalLine = md.split('\n').find((l) => /^\|\s*総合\s*\|/.test(l));
    if (totalLine) {
      const tm = totalLine.match(/^\|\s*総合\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/);
      if (tm && Number(tm[2]) !== expectedTotal) {
        errors.push(`7-axis total mismatch: table says ${tm[2]}, but Math.round(${sum}/35*100) = ${expectedTotal}`);
      }
    }
  }

  // 5. Check exports/ vs results.json parity
  const resultsPath = path.join(reportDir, 'results.json');
  const exportsDir = path.join(reportDir, 'exports');
  let exportsParity = null;
  if (fs.existsSync(resultsPath) && fs.existsSync(exportsDir)) {
    const res = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
    let actualImages = 0;
    for (const f of fs.readdirSync(exportsDir)) {
      const p = path.join(exportsDir, f);
      if (!fs.statSync(p).isFile()) continue;
      const ext = path.extname(f).toLowerCase();
      if (ext === '.png' || ext === '.gif') actualImages++;
      else if (ext === '.zip') {
        const uz = unzipSync(new Uint8Array(fs.readFileSync(p)));
        actualImages += Object.keys(uz).length;
      }
    }
    exportsParity = { resultsJsonImages: res.outputs?.length ?? 0, diskImages: actualImages };
    if ((res.outputs?.length ?? 0) !== actualImages) {
      errors.push(`Exports parity mismatch: results.json has ${res.outputs?.length}, exports/ has ${actualImages}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      embeddedImages: imageRefs.length,
      htmlIds: idSet.size,
      sesIdRange: sesNums.length ? `SES-001..SES-${String(sesNums[sesNums.length - 1]).padStart(3, '0')} (${sesNums.length})` : 'none',
      axisScores: axisScores.length === 7 ? { scores: axisScores, sum: axisScores.reduce((a, b) => a + b, 0), total: Math.round((axisScores.reduce((a, b) => a + b, 0) / 35) * 100) } : null,
      exportsParity,
    },
  };
}

export async function verifyHtmlInBrowser(htmlPath) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });

    const imgCheck = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('main img')];
      const broken = imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.alt);
      return { total: imgs.length, broken };
    });

    // Test TOC anchor click
    await page.locator('nav a').nth(1).click();
    const hashAfterNav = await page.evaluate(() => location.hash);

    // Test lightbox open & Escape close
    const firstView = page.locator('button.view').first();
    let lightboxOk = true;
    if (await firstView.count()) {
      await firstView.click();
      const opened = await page.evaluate(() => document.getElementById('lightbox')?.open === true);
      await page.keyboard.press('Escape');
      const closed = await page.evaluate(() => document.getElementById('lightbox')?.open === false);
      lightboxOk = opened && closed;
    }

    const widthChecks = [];
    for (const w of [320, 375, 390, 460, 1440]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.waitForTimeout(40);
      const m = await page.evaluate((width) => ({
        width,
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflows: document.documentElement.scrollWidth > window.innerWidth,
      }), w);
      widthChecks.push(m);
    }

    return {
      ok: imgCheck.broken.length === 0 && lightboxOk && widthChecks.every((c) => !c.overflows),
      imgCheck,
      hashAfterNav,
      lightboxOk,
      widthChecks,
    };
  } finally {
    await browser.close();
  }
}

export async function buildReviewHtml(reportDir, { verifyBrowser = false } = {}) {
  const mdPath = path.join(reportDir, 'review.md');
  if (!fs.existsSync(mdPath)) {
    throw new Error(`review.md not found in ${reportDir}`);
  }
  const md = fs.readFileSync(mdPath, 'utf8');
  const folderName = path.basename(reportDir);
  const { bodyHtml, toc, mdLinks, imageRefs } = parseMarkdownToHtml(md, reportDir);
  const html = buildStandaloneHtml({ folderName, bodyHtml, toc });
  const htmlPath = path.join(reportDir, 'review.html');
  fs.writeFileSync(htmlPath, html);

  const validation = validateReport({ reportDir, md, html, mdLinks, imageRefs });
  let browserCheck = null;
  if (verifyBrowser) {
    browserCheck = await verifyHtmlInBrowser(htmlPath);
    if (!browserCheck.ok) {
      validation.ok = false;
      validation.errors.push(`Browser verification failed: ${JSON.stringify(browserCheck)}`);
    }
  }
  return { htmlPath, validation, browserCheck };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const verifyBrowser = args.includes('--verify-browser');
  const dirArg = args.find((a) => !a.startsWith('--'));
  const reportDir = resolveTargetReportDir(dirArg);
  const result = await buildReviewHtml(reportDir, { verifyBrowser });
  console.log(
    JSON.stringify(
      {
        reportDir: path.relative(ROOT_DIR, reportDir),
        htmlPath: path.relative(ROOT_DIR, result.htmlPath),
        validation: result.validation,
        browserCheck: result.browserCheck,
      },
      null,
      2,
    ),
  );
  if (!result.validation.ok) process.exit(1);
}
