import { SLACK_EMOJI_MAX_FRAMES } from './gifVerifier';

export const ORIGINAL_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const GIF_MAX_DELAY_MS = 65_535 * 10;

export interface OriginalFrameSample {
  index: number;
  nextIndex: number;
}

/**
 * Uniformly samples `targetCount` strictly-increasing frame indices across `0..srcLen-1`
 * and returns contiguous `[index, nextIndex)` slices so total source duration is preserved.
 */
export function sampleOriginalFrameIndices(
  srcLen: number,
  targetCount: number,
): OriginalFrameSample[] {
  if (srcLen <= 0) return [];
  const count = Math.max(1, Math.min(srcLen, Math.round(targetCount)));
  if (count === 1) return [{ index: 0, nextIndex: srcLen }];
  const out: OriginalFrameSample[] = [];
  // Preserve both ends of the motion, including a long-held final pose.
  const indexAt = (k: number) => Math.round((k * (srcLen - 1)) / (count - 1));
  for (let k = 0; k < count; k++) {
    const index = indexAt(k);
    const nextIndex = k + 1 < count ? indexAt(k + 1) : srcLen;
    out.push({ index, nextIndex });
  }
  return out;
}

function selectPoses(sourceMs: readonly number[], rate: number, limit: number) {
  // A burst of short poses must fit its own timespan. Otherwise reserving
  // 20ms for every pose can consume almost all of a neighbouring long hold.
  const poses: number[] = [];
  for (let i = 0; i < sourceMs.length;) {
    if (sourceMs[i] >= 40 * rate) {
      poses.push(i++);
      continue;
    }
    const first = i;
    let duration = 0;
    // Include neighbouring short holds that can cover the rounding deficit.
    while (i < sourceMs.length && sourceMs[i] < 40 * rate) duration += sourceMs[i++];
    const count = Math.min(i - first, Math.max(2, Math.floor(duration / rate / 20)));
    for (let k = 0; k < count; k++) {
      const last = i === sourceMs.length && k === count - 1;
      poses.push(last ? i - 1 : first + Math.floor(k * (i - first) / count));
    }
  }

  if (poses.length <= limit) return poses;
  // Preserve both endpoints. In each interior interval prefer a long hold
  // over a short neighbour, breaking ties at the uniformly sampled pose.
  const slots = sampleOriginalFrameIndices(poses.length, limit);
  let start = 1;
  return slots.map(({ index, nextIndex }, slot) => {
    if (slot === 0 || slot === slots.length - 1) return poses[index];
    const end = slot === slots.length - 2 ? poses.length - 1 : 1 + Math.floor((index + nextIndex) / 2);
    let best = index;
    for (let i = start; i < end; i++) {
      if (sourceMs[poses[i]] > sourceMs[poses[best]]) best = i;
    }
    start = end;
    return poses[best];
  });
}

function poseClock(sourceMs: readonly number[], rate: number, totalCs: number, limit: number) {
  const indices = selectPoses(sourceMs, rate, limit);
  const delaysMs: number[] = [];
  let elapsed = 0;
  let playedCs = 0;
  for (const [step, index] of indices.entries()) {
    const nextIndex = indices[step + 1] ?? sourceMs.length;
    for (let i = index; i < nextIndex; i++) elapsed += sourceMs[i];
    const remaining = indices.length - step - 1;
    const endCs = Math.min(totalCs - 2 * remaining, Math.max(playedCs + 2, Math.round(elapsed / rate / 10)));
    delaysMs.push((endCs - playedCs) * 10);
    playedCs = endCs;
  }
  // A legal input delay can exceed GIF's 16-bit delay field in slow motion.
  // Repeat the same pose without rounding away any of its duration.
  const counts = delaysMs.map(ms => Math.ceil(ms / GIF_MAX_DELAY_MS));
  const required = counts.reduce((sum, count) => sum + count, 0);
  return { indices, delaysMs, counts, required };
}

/**
 * Keep the editor, speed tiles and exported GIF on the same variable clock.
 * Round cumulative boundaries, not each frame, to avoid drift over a loop.
 * GIFs use 10ms ticks. Reserve two ticks for each remaining frame, thinning
 * fast inputs if necessary but keeping the first and last poses when possible.
 */
export function originalTimeline(
  sourceMs: readonly number[],
  speed = 1,
  maxFrames = SLACK_EMOJI_MAX_FRAMES,
  animateEffects = false,
) {
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const totalMs = sourceMs.reduce((sum, ms) => sum + ms, 0);
  const totalCs = Math.max(2 * Math.min(sourceMs.length, 2), Math.round(totalMs / rate / 10));
  const limit = Math.min(maxFrames, Math.floor(totalCs / 2));
  let clock = poseClock(sourceMs, rate, totalCs, limit);
  // Reserve slots for repeated poses, even when the input already fills the
  // frame budget. The encoder still rejects an unrepresentable duration.
  while (clock.required > maxFrames && clock.indices.length > 2) {
    const fewer = Math.max(2, clock.indices.length - (clock.required - maxFrames));
    clock = poseClock(sourceMs, rate, totalCs, fewer);
  }
  const { indices, delaysMs, counts, required } = clock;
  if (required > maxFrames || (!animateEffects && required === indices.length)) {
    return { indices, delaysMs };
  }

  // Keep effects moving through long-held poses. Split the longest hold
  // first, respecting both the GIF frame budget and each source boundary.
  const target = animateEffects ? Math.min(maxFrames, Math.max(12, Math.round(totalCs / 5))) : required;
  for (let n = required; n < target; n++) {
    let best = -1;
    let longest = 0;
    delaysMs.forEach((ms, i) => {
      const hold = ms / counts[i];
      if (hold > longest && ms >= (counts[i] + 1) * 20) {
        best = i;
        longest = hold;
      }
    });
    if (best < 0) break;
    counts[best]++;
  }
  const animated = { indices: [] as number[], delaysMs: [] as number[] };
  counts.forEach((count, i) => {
    let startCs = 0;
    for (let step = 1; step <= count; step++) {
      const endCs = Math.round(step * delaysMs[i] / (count * 10));
      animated.indices.push(indices[i]);
      animated.delaysMs.push((endCs - startCs) * 10);
      startCs = endCs;
    }
  });
  return animated;
}
