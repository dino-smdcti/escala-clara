import type { ReactNode } from 'react';
import type { SegmentId } from '../domain/types';
import type { LunchMode } from '../domain/types';

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const SEGMENT_PATHS: Record<SegmentId, ReactNode> = {
  supermercado: (
    <>
      <path d="M3 4h2.2l2.3 10.5a1.5 1.5 0 0 0 1.5 1.2h8.3a1.5 1.5 0 0 0 1.4-1.1L20.5 8H6.2" />
      <circle cx="9.5" cy="19.5" r="1.3" />
      <circle cx="17" cy="19.5" r="1.3" />
    </>
  ),
  restaurante: (
    <>
      <path d="M4 16.5h16M5.5 16.5a6.5 6.5 0 0 1 13 0" />
      <path d="M12 8.5V7M10.5 7h3" />
      <path d="M3.5 19.5h17" />
    </>
  ),
  padaria: (
    <>
      <path d="M5 17.5c-1.6-1.6-1.4-5 1.2-7.6l2.7-2.7c2.6-2.6 6-2.8 7.6-1.2s1.4 5-1.2 7.6l-2.7 2.7c-2.6 2.6-6 2.8-7.6 1.2z" />
      <path d="M9.2 9.6l2.2 2.2M11.9 7.3l2.2 2.2M7 12.3l2.2 2.2" />
    </>
  ),
  loja: (
    <>
      <path d="M8.5 4 4 6.5l1.6 3.6L7.5 9v11h9V9l1.9 1.1L20 6.5 15.5 4a3.5 3.5 0 0 1-7 0z" />
    </>
  ),
  farmacia: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </>
  ),
  escritorio: (
    <>
      <path d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h7A1.5 1.5 0 0 1 15 5.5V20M15 10h2.5A1.5 1.5 0 0 1 19 11.5V20M3.5 20h17" />
      <path d="M8 8h1.5M10.5 8H12M8 11.5h1.5M10.5 11.5H12M8 15h1.5M10.5 15H12" />
    </>
  ),
  servicos: (
    <>
      <path d="M14.5 5.5a4 4 0 0 0-5 5L4.5 15.5a2.1 2.1 0 0 0 3 3l5-5a4 4 0 0 0 5-5l-2.4 2.4-2.3-.6-.6-2.3z" />
    </>
  ),
  outro: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" strokeDasharray="3 2.6" />
      <path d="M12 8.5v7M8.5 12h7" />
    </>
  ),
};

export function SegmentIcon({ id }: { id: SegmentId }) {
  return (
    <svg className="seg-icon" viewBox="0 0 24 24" {...stroke} aria-hidden="true">
      {SEGMENT_PATHS[id]}
    </svg>
  );
}

/**
 * Miniatura de três turnos lado a lado; o vão claro em cada faixa é o almoço.
 * A posição dos vãos mostra como cada forma de intervalo funciona.
 */
const LUNCH_GAPS: Record<LunchMode, number[]> = {
  together: [20, 20, 20],
  staggered: [8, 30, 18],
  groups: [12, 28, 12],
  auto: [14, 26, 8],
};

export function LunchIcon({ mode }: { mode: LunchMode }) {
  const auto = mode === 'auto';
  return (
    <svg className="lunch-icon" viewBox="0 0 64 40" aria-hidden="true">
      {LUNCH_GAPS[mode].map((gx, k) => {
        const y = 7 + k * 11;
        return (
          <g key={k}>
            <rect x="3" y={y} width={auto ? 44 : 58} height="6" rx="3" className="li-bar" />
            <rect x={gx} y={y - 1.5} width="11" height="9" rx="2.5" className="li-gap" />
          </g>
        );
      })}
      {auto && (
        <>
          <path d="M56 6l1.8 4 4 1.8-4 1.8-1.8 4-1.8-4-4-1.8 4-1.8z" className="li-spark" />
          <path d="M55 23l1.1 2.4 2.4 1.1-2.4 1.1L55 30l-1.1-2.4-2.4-1.1 2.4-1.1z" className="li-spark" />
        </>
      )}
    </svg>
  );
}
