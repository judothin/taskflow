import React, { useEffect, useRef, useState } from 'react';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { startWeather, WEATHER_KINDS } from '../lib/weather';
import './WeatherLayer.css';

const reducedQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => !!reducedQuery?.matches);
  useEffect(() => {
    if (!reducedQuery) return undefined;
    const on = () => setReduced(reducedQuery.matches);
    reducedQuery.addEventListener?.('change', on);
    return () => reducedQuery.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

export const effectAmount = (v) => Math.min(Math.max(Number(v) || 1, 0.4), 2);

/**
 * The chosen falling effect over the whole app. It never takes clicks.
 * Switching effects cross-fades: the old canvas fades out while the new one
 * fades in.
 */
export default function WeatherLayer() {
  const { colors } = useThemeCustomization();
  const reduced = useReducedMotion();
  const kind = WEATHER_KINDS.includes(colors.effect) && !reduced ? colors.effect : null;
  const amount = effectAmount(colors.effectAmount);
  const [layers, setLayers] = useState([]); // [{ id, kind, amount }]

  useEffect(() => {
    setLayers(prev => {
      const live = prev.filter(l => !l.leaving);
      const cur = live[live.length - 1];
      if (cur && cur.kind === kind && cur.amount === amount) return prev;
      const next = prev.map(l => ({ ...l, leaving: true }));
      if (kind) next.push({ id: `${kind}-${Date.now()}`, kind, amount });
      return next;
    });
  }, [kind, amount]);

  const drop = (id) => setLayers(prev => prev.filter(l => l.id !== id));

  if (!layers.length) return null;
  return (
    <div className="tf-weather" aria-hidden="true">
      {layers.map(l => (
        <WeatherCanvas key={l.id} kind={l.kind} amount={l.amount} leaving={l.leaving} onGone={() => drop(l.id)} />
      ))}
    </div>
  );
}

function WeatherCanvas({ kind, amount, leaving, onGone }) {
  const ref = useRef(null);
  const stopRef = useRef(null);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  useEffect(() => {
    const stop = startWeather(ref.current, kind, { amount });
    stopRef.current = stop;
    return () => stop(true);
  }, [kind, amount]);

  useEffect(() => {
    if (!leaving) return undefined;
    stopRef.current?.();
    const t = setTimeout(() => goneRef.current(), 1000);
    return () => clearTimeout(t);
  }, [leaving]);

  return <canvas ref={ref} className="tf-weather-canvas" />;
}

/** A small live sample of an effect, for the settings tiles. */
export function WeatherPreview({ kind, amount = 1 }) {
  const ref = useRef(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!kind || reduced) return undefined;
    // Previews are small, so give them more to look at per pixel.
    const stop = startWeather(ref.current, kind, { amount: amount * (kind === 'leaves' ? 9 : 2.2), fadeIn: 400 });
    return () => stop(true);
  }, [kind, amount, reduced]);
  return <canvas ref={ref} className="tf-weather-preview" aria-hidden="true" />;
}
