type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type MotionEffect =
  | { kind: 'bow' | 'flatten'; accent: number }
  | { kind: 'check'; size: number; stroke: number }
  | { kind: 'thinking' | 'hearts' | 'confetti' | 'dive'; t: number; strength: number }
  | { kind: 'sweat'; size: number; fall: number }
  | { kind: 'dash'; t: number; speed: number; wrapX: number };

export function ramp(t: number, start: number, end: number) {
  return Math.max(0, Math.min(1, (t - start) / (end - start)));
}

export function ease(t: number, start: number, end: number) {
  return 0.5 - 0.5 * Math.cos(Math.PI * ramp(t, start, end));
}

export function pulse(t: number, start: number, end: number) {
  return Math.sin(Math.PI * ramp(t, start, end));
}

export function hold(t: number, start: number, peak: number, release: number, end: number) {
  return ease(t, start, peak) - ease(t, release, end);
}

const WATER = '#259BFA';
const INK = '#25334A';
const WHITE = '#FFFFFF';
const PAPER = ['#38BDF8', '#F472B6', '#FACC15', '#34D399', '#A78BFA', '#FB713E'];

function dot(ctx: Context, x: number, y: number, r: number, color: string) {
  if (r < 0.1) return;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fill();
}

function line(
  ctx: Context, x: number, y: number, dx: number, dy: number, width: number, color: string,
) {
  if (width < 0.1) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + dx, y + dy);
  ctx.stroke();
}

// A light rim keeps dark accents visible on both Slack backgrounds.
function accent(ctx: Context, x: number, y: number, dx: number, dy: number, k: number) {
  line(ctx, x, y, dx * k, dy * k, 8 * k, WHITE);
  line(ctx, x, y, dx * k, dy * k, 4.5 * k, INK);
}

function check(ctx: Context, size: number, stroke: number) {
  if (size < 0.01) return;
  ctx.translate(94, 93);
  ctx.scale(size, size);
  dot(ctx, 0, 0, 28, WHITE);
  dot(ctx, 0, 0, 25, '#08AE65');
  const down = ramp(stroke, 0, 0.35);
  const up = ramp(stroke, 0.35, 1);
  if (down > 0) line(ctx, -13, 0, 9 * down, 10 * down, 6.5, WHITE);
  if (up > 0) line(ctx, -4, 10, 18 * up, -21 * up, 6.5, WHITE);
}

function thinking(ctx: Context, t: number, strength: number) {
  for (let i = 0; i < 3; i++) {
    const u = t - i * 0.15;
    const k = hold(u, 0.02, 0.14, 0.58, 0.69) + 0.17 * pulse(u, 0.1, 0.19);
    const x = 42 + i * 22;
    const y = 16 - 3 * strength * pulse(u, 0.04, 0.23);
    dot(ctx, x, y, 9 * k, WHITE);
    dot(ctx, x, y, 7 * k, INK);
  }
}

function sweat(ctx: Context, size: number, fall: number) {
  if (size < 0.01) return;
  ctx.translate(102, 31 + 75 * fall * fall);
  ctx.rotate(0.24 - 0.3 * fall);
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(0, -23);
  ctx.bezierCurveTo(4, -15, 16, -2, 16, 6);
  ctx.arc(0, 6, 16, 0, Math.PI);
  ctx.bezierCurveTo(-16, -2, -4, -15, 0, -23);
  ctx.closePath();
  ctx.lineWidth = 5;
  ctx.strokeStyle = WHITE;
  ctx.stroke();
  ctx.fillStyle = WATER;
  ctx.fill();
  line(ctx, -9, 6, 2, 5, 4, WHITE);
}

function hearts(ctx: Context, t: number, strength: number) {
  for (let i = 0; i < 2; i++) {
    const u = t - 0.23 * i;
    const pop = hold(u, 0.02, 0.18, 0.48, 0.75) + 0.13 * pulse(u, 0.14, 0.23);
    const size = pop * (1 - 0.33 * i) * (0.8 + 0.2 * strength);
    if (size < 0.01) continue;
    ctx.save();
    ctx.translate(33 + i * 14 + 5 * Math.cos(8 * u), 72 - 54 * ease(u, 0, 0.74));
    ctx.rotate(-0.27 + 0.48 * i);
    ctx.scale(size, size);
    ctx.fillStyle = i ? '#FB719E' : '#F63670';
    ctx.beginPath();
    ctx.moveTo(0, 17);
    ctx.bezierCurveTo(-40, -8, -12, -28, 0, -12);
    ctx.bezierCurveTo(12, -28, 40, -8, 0, 17);
    ctx.fill();
    ctx.restore();
  }
}

