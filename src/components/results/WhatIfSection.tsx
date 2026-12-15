import { useState, type ReactNode } from 'react';
import { absenceImpact, isFull, recOf, STRATEGIES } from '../../domain/diagnosis';
import type { Ctx } from '../../domain/engine';
import { DAY_LONG, duration, hhmm, minutesLabel, money, pct } from '../../domain/format';
import type { Plan, SimInput, SimulationResult } from '../../domain/types';
import { runSimulation } from '../../runSimulation';

type WhatIfId = 'hire' | 'closeEarly' | 'noOT' | 'longerLunch' | 'absence' | 'noSaturday';

const ITEMS: { id: WhatIfId; label: string }[] = [
  { id: 'hire', label: 'E se eu contratar mais uma pessoa?' },
  { id: 'closeEarly', label: 'E se eu fechar uma hora mais cedo?' },
  { id: 'noOT', label: 'E se eu eliminar todas as horas extras?' },
  { id: 'longerLunch', label: 'E se eu aumentar o horário de almoço?' },
  { id: 'absence', label: 'E se um funcionário faltar?' },
  { id: 'noSaturday', label: 'E se eu não abrir aos sábados?' },
];

function mainRole(input: SimInput): string {
  const weight = (id: string) => (input.demand.base[id] ?? 0) * 10 + input.demand.peaks.reduce((a, p) => a + (p.counts[id] ?? 0), 0);
  return [...input.roles].filter((r) => r.count > 0).sort((a, b) => weight(b.id) - weight(a.id))[0]?.id ?? input.roles[0]?.id;
}

export function transform(id: WhatIfId, input: SimInput): { input: SimInput; note: string } | null {
  const d: SimInput = structuredClone(input);
  switch (id) {
    case 'hire': {
      const roleId = mainRole(input);
      const role = input.roles.find((r) => r.id === roleId);
      d.forcedHires = [{ roleId, kind: 'full' }];
      return { input: d, note: `Simulamos a contratação de mais um(a) ${role?.name.toLowerCase() ?? 'funcionário'} em jornada integral.` };
    }
    case 'closeEarly':
      d.operation.days.forEach((day) => {
        if (day.open && day.end - day.start > 120) day.end -= 60;
      });
      return { input: d, note: 'Simulamos o fechamento uma hora mais cedo em todos os dias. O custo abaixo não inclui as vendas dessa hora.' };
    case 'noOT':
      d.prefs.overtime = false;
      return { input: d, note: 'Simulamos a mesma situação sem nenhuma hora extra.' };
    case 'longerLunch':
      if (d.lunch.minutes >= 120) return null;
      d.lunch.minutes = Math.min(120, d.lunch.minutes + 30);
      return { input: d, note: `Simulamos o almoço com ${d.lunch.minutes} minutos.` };
    case 'noSaturday':
      if (!d.operation.days[5].open) return null;
      d.operation.days[5].open = false;
      return { input: d, note: 'Simulamos a empresa fechada aos sábados.' };
    default:
      return null;
  }
}

type Rec = ReturnType<typeof recOf>;
type Outcome = { note: string; res: SimulationResult } | { text: string; tone: Tone };
type Tone = 'good' | 'warn' | 'neutral';

/** O que cada pergunta vai testar, com os números da própria empresa. null = não se aplica. */
function detailOf(id: WhatIfId, input: SimInput): string | null {
  const open = input.operation.days.filter((d) => d.open);
  switch (id) {
    case 'hire': {
      const role = input.roles.find((r) => r.id === mainRole(input));
      return `Mais um(a) ${role?.name.toLowerCase() ?? 'funcionário'} em jornada integral`;
    }
    case 'closeEarly': {
      const end = Math.max(...open.map((d) => d.end));
      return open.length ? `Fechar às ${hhmm(end - 60)}, e não às ${hhmm(end)}` : null;
    }
    case 'noOT':
      return 'Cobrir os picos só com a equipe e contratações';
    case 'longerLunch':
      return input.lunch.minutes >= 120 ? null : `Almoço de ${minutesLabel(Math.min(120, input.lunch.minutes + 30))}, e não de ${minutesLabel(input.lunch.minutes)}`;
    case 'absence':
      return 'Testa a ausência de cada pessoa, dia a dia';
    case 'noSaturday':
      return input.operation.days[5].open ? 'Fechar no sábado e redistribuir a equipe' : null;
  }
}

const NA: Partial<Record<WhatIfId, string>> = {
  longerLunch: 'O almoço já tem 2 horas, o máximo sem acordo',
  noSaturday: 'Sua empresa já não abre aos sábados',
  closeEarly: 'Sem dias de funcionamento para testar',
};

