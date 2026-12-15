import type { HourCell } from '../domain/engine';
import { DAY_SHORT } from '../domain/format';

function mix(a: [number, number, number], b: [number, number, number], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

const LIGHT: [number, number, number] = [226, 240, 238];
const PETROL: [number, number, number] = [15, 110, 110];
const SHORT_LIGHT: [number, number, number] = [246, 197, 189];
const SHORT_DEEP: [number, number, number] = [192, 57, 43];

export function hourRange(hours: HourCell[][]): [number, number] {
  let lo = 24;
  let hi = 0;
  hours.forEach((day) =>
    day.forEach((c, h) => {
      if (c.demand > 0 || c.staff > 0) {
        lo = Math.min(lo, h);
        hi = Math.max(hi, h + 1);
      }
    }),
  );
  if (lo >= hi) return [8, 18];
  return [lo, hi];
}

/**
 * Mapa da semana hora a hora.
 * - "demand": intensidade = quantas pessoas são necessárias.
 * - "coverage": verde quando a equipe dá conta, vermelho quando falta gente, azul quando sobra.
 */
export function Ribbon({ hours, mode, animate = false, label }: { hours: HourCell[][]; mode: 'demand' | 'coverage'; animate?: boolean; label: string }) {
  const [lo, hi] = hourRange(hours);
  const cols = hi - lo;
  const maxDemand = Math.max(1, ...hours.flat().map((c) => c.demand));
  const template = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
  const axisStep = cols > 14 ? 3 : cols > 8 ? 2 : 1;

  return (
    <div>
      <div className={`ribbon ${animate ? 'animate' : ''}`} role="img" aria-label={label}>
        {hours.map((day, d) => (
          <RibbonRow key={d} d={d} day={day.slice(lo, hi)} lo={lo} mode={mode} maxDemand={maxDemand} template={template} animate={animate} />
        ))}
        <div className="ribbon-axis" style={template} aria-hidden="true">
          {Array.from({ length: cols }, (_, k) => (
            <span key={k}>{(lo + k) % axisStep === 0 ? `${lo + k}h` : ''}</span>
          ))}
        </div>
      </div>
      {mode === 'coverage' ? (
        <div className="legend">
          <span>
            <i style={{ background: 'rgb(150, 205, 196)' }} />
            Equipe na medida
          </span>
          <span>
            <i style={{ background: '#c0392b' }} />
            Falta gente
          </span>
          <span>
            <i style={{ background: '#9ec5ea' }} />
            Sobra gente
          </span>
          <span>
            <i style={{ border: '1px dashed #c9d4d9' }} />
            Fechado
          </span>
        </div>
      ) : (
        <div className="legend">
          <span>
            <i style={{ background: mix(LIGHT, PETROL, 0.15) }} />
            Pouca gente
          </span>
          <span>
            <i style={{ background: mix(LIGHT, PETROL, 1) }} />
            Mais gente ({Math.round(maxDemand)} pessoas no pico)
          </span>
        </div>
      )}
    </div>
  );
}

function RibbonRow({
  d,
  day,
  lo,
  mode,
  maxDemand,
  template,
  animate,
}: {
  d: number;
  day: HourCell[];
  lo: number;
  mode: 'demand' | 'coverage';
  maxDemand: number;
  template: React.CSSProperties;
  animate: boolean;
}) {
  return (
    <>
      <div className="ribbon-day" aria-hidden="true">
        {DAY_SHORT[d]}
      </div>
      <div className="ribbon-row" style={template} aria-hidden="true">
        {day.map((c, k) => {
          const h = lo + k;
          const closed = c.demand === 0 && c.staff === 0;
          let bg: string | undefined;
          let title: string;
          if (closed) title = `${DAY_SHORT[d]} ${h}h: fechado`;
          else if (mode === 'demand') {
            bg = c.demand > 0 ? mix(LIGHT, PETROL, Math.min(1, 0.15 + (0.85 * c.demand) / maxDemand)) : undefined;
            title = `${DAY_SHORT[d]} ${h}h: ${ppl(c.demand)} ${c.demand < 2 ? 'necessária' : 'necessárias'}`;
          } else {
            const surplus = c.staff - c.demand;
            if (c.short >= 0.05) {
              bg = mix(SHORT_LIGHT, SHORT_DEEP, Math.min(1, c.short / 2));
              title = `${DAY_SHORT[d]} ${h}h: ${c.short < 2 ? 'falta' : 'faltam'} ${ppl(c.short)} (precisa de ${fmt(c.demand)}, tem ${fmt(c.staff)})`;
            } else if (surplus >= 1 && c.demand > 0) {
              bg = '#9ec5ea';
              title = `${DAY_SHORT[d]} ${h}h: ${ppl(surplus)} a mais que o necessário`;
            } else if (c.demand === 0) {
              bg = '#e8eef1';
              title = `${DAY_SHORT[d]} ${h}h: equipe fora do horário de atendimento`;
            } else {
              bg = 'rgb(150, 205, 196)';
              title = `${DAY_SHORT[d]} ${h}h: equipe na medida (${ppl(c.staff)})`;
            }
          }
          return (
            <div
              key={k}
              className={`ribbon-cell ${closed ? 'closed' : ''}`}
              style={{ background: bg, animationDelay: animate ? `${(d * 0.04 + k * 0.025).toFixed(2)}s` : undefined }}
              title={title}
            />
          );
        })}
      </div>
    </>
  );
}

/** "0,5 pessoa", "1 pessoa", "2,8 pessoas": abaixo de 2 o substantivo fica no singular. */
function ppl(v: number): string {
  return `${fmt(v)} ${Math.round(v * 10) / 10 < 2 ? 'pessoa' : 'pessoas'}`;
}

function fmt(v: number): string {
  return (Math.round(v * 10) / 10).toString().replace('.', ',');
}
