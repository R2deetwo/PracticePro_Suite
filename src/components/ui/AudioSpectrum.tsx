/**
 * AudioSpectrum — the ONE live-audio visualisation shared by every dictation
 * surface (design-system phase 2, 2026-12-26): the inline VoxTrigger, the
 * Court DictationBar and the Activity Island.
 *
 * HONEST BY CONSTRUCTION: the bars are a fixed set of shape weights scaled by
 * the engine's REAL analyser energy (0–100, from the existing AnalyserNode in
 * useStreamingVox / useQuickCapture). Nothing is randomised or time-driven —
 * silence reads as a flat low cluster, speech lifts it, and no stream is ever
 * acquired for rendering (see utils/dictationPresence.ts).
 *
 * Reduced motion: the height easing is motion-safe only — under
 * prefers-reduced-motion the bars still track the real signal, just without
 * the 100ms smoothing.
 */
import React from 'react';

export type AudioSpectrumTone = 'record' | 'danger' | 'brand';

export interface AudioSpectrumProps {
  /** Live analyser energy 0–100. */
  energy: number;
  /** Number of slim bars (default 4 — the shipped VoxTrigger cluster). */
  bars?: number;
  /** Tallest bar in px (default 14) and the floor (3). */
  maxHeight?: number;
  tone?: AudioSpectrumTone;
  className?: string;
}

/** Static per-bar shape weights — the cluster's silhouette, never animated. */
const WEIGHTS = [0.9, 0.55, 1.0, 0.7, 0.8, 0.6, 0.95, 0.65];

/**
 * Pure bar-height function — deterministic, no randomness, no clock:
 * heights = floor + (energy/100) × span, scaled by each bar's static weight.
 * Silence (0) renders the floor cluster; full signal (100) tops out at the
 * tallest bar's maxHeight. Same energy → same heights, always.
 */
export function spectrumHeights(energy: number, bars = 4, maxHeight = 14): number[] {
  const count = Math.max(1, Math.min(WEIGHTS.length, bars));
  const clampedEnergy = Math.max(0, Math.min(100, Number.isFinite(energy) ? energy : 0));
  const floor = 3;
  const span = Math.max(0, maxHeight - floor);
  return WEIGHTS.slice(0, count).map((weight) => {
    const h = Math.max(floor, Math.round((floor + (clampedEnergy / 100) * span) * weight));
    return Math.min(maxHeight, h);
  });
}

export const AudioSpectrum: React.FC<AudioSpectrumProps> = ({
  energy,
  bars = 4,
  maxHeight = 14,
  tone = 'record',
  className = '',
}) => {
  const clampedEnergy = Math.max(0, Math.min(100, Number.isFinite(energy) ? energy : 0));
  return (
    <span
      className={`inline-flex items-end gap-[2px] ${className}`}
      style={{ height: `${maxHeight}px` }}
      aria-hidden="true"
      data-energy={Math.round(clampedEnergy)}
    >
      {spectrumHeights(energy, bars, maxHeight).map((height, i) => (
        <span
          key={i}
          className={`w-[3px] rounded-full ${
            tone === 'record'
              ? 'bg-red-500 dark:bg-red-400'
              : tone === 'danger'
                ? 'bg-status-danger'
                : 'bg-primary-500 dark:bg-primary-400'
          } motion-safe:transition-[height] motion-safe:duration-100 motion-safe:ease-linear motion-reduce:transition-none`}
          style={{ height: `${height}px` }}
        />
      ))}
    </span>
  );
};

export default AudioSpectrum;
