import { useState } from 'react';

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  onChange: (val: number) => void;
}) {
  // Keep intermediate input such as "-" and "0." intact while typing.
  const [draft, setDraft] = useState<string | null>(null);
  const apply = (next: number) => {
    if (!Number.isFinite(next)) return;
    const rounded = Number(next.toFixed(decimals));
    const bounded = Math.max(min, Math.min(max, rounded));
    if (bounded !== value) onChange(bounded);
  };
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={draft ?? Number(value.toFixed(decimals))}
      onChange={(e) => {
        const { value: text, valueAsNumber } = e.currentTarget;
        setDraft(text);
        if (valueAsNumber >= min && valueAsNumber <= max) apply(valueAsNumber);
      }}
      onBlur={(e) => {
        if (draft !== null) apply(e.currentTarget.valueAsNumber);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
      className="h-full w-full min-w-0 bg-transparent text-right text-ink [appearance:textfield] focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    />
  );
}

export function PropSlider({
  label,
  min,
  max,
  step,
  value,
  unit = '',
  decimals = 0,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  decimals?: number;
  onChange: (val: number) => void;
}) {
  return (
    <div className="grid grid-cols-[78px_1fr_56px] items-center gap-2 max-lg:grid-cols-[72px_1fr_84px]">
      <span className="truncate text-xs text-ink-muted">{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider w-full"
      />
      <div className="flex h-7 items-center rounded-xs border border-edge bg-canvas px-1.5 font-mono text-xs tabular-nums text-ink max-lg:h-[46px]">
        <NumberField
          label={`${label} 数値入力`}
          min={min}
          max={max}
          step={step}
          decimals={decimals}
          value={value}
          onChange={onChange}
        />
        {unit && <span className="ml-0.5 shrink-0 text-ink-muted">{unit}</span>}
      </div>
    </div>
  );
}
