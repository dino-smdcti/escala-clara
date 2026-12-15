import { adequacyPlan, recOf, STRATEGIES } from '../../domain/diagnosis';
import { clock, duration, money, plural } from '../../domain/format';
import { journeyByHours } from '../../domain/rules';
import type { SimInput, SimulationResult } from '../../domain/types';

type Status = { kind: 'past' | 'now' | 'next'; label: string };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const br = (s: string) => s.split('-').reverse().join('/');

function statusOf(from: string | null, until: string | null, today: string): Status {
  if (until && today > until) return { kind: 'past', label: 'Encerrada' };
  if (!from || today >= from) return { kind: 'now', label: 'Em vigor hoje' };
  const days = Math.round((Date.parse(`${from}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 86400000);
  if (days <= 1) return { kind: 'next', label: 'Começa amanhã' };
  if (days < 60) return { kind: 'next', label: `Começa em ${days} dias` };
  const months = Math.round(days / 30.44);
  if (months < 12) return { kind: 'next', label: `Começa em ${months} meses` };
  const years = Math.round(months / 12);
  return { kind: 'next', label: `Começa em ${plural(years, 'ano', 'anos')}` };
}

function CostChip({ impact }: { impact: number | null }) {
  if (impact == null) return <span className="plan-cost">Custo depende das vendas</span>;
  if (Math.abs(impact) < 1) return <span className="plan-cost tone-good">Sem custo extra</span>;
  if (impact < 0) return <span className="plan-cost tone-good">Economia de {money(-impact)} por mês</span>;
  return <span className="plan-cost tone-warn">+{money(impact)} por mês</span>;
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.14" />
      <path d="M6 10.2l2.6 2.6L14 7.4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Plano de adequação: uma etapa por jornada, na ordem em que entram em vigor. */
export function AdequacyPlan({ input, result }: { input: SimInput; result: SimulationResult }) {
  const steps = adequacyPlan(input, result.journeys);
  const today = iso(new Date());

  return (
    <ol className="plan-line">
      {steps.map((p, k) => {
        const J = journeyByHours(p.journey);
        const st = statusOf(J.from, J.until, today);
        const j = result.journeys.find((x) => x.hours === p.journey)!;
        const r = recOf(j);
        const hires = r.metrics.hiresFull + r.metrics.hiresPart;
        const prev = k > 0 ? steps[k - 1].impact : null;
        const change = p.impact != null && prev != null ? p.impact - prev : null;
        const when = J.from ? `A partir de ${br(J.from)}` : `Até ${br(J.until!)}`;
        return (
          <li key={p.journey} className={`plan-step is-${st.kind}`}>
            <span className="plan-dot" aria-hidden="true">
              {k + 1}
            </span>
            <article className="plan-card">
              <header className="plan-head">
                <div className="plan-when">
                  <span className="plan-hours">{p.journey}h</span>
                  <span>
                    <strong>{when}</strong>
                    <small>
                      {clock(J.dailyMin)} por dia em 5 dias, divisor {J.divisor}
                    </small>
                  </span>
                </div>
                <span className={`plan-status is-${st.kind}`}>{st.label}</span>
              </header>

              <div className="plan-facts">
                <CostChip impact={p.impact} />
                <span className="plan-fact">{STRATEGIES[r.strategy].name}</span>
                {hires > 0 && <span className="plan-fact">{plural(hires, 'contratação', 'contratações')}</span>}
                {r.metrics.overtimeHoursWeek > 0 && <span className="plan-fact">{duration(r.metrics.overtimeHoursWeek)} extras por semana</span>}
                {change != null && Math.abs(change) >= 1 && (
                  <span className="plan-delta">
                    {change > 0 ? `${money(change)} a mais` : `${money(-change)} a menos`} que na etapa anterior
                  </span>
                )}
              </div>

              <h3>{p.title}</h3>
              <ul className="plan-actions">
                {p.actions.map((a) => (
                  <li key={a}>
                    <CheckIcon />
                    <span>{a}</span>
                  </li>
                ))}
              </ul>
            </article>
          </li>
        );
      })}
    </ol>
  );
}
