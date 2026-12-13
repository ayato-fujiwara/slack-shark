import { useEffect, useRef, useState } from 'react';
import {
  MOTION_PRESETS,
  createDefaultSettings,
  getAnimationMeta,
} from '../lib/animations/registry';
import { drawMotionTileFrame } from '../lib/animations/thumbnailPreview';
import { SAMPLE_SHARK_THUMB_URL } from '../lib/loaders/sampleLoader';

// Offer both spin directions, plus every motion available for a still image.
const LOGO_MOTIONS = [
  ...MOTION_PRESETS.map(preset => ({ preset, direction: 'cw' as const })),
  { preset: getAnimationMeta('spin'), direction: 'ccw' as const },
];

const LOGO_SIZE = 28;
const STAGE_SIZE = LOGO_SIZE + 8;
const STAGE_WIDTH = `${(STAGE_SIZE / LOGO_SIZE) * 100}%`;
const LOGO_SETTINGS = {
  ...createDefaultSettings(),
  fitMode: 'bbox' as const,
  paddingPx: 0,
  scale: LOGO_SIZE / STAGE_SIZE,
};

export function SharkLogo() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef(0);
  const playOnLoad = useRef(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  function play(image: HTMLImageElement) {
    playOnLoad.current = !image.complete;
    if (playOnLoad.current) return;
    if (!image.naturalWidth || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    cancelAnimationFrame(frameRef.current);
    const { preset, direction } = LOGO_MOTIONS[Math.floor(Math.random() * LOGO_MOTIONS.length)];
    const options = { ...LOGO_SETTINGS, direction };
    const { naturalWidth: width, naturalHeight: height } = image;
    const sprite = { canvas: image, bbox: { width, height, cx: width / 2, cy: height / 2 } };
    // Start these loops with the shark visible at its resting size.
    const phase = preset.id === 'peek' ? 0.5 : preset.id === 'zoom' ? 0.3 : 0;
    const start = performance.now();
    const draw = (now: number) => {
      const progress = Math.max(0, now - start) / (preset.defaultDurationSec * 1000);
      if (progress >= 1) {
        setPlaying(false);
        return;
      }
      drawMotionTileFrame(ctx, canvas.width, sprite, preset.id, progress + phase, options);
      frameRef.current = requestAnimationFrame(draw);
    };
    setPlaying(true);
    draw(start);
  }

  return (
    <span className="shark-logo relative size-7 shrink-0 select-none">
      <img
        src={SAMPLE_SHARK_THUMB_URL}
        alt="Slack Shark"
        width={LOGO_SIZE}
        height={LOGO_SIZE}
        className={`size-full ${playing ? 'opacity-0' : ''}`}
        draggable={false}
        onLoad={event => {
          if (playOnLoad.current) play(event.currentTarget);
        }}
        onPointerEnter={event => {
          if (event.pointerType === 'mouse') play(event.currentTarget);
        }}
        onPointerUp={event => {
          if (event.pointerType !== 'mouse' && event.isPrimary) play(event.currentTarget);
        }}
      />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        hidden={!playing}
        width={STAGE_SIZE * 4}
        height={STAGE_SIZE * 4}
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2"
        style={{ width: STAGE_WIDTH, height: STAGE_WIDTH, maxWidth: 'none' }}
      />
    </span>
  );
}
