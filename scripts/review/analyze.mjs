#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { GifReader } from 'omggif';
import { ROOT_DIR, resolveTargetReportDir } from './init-dir.mjs';

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// RFC 2083 PNG decoder supporting 8-bit colorType 0, 2, 3 (PLTE+tRNS), 4, 6
export function decodePngRgba(bytes) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || !sig.every((b, i) => bytes[i] === b)) {
    throw new Error('Invalid PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let plte = null;
  let trns = null;
  const idats = [];

  while (pos + 8 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 8);
    const len = view.getUint32(0);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const dataStart = pos + 8;
    const data = bytes.subarray(dataStart, dataStart + len);
    pos = dataStart + len + 4;
    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = dv.getUint32(0);
      height = dv.getUint32(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      plte = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG bitDepth=${bitDepth} interlace=${interlace}`);
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[srcOff + x];
      const a = x >= channels ? recon[dstOff + x - channels] : 0;
      const b = y > 0 ? recon[prevOff + x] : 0;
      const c = x >= channels && y > 0 ? recon[prevOff + x - channels] : 0;
      let val = rawByte;
      if (filter === 1) val = (rawByte + a) & 255;
      else if (filter === 2) val = (rawByte + b) & 255;
      else if (filter === 3) val = (rawByte + ((a + b) >> 1)) & 255;
      else if (filter === 4) val = (rawByte + paeth(a, b, c)) & 255;
      recon[dstOff + x] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (colorType === 6) {
      rgba[o] = recon[o];
      rgba[o + 1] = recon[o + 1];
      rgba[o + 2] = recon[o + 2];
      rgba[o + 3] = recon[o + 3];
    } else if (colorType === 2) {
      const s = i * 3;
      rgba[o] = recon[s];
      rgba[o + 1] = recon[s + 1];
      rgba[o + 2] = recon[s + 2];
      rgba[o + 3] = 255;
    } else if (colorType === 3) {
      const idx = recon[i];
      rgba[o] = plte ? plte[idx * 3] : 0;
      rgba[o + 1] = plte ? plte[idx * 3 + 1] : 0;
      rgba[o + 2] = plte ? plte[idx * 3 + 2] : 0;
      rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
    } else if (colorType === 4) {
      const s = i * 2;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = recon[s];
      rgba[o + 3] = recon[s + 1];
    } else {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = recon[i];
      rgba[o + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function analyzeRgbaFrame(rgba, width, height) {
  let visible = 0;
  let semiTransparent = 0;
  let borderTouch = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a > 0) {
        visible++;
        if (a < 255) semiTransparent++;
        if (x === 0 || x === width - 1 || y === 0 || y === height - 1) borderTouch++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return {
    visiblePixels: visible,
    transparentPixels: width * height - visible,
    semiTransparentPixels: semiTransparent,
    borderTouchPixels: borderTouch,
    bbox: visible > 0 ? { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
    frameHash: sha256(rgba).slice(0, 16),
  };
}

function analyzePngBytes(bytes, id, role, checkSlackTarget) {
  const { width, height, rgba } = decodePngRgba(bytes);
  const f = analyzeRgbaFrame(rgba, width, height);
  const violations = [];
  if (checkSlackTarget) {
    if (width !== 128 || height !== 128) violations.push(`dim=${width}x${height}`);
    if (bytes.length >= 131072) violations.push(`bytes=${bytes.length}>=131072`);
    if (f.visiblePixels === 0) violations.push('empty');
  }
  const centerIdx = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  return {
    id,
    role,
    format: 'png',
    byteSize: bytes.length,
    sha256: sha256(bytes),
    width,
    height,
    under128KiB: bytes.length < 131072,
    visiblePixels: f.visiblePixels,
    transparentPixels: f.transparentPixels,
    semiTransparentPixels: f.semiTransparentPixels,
    borderTouchPixels: f.borderTouchPixels,
    bbox: f.bbox,
    uniqueFrames: f.visiblePixels > 0 ? 1 : 0,
    centerRgba: [rgba[centerIdx], rgba[centerIdx + 1], rgba[centerIdx + 2], rgba[centerIdx + 3]],
    violations,
  };
}

function analyzeGifBytes(bytes, id, role, checkSlackTarget) {
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  const gr = new GifReader(bytes);
  const width = gr.width;
  const height = gr.height;
  const frameCount = gr.numFrames();
  const loopCount = gr.loopCount();

  const canvas = new Uint8Array(width * height * 4);
  let prevBackup = null;
  const delaysMs = [];
  const disposals = [];
  const transparentIndices = [];
  const frames = [];
  const hashes = new Set();
  let minVis = Infinity;
  let maxVis = 0;
  let borderTouchFrames = 0;
  let maxBorderTouchPixels = 0;
  let emptyFrames = 0;
  let semiTotal = 0;

  for (let i = 0; i < frameCount; i++) {
    const info = gr.frameInfo(i);
    if (info.disposal === 3) prevBackup = canvas.slice();
    gr.decodeAndBlitFrameRGBA(i, canvas);
    const fm = analyzeRgbaFrame(canvas, width, height);
    const delayMs = info.delay * 10;
    delaysMs.push(delayMs);
    disposals.push(info.disposal);
    transparentIndices.push(info.transparent_index);
    hashes.add(fm.frameHash);
    if (fm.visiblePixels < minVis) minVis = fm.visiblePixels;
    if (fm.visiblePixels > maxVis) maxVis = fm.visiblePixels;
    if (fm.visiblePixels === 0) emptyFrames++;
    if (fm.borderTouchPixels > 0) {
      borderTouchFrames++;
      if (fm.borderTouchPixels > maxBorderTouchPixels) maxBorderTouchPixels = fm.borderTouchPixels;
    }
    semiTotal += fm.semiTransparentPixels;
    frames.push({
      index: i,
      delayMs,
      disposal: info.disposal,
      transparentIndex: info.transparent_index,
      visiblePixels: fm.visiblePixels,
      borderTouchPixels: fm.borderTouchPixels,
      bbox: fm.bbox,
      hash: fm.frameHash,
    });

    if (info.disposal === 2) {
      for (let y = info.y; y < info.y + info.height; y++) {
        for (let x = info.x; x < info.x + info.width; x++) {
          const p = (y * width + x) * 4;
          canvas[p] = canvas[p + 1] = canvas[p + 2] = canvas[p + 3] = 0;
        }
      }
    } else if (info.disposal === 3 && prevBackup) {
      canvas.set(prevBackup);
    }
  }

  const totalDurationMs = delaysMs.reduce((a, b) => a + b, 0);
  const violations = [];
  if (checkSlackTarget) {
    if (width !== 128 || height !== 128) violations.push(`dim=${width}x${height}`);
    if (bytes.length >= 131072) violations.push(`bytes=${bytes.length}>=131072`);
    if (frameCount < 1 || frameCount > 50) violations.push(`frames=${frameCount}`);
    if (loopCount !== 0) violations.push(`loopCount=${loopCount}`);
    if (!disposals.every((d) => d === 2)) violations.push(`disposals=${JSON.stringify(disposals)}`);
    if (!transparentIndices.every((t) => t === 0)) violations.push(`transIdx=${JSON.stringify(transparentIndices)}`);
    if (!delaysMs.every((d) => d >= 20)) violations.push('delay<20ms');
    if (maxVis === 0) violations.push('all-empty');
  }

  return {
    id,
    role,
    format: 'gif',
    header,
    byteSize: bytes.length,
    sha256: sha256(bytes),
    width,
    height,
    under128KiB: bytes.length < 131072,
    frameCount,
    totalDurationMs,
    loopCount,
    allDisposal2: disposals.every((d) => d === 2),
    allTransparentIndex0: transparentIndices.every((t) => t === 0),
    delaysMs,
    visiblePixelsMin: minVis === Infinity ? 0 : minVis,
    visiblePixelsMax: maxVis,
    semiTransparentPixels: semiTotal,
    emptyFrames,
    uniqueFrames: hashes.size,
    borderTouchFrames,
    maxBorderTouchPixels,
    frames,
    violations,
  };
}

export function analyzeReportOutputs(reportDir) {
  const inputsDir = path.join(reportDir, 'inputs');
  const exportsDir = path.join(reportDir, 'exports');
  const resultsJsonPath = path.join(reportDir, 'results.json');
  const summaryJsonPath = path.join(reportDir, 'results-summary.json');

  const results = {
    analyzedAt: new Date().toISOString(),
    tool: `Node ${process.version} + RFC2083 zlib PNG decoder + omggif 1.0.10 + fflate 0.8.2`,
    inputs: [],
    zips: [],
    outputs: [],
    failures: [],
    anomalies: {
      violations: [],
      borderTouchExports: [],
      staticMultiFrameGifs: [],
      emptyFramesInGifs: [],
    },
    summary: {},
  };

  if (fs.existsSync(inputsDir)) {
    for (const f of fs.readdirSync(inputsDir).sort()) {
      const p = path.join(inputsDir, f);
      if (!fs.statSync(p).isFile()) continue;
      const bytes = fs.readFileSync(p);
      const ext = path.extname(f).toLowerCase();
      try {
        if (ext === '.png') {
          results.inputs.push(analyzePngBytes(bytes, `inputs/${f}`, 'input', false));
        } else if (ext === '.gif') {
          results.inputs.push(analyzeGifBytes(bytes, `inputs/${f}`, 'input', false));
        } else {
          results.inputs.push({
            id: `inputs/${f}`,
            role: 'input',
            format: ext.slice(1),
            byteSize: bytes.length,
            sha256: sha256(bytes),
            note: 'Non-PNG/GIF source asset (verified via browser decode & SHA-256)',
          });
        }
      } catch (e) {
        results.inputs.push({
          id: `inputs/${f}`,
          role: 'input',
          format: ext.slice(1),
          byteSize: bytes.length,
          sha256: sha256(bytes),
          decodeSkippedReason: `Intentional corrupt test asset: ${e.message}`,
        });
      }
    }
  }

  if (fs.existsSync(exportsDir)) {
    for (const f of fs.readdirSync(exportsDir).sort()) {
      const p = path.join(exportsDir, f);
      if (!fs.statSync(p).isFile()) continue;
      const bytes = fs.readFileSync(p);
      const ext = path.extname(f).toLowerCase();
      try {
        if (ext === '.png') {
          results.outputs.push(analyzePngBytes(bytes, f, 'standalone', true));
        } else if (ext === '.gif') {
          results.outputs.push(analyzeGifBytes(bytes, f, 'standalone', true));
        } else if (ext === '.zip') {
          const unzipped = unzipSync(new Uint8Array(bytes));
          const entryNames = Object.keys(unzipped);
          results.zips.push({
            id: f,
            byteSize: bytes.length,
            sha256: sha256(bytes),
            entryCount: entryNames.length,
            entries: entryNames,
          });
          for (const ename of entryNames) {
            const ebytes = Buffer.from(unzipped[ename]);
            const eext = path.extname(ename).toLowerCase();
            if (eext === '.png') {
              results.outputs.push(analyzePngBytes(ebytes, `${f}/${ename}`, 'zip-entry', true));
            } else if (eext === '.gif') {
              results.outputs.push(analyzeGifBytes(ebytes, `${f}/${ename}`, 'zip-entry', true));
            } else {
              results.failures.push({ id: `${f}/${ename}`, reason: `Unexpected extension in ZIP: ${eext}` });
            }
          }
        }
      } catch (e) {
        results.failures.push({ id: f, reason: e.message });
      }
    }
  }

  for (const o of results.outputs) {
    if (o.violations.length > 0) {
      results.anomalies.violations.push({ id: o.id, violations: o.violations });
    }
    if (o.format === 'png' && o.borderTouchPixels > 0) {
      results.anomalies.borderTouchExports.push({ id: o.id, format: 'png', borderTouchPixels: o.borderTouchPixels });
    }
    if (o.format === 'gif') {
      if (o.borderTouchFrames > 0) {
        results.anomalies.borderTouchExports.push({
          id: o.id,
          format: 'gif',
          borderTouchFrames: o.borderTouchFrames,
          frameCount: o.frameCount,
          maxBorderTouchPixels: o.maxBorderTouchPixels,
        });
      }
      if (o.frameCount > 1 && o.uniqueFrames <= 1) {
        results.anomalies.staticMultiFrameGifs.push({ id: o.id, frameCount: o.frameCount });
      }
      if (o.emptyFrames > 0) {
        results.anomalies.emptyFramesInGifs.push({ id: o.id, emptyFrames: o.emptyFrames, frameCount: o.frameCount });
      }
    }
  }

  const standaloneCount = results.outputs.filter((o) => o.role === 'standalone').length;
  const zipEntryCount = results.outputs.filter((o) => o.role === 'zip-entry').length;
  const pngCount = results.outputs.filter((o) => o.format === 'png').length;
  const gifCount = results.outputs.filter((o) => o.format === 'gif').length;
  const totalGifFrames = results.outputs.filter((o) => o.format === 'gif').reduce((s, o) => s + o.frameCount, 0);

  results.summary = {
    standaloneFiles: standaloneCount,
    zipFiles: results.zips.length,
    zipEntries: zipEntryCount,
    totalOutputImages: results.outputs.length,
    pngImages: pngCount,
    gifImages: gifCount,
    totalGifFrames,
    decodeFailures: results.failures.length,
    violationsCount: results.anomalies.violations.length,
    borderTouchExportsCount: results.anomalies.borderTouchExports.length,
  };

  fs.writeFileSync(resultsJsonPath, JSON.stringify(results, null, 2) + '\n');

  // Compact AI-friendly digest without per-frame arrays (~8 KB instead of ~500 KB)
  const compactOutputs = results.outputs.map(({ frames, delaysMs, ...rest }) => rest);
  const compactInputs = results.inputs.map(({ frames, delaysMs, ...rest }) => rest);
  fs.writeFileSync(
    summaryJsonPath,
    JSON.stringify(
      {
        analyzedAt: results.analyzedAt,
        tool: results.tool,
        summary: results.summary,
        anomalies: results.anomalies,
        failures: results.failures,
        zips: results.zips,
        inputs: compactInputs,
        outputs: compactOutputs,
      },
      null,
      2,
    ) + '\n',
  );

  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const reportDir = resolveTargetReportDir(process.argv[2]);
  const res = analyzeReportOutputs(reportDir);
  console.log(
    JSON.stringify(
      {
        reportDir: path.relative(ROOT_DIR, reportDir),
        summary: res.summary,
        anomalies: res.anomalies,
        failures: res.failures,
      },
      null,
      2,
    ),
  );
}
