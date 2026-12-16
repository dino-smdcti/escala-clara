import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ACTION_LABEL,
  choiceFor,
  COMP_RULE_HINT,
  COMP_RULE_LABEL,
  COMP_RULES,
  dayIndexOf,
  DEFAULT_COMP_RULE,
  holidaysBetween,
  MAX_MONTHS,
  periodOf,
  SCOPE_LABEL,
  shortDate,
  todayIso,
  type CalendarSettings,
  type CompRule,
  type CustomHoliday,
  type Holiday,
  type HolidayAction,
} from '../../domain/calendar';
import { shiftBegin, shiftEnd } from '../../domain/engine';
import { clock, DAY_LONG, DAY_SHORT, duration, hhmm, money, moneyCents, pct, uid } from '../../domain/format';
import { isOutside, ShiftInner } from './ScheduleSection';
import type { HolidayPay, MonthlyRequest, MonthlyResult, MonthSchedule, MonthlyCell } from '../../domain/monthly';
import type { SimInput } from '../../domain/types';
import { runMonthly } from '../../runSimulation';
import { Field, TimeSelect } from '../ui';

const MONTH_OPTIONS = [1, 2, 3, 4, 5, 6].filter((n) => n <= MAX_MONTHS);
const ACTIONS: HolidayAction[] = ['closed', 'openFolga', 'openDouble', 'ignore'];
const MONTH_ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const ACTION_SHORT: Record<HolidayAction, string> = {
  closed: 'Fechado',
  openFolga: 'Abre e dá folga',
  openDouble: 'Abre e paga dobro',
  ignore: 'Não é feriado',
};

function ActionIcon({ action }: { action: HolidayAction }) {
  const p: Record<HolidayAction, ReactNode> = {
    closed: (
      <>
        <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
        <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
      </>
    ),
    openFolga: (
      <>
        <path d="M4 8h12.5M13 4.5 16.5 8 13 11.5" />
        <path d="M20 16H7.5M11 12.5 7.5 16l3.5 3.5" />
      </>
    ),
    openDouble: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M9 10.2a2 2 0 0 1 4 0c0 1.6-4 2.6-4 4.8h4M15 10l2 3M17 10l-2 3" />
      </>
    ),
    ignore: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M6.5 17.5l11-11" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {p[action]}
    </svg>
  );
}

type View = 'model' | number;

/** Lembra se a pessoa recolheu a lista de feriados. Começa aberta na primeira visita. */
const HOLIDAYS_OPEN_KEY = 'escala-clara:feriados-aberto';