export function WhatIfSection({ input, result, hours, ctx, plan }: { input: SimInput; result: SimulationResult; hours: number; ctx: Ctx; plan: Plan }) {
  const [active, setActive] = useState<WhatIfId | null>(null);
  const [loading, setLoading] = useState<WhatIfId | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Resultados já calculados para esta simulação: voltar a uma pergunta é instantâneo.
  const [cache, setCache] = useState<{ input: SimInput; data: Partial<Record<WhatIfId, Outcome>> }>({ input, data: {} });
  const data = cache.input === input ? cache.data : {};

  const run = async (id: WhatIfId) => {
    setActive(id);
    setError(null);
    if (id === 'absence' || data[id]) return;
    const t = transform(id, input);
    if (!t) return;
    setLoading(id);
    try {
      const res = await runSimulation(t.input);
      setCache((c) => ({ input, data: { ...(c.input === input ? c.data : {}), [id]: { note: t.note, res } } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível simular.');
    } finally {
      setLoading((l) => (l === id ? null : l));
    }
  };

  const absence = (): Outcome => {
    const a = absenceImpact(ctx, plan);
    if (!a) return { text: 'Não há funcionários na escala para simular uma falta.', tone: 'neutral' };
    if (a.hoursShort > 0.05)
      return {
        tone: 'warn',
        text: `A falta que mais pesa é a de ${a.worker} ${a.day >= 5 ? "num" : "numa"} ${DAY_LONG[a.day]}: a cobertura desse dia cai de ${pct(a.before)} para ${pct(a.after)} e ficam ${duration(a.hoursShort)} sem gente suficiente. Vale combinar antes quem cobre essa pessoa.`,
      };
    return { tone: 'good', text: 'Sua escala aguenta uma falta: em qualquer dia, a ausência de uma pessoa não deixa horários descobertos.' };
  };

  const before = recOf(result.journeys.find((j) => j.hours === hours)!);
  const outcome = active === 'absence' ? absence() : active ? data[active] : undefined;
  const item = ITEMS.find((it) => it.id === active);

  return (
    <section className="section screen-only" aria-labelledby="whatif">
      <div className="section-head">
        <div>
          <h2 id="whatif">Simulações rápidas</h2>
          <p>Cada pergunta refaz as contas da jornada de {hours}h com uma mudança e compara com o resultado de hoje.</p>
        </div>
      </div>
      <div className="whatif-grid">
        {ITEMS.map((it) => {
          const detail = detailOf(it.id, input);
          return (
            <button
              key={it.id}
              type="button"
              className={`whatif-btn${loading === it.id ? ' is-loading' : ''}`}
              aria-pressed={active === it.id}
              disabled={detail === null}
              onClick={() => run(it.id)}
            >
              <span className="whatif-icon">
                <WhatIfIcon id={it.id} />
              </span>
              <span className="whatif-text">
                <strong>{it.label}</strong>
                <span>{detail ?? NA[it.id]}</span>
              </span>
              <span className="whatif-go" aria-hidden="true">
                {loading === it.id ? <span className="spinner" /> : data[it.id] ? <CheckIcon /> : <ArrowIcon />}
              </span>
            </button>
          );
        })}
      </div>

      {active && item && (
        <div className="whatif-result" aria-live="polite">
          <div className="whatif-result-head">
            <span className="whatif-icon">
              <WhatIfIcon id={item.id} />
            </span>
            <div>
              <h3>{item.label}</h3>
              {outcome && 'note' in outcome && <p className="muted small">{outcome.note}</p>}
            </div>
          </div>
          {error && <p className="toast-error">{error}</p>}
          {loading === active && <p className="muted whatif-wait">Refazendo as contas da jornada de {hours}h…</p>}
          {outcome && 'text' in outcome && <p className={`whatif-verdict tone-${outcome.tone}`}>{outcome.text}</p>}
          {outcome && 'res' in outcome && <Comparison before={before} after={recOf(outcome.res.journeys.find((j) => j.hours === hours)!)} />}
        </div>
      )}
    </section>
  );
}

function Comparison({ before, after }: { before: Rec; after: Rec }) {
  const v = verdict(before, after);
  const mb = before.metrics;
  const ma = after.metrics;
  const rows: { label: string; a: string; b: string; delta: string; tone: Tone }[] = [
    {
      label: 'Melhor alternativa',
      a: STRATEGIES[before.strategy].name,
      b: STRATEGIES[after.strategy].name,
      delta: before.strategy === after.strategy ? 'Igual' : 'Muda',
      tone: 'neutral',
    },
    {
      label: 'Cobertura do atendimento',
      a: pct(mb.coverage, 1),
      b: pct(ma.coverage, 1),
      ...delta(ma.coverage - mb.coverage, 0.0005, (d) => `${(d * 100).toFixed(1).replace('.', ',')} p.p.`, true),
    },
    {
      label: 'Custo adicional por mês',
      a: before.impact == null ? 'Depende das vendas' : money(before.impact),
      b: after.impact == null ? 'Depende das vendas' : money(after.impact),
      ...(before.impact != null && after.impact != null ? delta(after.impact - before.impact, 20, (d) => money(d), false) : { delta: '–', tone: 'neutral' as Tone }),
    },
    {
      label: 'Horas extras por semana',
      a: duration(mb.overtimeHoursWeek),
      b: duration(ma.overtimeHoursWeek),
      ...delta(ma.overtimeHoursWeek - mb.overtimeHoursWeek, 0.05, (d) => duration(d), false),
    },
    {
      label: 'Novas contratações',
      a: String(mb.hiresFull + mb.hiresPart),
      b: String(ma.hiresFull + ma.hiresPart),
      ...delta(ma.hiresFull + ma.hiresPart - (mb.hiresFull + mb.hiresPart), 0.5, (d) => String(d), false),
    },
  ];
  return (
    <>
      <p className={`whatif-verdict tone-${v.tone}`}>{v.text}</p>
      <div className="table-wrap">
        <table className="data whatif-table">
          <thead>
            <tr>
              <th scope="col">Indicador</th>
              <th scope="col" className="right">
                Hoje
              </th>
              <th scope="col" className="right">
                Com a mudança
              </th>
              <th scope="col" className="right">
                Diferença
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td className="right">{r.a}</td>
                <td className="right strong">{r.b}</td>
                <td className="right">
                  <span className={`delta tone-${r.tone}`}>{r.delta}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Diferença com sinal e cor: verde quando melhora, laranja quando piora. */
function delta(d: number, eps: number, fmt: (abs: number) => string, higherIsBetter: boolean): { delta: string; tone: Tone } {
  if (Math.abs(d) < eps) return { delta: 'Igual', tone: 'neutral' };
  const better = higherIsBetter ? d > 0 : d < 0;
  return { delta: `${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}`, tone: better ? 'good' : 'warn' };
}

function verdict(a: Rec, b: Rec): { text: string; tone: Tone } {
  if (isFull(a) && !isFull(b)) return { tone: 'warn', text: `Com essa mudança faltaria gente em alguns horários (cobertura de ${pct(b.metrics.coverage)}).` };
  if (!isFull(a) && isFull(b)) return { tone: 'good', text: 'Com essa mudança, todos os horários ficam cobertos.' };
  if (a.impact != null && b.impact != null) {
    const diff = b.impact - a.impact;
    if (Math.abs(diff) < 20) return { tone: 'neutral', text: 'O custo praticamente não muda.' };
    return diff < 0 ? { tone: 'good', text: `Você economizaria cerca de ${money(-diff)} por mês.` } : { tone: 'warn', text: `Você gastaria cerca de ${money(diff)} a mais por mês.` };
  }
  return { tone: 'neutral', text: 'Compare os números abaixo.' };
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h13M13 6l6 6-6 6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function WhatIfIcon({ id }: { id: WhatIfId }) {
  const paths: Record<WhatIfId, ReactNode> = {
    hire: (
      <>
        <circle cx="10" cy="8" r="3.5" />
        <path d="M3.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" />
      </>
    ),
    closeEarly: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12l-3 2" />
        <path d="M17.5 3.5 20.5 6.5" />
      </>
    ),
    noOT: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12h3.5M5.5 18.5l13-13" />
      </>
    ),
    longerLunch: (
      <>
        <path d="M5 10h12v3a6 6 0 0 1-12 0z" />
        <path d="M18 12h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5c-.8 1 .8 2 0 3M12 3.5c-.8 1 .8 2 0 3" />
      </>
    ),
    absence: (
      <>
        <circle cx="10" cy="8" r="3.5" />
        <path d="M3.5 20a6.5 6.5 0 0 1 13 0M17 8.5l4 4M21 8.5l-4 4" />
      </>
    ),
    noSaturday: (
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="2" />
        <path d="M3.5 10h17M8 3v4M16 3v4M9.5 13.5l5 5M14.5 13.5l-5 5" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[id]}
    </svg>
  );
}