// Use fixed trajectories so thumbnail, live canvas and worker sample the same burst.
function confetti(ctx: Context, t: number, strength: number, front: boolean) {
  const count = Math.round(18 * strength);
  for (let i = 0; i < (front ? 5 : count); i++) {
    const u = ramp(t, 0.02 + (i % 5) * 0.024, 0.71 + (i % 6) * 0.052);
    if (u === 0 || u === 1) continue;
    const direction = i % 2 === 0 ? 1 : -1;
    const travel = front ? i * 6 : (i * 37) % 85;
    const x = 64 + direction * (46 - travel * u) + 5 * Math.sin(13 * u + i);
    const y = 114 - (442 - (i * 19) % 180) * u * (1 - u) + 18 * u;
    const size = Math.min(1, u * 18, (1 - u) * 16, (121 - y) / 9);
    if (size <= 0) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(10 * u + i);
    ctx.scale(size, size);
    ctx.fillStyle = PAPER[i % PAPER.length];
    const length = 5 + 7 * Math.abs(Math.sin(8 * u + i));
    ctx.fillRect(-3, -length / 2, 6, length);
    ctx.restore();
  }
}

function dive(ctx: Context, t: number, strength: number, draw: () => void) {
  // End the subject just below the lowest trough, behind the opaque wave.
  ctx.save();
  ctx.beginPath();
  ctx.rect(3, 0, 122, 105);
  ctx.clip();
  draw();
  ctx.restore();
  ctx.beginPath();
  for (let x = 3; x <= 125; x += 2) {
    ctx.lineTo(x, 99 + 4 * Math.sin(0.105 * x - 4 * Math.PI * t));
  }
  ctx.lineTo(125, 107);
  ctx.quadraticCurveTo(64, 134, 3, 107);
  ctx.fillStyle = WATER;
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    const u = ramp(t, 0.62 + i * 0.031, 0.87 + i * 0.026);
    const r = (4 + (i % 3) * 1.2) * Math.sin(Math.PI * u);
    const x = 40 + (-1) ** i * (12 + 5 * i) * u;
    const y = 97 - (17 + i * 6) * strength * Math.sin(u * Math.PI * 0.61);
    dot(ctx, x, y, r, WATER);
    if (i > 2) dot(ctx, x, y, r * 0.51, WHITE);
  }
}

/** Coordinate all layers in 128px emoji space, keeping the source at native render resolution. */
export function paintMotionLayers(
  ctx: Context, size: number, effect: MotionEffect, drawSubject: (extraX: number) => void,
) {
  const ratio = size / 128;
  const draw = (x = 0) => {
    ctx.save();
    ctx.scale(1 / ratio, 1 / ratio);
    drawSubject(x * ratio);
    ctx.restore();
  };
  ctx.save();
  ctx.scale(ratio, ratio);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (effect.kind) {
    case 'dash': {
      // Keep a transparent margin while the subject crosses the two edges.
      if (effect.wrapX) {
        ctx.beginPath();
        ctx.rect(2, 0, 124, 128);
        ctx.clip();
      }
      for (let i = 0; i < 3; i++) {
        const x = 121 - ((effect.t * 350 + i * 34) % 29);
        line(ctx, x, 37 + i * 23, -(i === 1 ? 41 : 25) * effect.speed, 0, 5 * effect.speed, WATER);
      }
      draw();
      if (effect.wrapX) draw(effect.wrapX);
      break;
    }
    case 'confetti':
      confetti(ctx, effect.t, effect.strength, false);
      draw();
      confetti(ctx, effect.t, effect.strength, true);
      break;
    case 'dive':
      dive(ctx, effect.t, effect.strength, draw);
      break;
    case 'bow':
      draw();
      accent(ctx, 12, 39, 0, 15, effect.accent);
      accent(ctx, 23, 31, 0, 14, effect.accent);
      break;
    case 'flatten':
      draw();
      for (const side of [-1, 1]) accent(ctx, 64 + side * 46, 83, side * 10, -11, effect.accent);
      break;
    case 'check':
      draw();
      check(ctx, effect.size, effect.stroke);
      break;
    case 'thinking':
      draw();
      thinking(ctx, effect.t, effect.strength);
      break;
    case 'sweat':
      draw();
      sweat(ctx, effect.size, effect.fall);
      break;
    case 'hearts':
      draw();
      hearts(ctx, effect.t, effect.strength);
      break;
  }
  ctx.restore();
}