function readHolidaysOpen(): boolean {
  try {
    return localStorage.getItem(HOLIDAYS_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Uma linha com o que foi escolhido para cada feriado, para mostrar com a lista recolhida. */
function holidaySummary(holidays: Holiday[], calendar: CalendarSettings, input: SimInput): string {
  const parts = holidays
    .filter((h) => choiceFor(calendar, h).action !== 'ignore')
    .map((h) => {
      const what = input.operation.days[dayIndexOf(h.date)].open ? ACTION_SHORT[choiceFor(calendar, h).action].toLowerCase() : 'já fecha';
      return `${shortDate(h.date)} ${h.name} (${what})`;
    });
  if (!parts.length) return 'Nenhum feriado marcado neste período.';
  const folga = holidays.some((h) => choiceFor(calendar, h).action === 'openFolga' && input.operation.days[dayIndexOf(h.date)].open);
  const rule = folga ? ` Folga de quem trabalha no feriado: ${COMP_RULE_LABEL[calendar.compRule ?? DEFAULT_COMP_RULE].toLowerCase()}.` : '';
  return `${parts.join(', ')}.${rule}`;
}

/** Agrupa os dias do mês em semanas de segunda a domingo, só com os dias em que há expediente ou feriado. */
function weeksOf(m: MonthSchedule): number[][] {
  const out: number[][] = [];
  m.days.forEach((d, k) => {
    if (!out.length || d.dow === 0) out.push([]);
    if (d.open || d.holiday) out[out.length - 1].push(k);
  });
  return out.filter((w) => w.length > 0);
}

function weekLabel(m: MonthSchedule, cols: number[]): string {
  const a = m.days[cols[0]].date;
  const b = m.days[cols[cols.length - 1]].date;
  return a === b ? shortDate(a) : `${Number(a.slice(8))} a ${shortDate(b)}`;
}

export function MonthlySection({
  input,
  calendar,
  onCalendarChange,
  plans,
  onResult,
  subtitle,
  model,
}: {
  input: SimInput;
  calendar: CalendarSettings;
  onCalendarChange: (c: CalendarSettings) => void;
  plans: MonthlyRequest['plans'];
  onResult: (r: MonthlyResult | null) => void;
  /** Linha abaixo do título: estratégia e jornada da semana-modelo. */
  subtitle: ReactNode;
  /** A semana-modelo editável, que o calendário repete com rodízio de folgas. */
  model: ReactNode;
}) {
  const today = todayIso();
  const period = periodOf(today, calendar.months);
  const holidays = useMemo(() => holidaysBetween(period.from, period.to, calendar.custom), [period.from, period.to, calendar.custom]);

  const [state, setState] = useState<{ loading: boolean; progress: number; error?: string; result?: MonthlyResult }>({ loading: false, progress: 0 });
  const [view, setView] = useState<View>(0);
  const [weekIdx, setWeekIdx] = useState(0);
  const [holidaysOpen, setHolidaysOpen] = useState(readHolidaysOpen);
  const toggleHolidays = (open: boolean) => {
    setHolidaysOpen(open);
    try {
      localStorage.setItem(HOLIDAYS_OPEN_KEY, open ? '1' : '0');
    } catch {
      // Sem armazenamento (modo privado): só não lembra a escolha.
    }
  };
  const hasResult = !!state.result;

  // A escala do calendário se refaz sozinha quando muda o período, um feriado ou a semana-modelo.
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(
      () => {
        setState((s) => ({ ...s, loading: true, progress: 0, error: undefined }));
        runMonthly({ input, calendar, today, plans }, (f) => alive && setState((s) => ({ ...s, progress: f })))
          .then((result) => {
            if (!alive) return;
            setState({ loading: false, progress: 1, result });
            onResult(result);
          })
          .catch((e) => alive && setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : 'Não foi possível montar a escala.' })));
      },
      hasResult ? 300 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, calendar, plans, today]);

  const setChoice = (h: Holiday, patch: Partial<{ action: HolidayAction; start: number; end: number }>) => {
    const cur = choiceFor(calendar, h);
    onCalendarChange({ ...calendar, choices: { ...calendar.choices, [h.date]: { ...cur, ...patch } } });
  };

  const res = state.result;
  const monthIdx = typeof view === 'number' && res ? Math.min(view, res.months.length - 1) : null;
  const month = monthIdx != null ? res!.months[monthIdx] : null;
  const weeks = useMemo(() => (month ? weeksOf(month) : []), [month]);
  const cols = weeks[Math.min(weekIdx, weeks.length - 1)];
  const pickMonth = (v: View) => {
    setView(v);
    setWeekIdx(0);
  };

  return (
    <section className="section" aria-labelledby="schedule">
      <div className="section-head">
        <div>
          <h2 id="schedule">Escala de trabalho</h2>
          <p>{subtitle}</p>
        </div>
      </div>

      <div className="card schedule-card">
        <div className="period-pick">
          <span className="period-label" id="period-label">
            Período
          </span>
          <div className="seg" role="radiogroup" aria-labelledby="period-label">
            {MONTH_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={calendar.months === n}
                className="seg-btn"
                onClick={() => onCalendarChange({ ...calendar, months: n })}
              >
                {n === 1 ? '1 mês' : `${n} meses`}
              </button>
            ))}
          </div>
          <span className="muted small">
            de {shortDate(period.from)}/{period.from.slice(0, 4)} a {shortDate(period.to)}/{period.to.slice(0, 4)}
          </span>
          {state.loading && (
            <span className="schedule-status small" role="status">
              <span className="progress-track">
                <span className="progress-fill" style={{ width: `${Math.max(10, state.progress * 100)}%` }} />
              </span>
              Atualizando a escala…
            </span>
          )}
        </div>

        <div className={`holiday-block${holidaysOpen ? '' : ' is-collapsed'}`}>
          <div className="holiday-head">
            <div className="holiday-head-text">
              <h4 id="holidays-title">Feriados do período</h4>
              <p className="muted small">
                {holidaysOpen
                  ? 'Escolha o que fazer em cada feriado: a escala abaixo se ajusta sozinha. Carnaval e Corpus Christi são ponto facultativo: marque se a sua cidade ou estado decretar.'
                  : holidaySummary(holidays, calendar, input)}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm holiday-toggle"
              aria-expanded={holidaysOpen}
              aria-controls="holiday-body"
              onClick={() => toggleHolidays(!holidaysOpen)}
            >
              {holidaysOpen ? 'Recolher' : 'Alterar'}
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={holidaysOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
              </svg>
            </button>
          </div>
          <div id="holiday-body" hidden={!holidaysOpen}>
            <ul className="holiday-list" aria-labelledby="holidays-title">
              {holidays.length === 0 && <li className="muted small">Nenhum feriado nacional neste período.</li>}
              {holidays.map((h) => {
                const c = choiceFor(calendar, h);
                const d = dayIndexOf(h.date);
                const day = input.operation.days[d];
                const custom = calendar.custom.find((x) => (x.yearly ? x.date.slice(5) === h.date.slice(5) : x.date === h.date));
                const opens = c.action === 'openFolga' || c.action === 'openDouble';
                return (
                  <li key={h.date} className={`holiday-row${c.action === 'ignore' || !day.open ? ' is-muted' : ''}`}>
                    <span className="date-tile" aria-label={`${shortDate(h.date)}, ${DAY_LONG[d]}`}>
                      <strong>{Number(h.date.slice(8))}</strong>
                      <span>
                        {MONTH_ABBR[Number(h.date.slice(5, 7)) - 1]}, {DAY_SHORT[d].toLowerCase()}
                      </span>
                    </span>
                    <div className="holiday-name">
                      <span className="hn">{h.name}</span>
                      <span className="tag">{SCOPE_LABEL[h.scope]}</span>
                      {custom && (
                        <button
                          type="button"
                          className="link-btn small"
                          onClick={() => onCalendarChange({ ...calendar, custom: calendar.custom.filter((x) => x.id !== custom.id) })}
                        >
                          Remover
                        </button>
                      )}
                    </div>
                    {day.open ? (
                      <div className="holiday-action">
                        <div className="seg seg-icons" role="radiogroup" aria-label={`O que fazer em ${h.name}`}>
                          {ACTIONS.map((act) => (
                            <button
                              key={act}
                              type="button"
                              role="radio"
                              aria-checked={c.action === act}
                              className={`seg-btn act-${act}`}
                              title={ACTION_LABEL[act]}
                              onClick={() => setChoice(h, { action: act })}
                            >
                              <ActionIcon action={act} />
                              <span>{ACTION_SHORT[act]}</span>
                            </button>
                          ))}
                        </div>
                        {opens && (
                          <span className="holiday-hours">
                            <TimeSelect label="Abre às" value={c.start ?? day.start} onChange={(v) => setChoice(h, { start: v })} />
                            <span className="muted">às</span>
                            <TimeSelect label="Fecha às" value={c.end ?? day.end} onChange={(v) => setChoice(h, { end: v })} />
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="muted small holiday-action">Sua empresa já fecha nesse dia</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {holidays.some((h) => choiceFor(calendar, h).action === 'openFolga' && input.operation.days[dayIndexOf(h.date)].open) && (
              <CompRulePick value={calendar.compRule ?? DEFAULT_COMP_RULE} onChange={(compRule) => onCalendarChange({ ...calendar, compRule })} />
            )}
            <AddHoliday onAdd={(h) => onCalendarChange({ ...calendar, custom: [...calendar.custom, h] })} />
          </div>
        </div>

        <div className="month-tabs" role="tablist" aria-label="O que mostrar">
          {res?.months.map((m, k) => (
            <button key={m.label} type="button" role="tab" aria-selected={view === k} className="month-tab" onClick={() => pickMonth(k)}>
              {m.label}
              {m.partialFrom && <span className="month-tab-from"> a partir de {shortDate(m.partialFrom)}</span>}
            </button>
          ))}
          <button type="button" role="tab" aria-selected={view === 'model'} className="month-tab month-tab-model" onClick={() => pickMonth('model')}>
            <PencilIcon />
            Semana-modelo
          </button>
        </div>

        {state.error && <p className="toast-error">{state.error}</p>}

        {view === 'model' ? (
          <div className="schedule-view">
            <p className="muted small schedule-lead">
              É a semana que se repete no calendário, com rodízio de folgas entre quem tem a mesma função. Toque em qualquer horário para mudar: o impacto aparece na hora e os meses são refeitos.
            </p>
            {model}
          </div>
        ) : !month || !cols ? (
          <p className="muted schedule-lead">Montando a escala do período…</p>
        ) : (
          <div className={`schedule-view${state.loading ? ' is-stale' : ''}`}>
            <MonthSummary m={month} />
            <div className="week-pick" role="tablist" aria-label="Semana">
              <span className="period-label">Semana</span>
              {weeks.map((w, k) => (
                <button
                  key={month.days[w[0]].date}
                  type="button"
                  role="tab"
                  aria-selected={cols === w}
                  className={`week-chip${w.some((i) => month.days[i].holiday) ? ' has-holiday' : ''}`}
                  onClick={() => setWeekIdx(k)}
                >
                  {weekLabel(month, w)}
                </button>
              ))}
            </div>
            <MonthWeekTable m={month} rows={res!.rows} cols={cols} />
            <Legend comp={month.cells.some((r) => cols.some((k) => r[k].comp))} />
            <p className="small muted schedule-note">
              {weekNote(month, cols)}Para mudar um horário, edite a{' '}
              <button type="button" className="link-btn" onClick={() => pickMonth('model')}>
                semana-modelo
              </button>
              : o calendário segue ela.
            </p>
            {res!.alerts.length > 0 && (
              <div className="alerts" style={{ marginTop: 18 }}>
                {res!.alerts.map((a) => (
                  <div key={a} className="alert">
                    <span className="alert-icon" aria-hidden="true">
                      i
                    </span>
                    <p>{a}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      </div>
    </section>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  );
}

function weekNote(m: MonthSchedule, cols: number[]): string {
  const journeys = [...new Set(cols.map((k) => m.days[k].journey))];
  const hol = cols.map((k) => m.days[k]).filter((d) => d.holiday);
  const parts: string[] = [`Jornada de ${journeys.join('h e ')}h nesta semana.`];
  if (hol.length) parts.push(`${hol.map((d) => `${shortDate(d.date)} ${d.holiday!.name}: ${ACTION_LABEL[d.holiday!.action].toLowerCase()}`).join('; ')}.`);
  return parts.join(' ') + ' ';
}

/** Uma semana do calendário no mesmo desenho da semana-modelo: entrada e saída, faixa do dia e intervalo. */
function MonthWeekTable({ m, rows, cols }: { m: MonthSchedule; rows: MonthlyResult['rows']; cols: number[] }) {
  const visible = rows.map((_, ri) => ri).filter((ri) => cols.some((k) => m.cells[ri][k].st !== 'absent'));
  const staffed = cols.map((k) => visible.filter((ri) => m.cells[ri][k].st === 'work').length);
  return (
    <div className="table-wrap">
      <table className="data schedule">
        <thead>
          <tr>
            <th scope="col">Funcionário</th>
            {cols.map((k) => {
              const d = m.days[k];
              return (
                <th scope="col" key={d.date} className={d.holiday ? 'is-holiday' : undefined}>
                  {DAY_SHORT[d.dow]} <span className="day-date">{shortDate(d.date)}</span>
                  <span className="day-hours">{d.win ? `${hhmm(d.win.ws)}–${hhmm(d.win.we)}` : 'Fechado'}</span>
                  {d.holiday && <span className="day-holiday">{d.holiday.name}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {visible.map((ri) => {
            const r = rows[ri];
            const hire = r.kind === 'hireFull' || r.kind === 'hirePart';
            let weekMin = 0;
            let days = 0;
            for (const k of cols) {
              const c = m.cells[ri][k];
              if (c.st === 'work' && c.s) {
                weekMin += c.s.work + c.s.otBefore + c.s.otAfter;
                days++;
              }
            }
            return (
              <tr key={r.id} className={hire ? 'is-hire' : undefined}>
                <th scope="row" className="who">
                  {r.name}
                  <small>
                    {days === 1 ? '1 dia' : `${days} dias`}, {duration(weekMin / 60)} na semana
                  </small>
                  <small>{duration(m.totals[ri].workMin / 60)} no mês</small>
                </th>
                {cols.map((k) => (
                  <td key={k}>
                    <MonthCell c={m.cells[ri][k]} d={m.days[k]} hire={hire} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Pessoas trabalhando</th>
            {cols.map((k, i) => (
              <td key={k} className="num">
                {staffed[i]}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function MonthCell({ c, d, hire }: { c: MonthlyCell; d: MonthSchedule['days'][number]; hire: boolean }) {
  if (c.st === 'work' && c.s) {
    const win = d.win ?? { ws: shiftBegin(c.s), we: shiftEnd(c.s) };
    return (
      <div className={`slot-btn is-static${hire ? ' hire' : ''}${c.hw ? ' hw' : ''}${isOutside(d.win, c.s) ? ' outside' : ''}`}>
        <ShiftInner s={c.s} win={win} />
        {c.hw && (
          <span className="hw-tag">
            trabalha no feriado
            {c.noComp && <span className="hw-comp">sem folga no prazo: pago em dobro</span>}
            {c.compLater && <span className="hw-comp">folga depois do período</span>}
            {c.compOn && <span className="hw-comp">
                folga {dayIndexOf(c.compOn) >= 5 ? 'no' : 'na'} {DAY_SHORT[dayIndexOf(c.compOn)].toLowerCase()} {shortDate(c.compOn)}
              </span>}
          </span>
        )}
      </div>
    );
  }
  if (c.comp) {
    return (
      <div className="slot-btn is-static off comp" title={`Folga compensatória do feriado de ${shortDate(c.comp)}`}>
        <span className="t">Folga do feriado</span>
        <span className="comp-of">compensa {shortDate(c.comp)}</span>
      </div>
    );
  }
  const label = c.st === 'off' ? 'Folga' : c.st === 'holiday' ? 'Feriado' : c.st === 'closed' ? 'Fechado' : 'Ainda não contratado';
  return (
    <div className={`slot-btn is-static off${c.st === 'holiday' ? ' holiday' : ''}${c.st === 'absent' ? ' absent' : ''}`}>
      <span className="t">{label}</span>
    </div>
  );
}

/** Quando cai a folga de quem trabalha num feriado "Abre e dá folga". */
function CompRulePick({ value, onChange }: { value: CompRule; onChange: (v: CompRule) => void }) {
  return (
    <div className="comp-rule">
      <div className="comp-rule-text">
        <strong id="comp-rule-label">Folga de quem trabalha no feriado</strong>
        <p className="muted small">{COMP_RULE_HINT[value]} Confira o prazo na convenção coletiva da sua categoria.</p>
      </div>
      <div className="seg comp-rule-seg" role="radiogroup" aria-labelledby="comp-rule-label">
        {COMP_RULES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={value === r} onClick={() => onChange(r)}>
            {COMP_RULE_LABEL[r]}
          </button>
        ))}
      </div>
    </div>
  );
}

function AddHoliday({ onAdd }: { onAdd: (h: CustomHoliday) => void }) {
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [yearly, setYearly] = useState(true);
  const [scope, setScope] = useState<'municipal' | 'estadual'>('municipal');
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const add = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Escolha a data do feriado.');
      return;
    }
    onAdd({ id: uid(), name: name.trim() || (scope === 'municipal' ? 'Feriado municipal' : 'Feriado estadual'), date, yearly, scope });
    setName('');
    setDate('');
    setError(null);
    setOpen(false);
  };
  if (!open)
    return (
      <button type="button" className="add-holiday-toggle" onClick={() => setOpen(true)}>
        <span aria-hidden="true">+</span> Incluir feriado estadual ou municipal
      </button>
    );
  return (
    <div className="add-holiday">
      <h4>Novo feriado estadual ou municipal</h4>
      <div className="row">
        <Field label="Nome" className="grow">
          <input className="input" aria-label="Nome do feriado" value={name} placeholder="Ex.: Aniversário da cidade" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Data">
          <input className="input num" type="date" aria-label="Data do feriado" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Tipo">
          <select className="select" aria-label="Tipo de feriado" value={scope} onChange={(e) => setScope(e.target.value as 'municipal' | 'estadual')}>
            <option value="municipal">Municipal</option>
            <option value="estadual">Estadual</option>
          </select>
        </Field>
        <label className="check" style={{ alignSelf: 'center' }}>
          <input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} />
          Repete todo ano
        </label>
      </div>
      <div className="add-holiday-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={add}>
          Incluir feriado
        </button>
        <button type="button" className="link-btn small" onClick={() => setOpen(false)}>
          Cancelar
        </button>
      </div>
      {error && (
        <p className="toast-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function MonthSummary({ m }: { m: MonthSchedule }) {
  const holidays = m.days.filter((d) => d.holiday);
  const extra = m.otCost + m.holidayCost + m.hireCost;
  return (
    <>
    <dl className="kpis kpis-4">
      <div className="kpi">
        <dt>Cobertura no mês</dt>
        <dd>{pct(m.coverage, 1)}</dd>
      </div>
      <div className="kpi">
        <dt>Horas extras</dt>
        <dd>{money(m.otCost)}</dd>
      </div>
      <div className="kpi">
        <dt>Feriados pagos em dobro</dt>
        <dd>{money(m.holidayCost)}</dd>
      </div>
      <div className="kpi">
        <dt>Custo adicional no mês</dt>
        <dd>{money(extra)}</dd>
      </div>
      {(holidays.length > 0 || m.journeys.length > 1) && (
        <p className="small muted" style={{ gridColumn: '1 / -1' }}>
          {holidays.length > 0 &&
            `Feriados: ${holidays.map((d) => `${shortDate(d.date)} ${d.holiday!.name} (${ACTION_LABEL[d.holiday!.action].toLowerCase()})`).join('; ')}. `}
          {m.journeys.length > 1 && `Neste mês a jornada muda de ${m.journeys[0]}h para ${m.journeys[m.journeys.length - 1]}h.`}
        </p>
      )}
    </dl>
    {m.holidayPay.map((h) => (
      <HolidayPayBox key={h.date} h={h} />
    ))}
    </>
  );
}

/** De onde vem o valor do feriado pago em dobro: quem trabalhou, quantas horas e quanto custa cada hora. */
function HolidayPayBox({ h }: { h: HolidayPay }) {
  const d = dayIndexOf(h.date);
  const minutes = h.people.reduce((a, p) => a + p.minutes, 0);
  return (
    <section className="holiday-pay" aria-label={`Custo do feriado ${h.name}`}>
      <header className="holiday-pay-head">
        <div>
          <h4>
            {DAY_SHORT[d]} {shortDate(h.date)}, {h.name}
          </h4>
          <p className="muted small">
            {h.people.length} {h.people.length === 1 ? 'pessoa trabalha' : 'pessoas trabalham'}
            {h.noComp ? ' sem folga dentro do prazo' : ''}, {clock(minutes)} no total. Cada hora é paga mais uma vez, com {pct(h.charges)} de encargos.
          </p>
        </div>
        <p className="holiday-pay-total">
          <span className="muted small">Pago a mais</span>
          <strong>{money(h.total)}</strong>
        </p>
      </header>
      {h.people.length > 0 ? (
        <div className="table-wrap">
          <table className="data holiday-pay-table">
            <thead>
              <tr>
                <th scope="col">Pessoa e turno</th>
                <th scope="col" className="num">Horas × hora com encargos</th>
                <th scope="col" className="num">Pago a mais</th>
              </tr>
            </thead>
            <tbody>
              {h.people.map((p, i) => (
                <tr key={i}>
                  <th scope="row">
                    {p.name}
                    <span className="sub">
                      {hhmm(p.begin)}–{hhmm(p.end)}
                    </span>
                  </th>
                  <td className="num">
                    <span className="nw">{clock(p.minutes)} ×</span> <span className="nw">{moneyCents(p.hourCost)}</span>
                  </td>
                  <td className="num">{money(p.cost)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="num">{clock(minutes)}</td>
                <td className="num">{money(h.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className="muted small">Ninguém da equipe contratada trabalha nesse feriado, então não há valor em dobro.</p>
      )}
      <p className="muted small holiday-pay-note">
        Sem folga compensatória dentro do prazo, o dia trabalhado no feriado é pago em dobro (Lei 605/1949, art. 9º): o salário do mês já cobre a primeira vez, e o valor acima é a segunda. Horas extras feitas nesse dia entram em Horas extras, com adicional de 100%.
      </p>
    </section>
  );
}

function Legend({ comp }: { comp: boolean }) {
  return (
    <div className="legend schedule-legend">
      <span>
        <i className="lg lg-work" />
        Turno, com a faixa do dia e o intervalo
      </span>
      <span>
        <i className="lg lg-off" />
        Folga
      </span>
      <span>
        <i className="lg lg-holiday" />
        Feriado (descanso remunerado)
      </span>
      <span>
        <i className="lg lg-hw" />
        Trabalha no feriado
      </span>
      {comp && (
        <span>
          <i className="lg lg-comp" />
          Folga do feriado (compensa o feriado trabalhado)
        </span>
      )}
    </div>
  );
}
