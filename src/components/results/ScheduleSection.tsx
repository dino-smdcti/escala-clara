import { useState } from 'react';
import { lunchFor, shiftBegin, shiftEnd, type Ctx } from '../../domain/engine';
import { DAY_LONG, DAY_SHORT, duration, hhmm, minutesLabel } from '../../domain/format';
import { LEGAL } from '../../domain/rules';
import type { Plan, Shift, WorkerDef } from '../../domain/types';
import { Dialog, Field, TimeSelect } from '../ui';

export function workerTag(w: WorkerDef): string {
  if (w.kind === 'owner') return 'Proprietário(a)';
  if (w.kind === 'hireFull') return `Contratar, integral ${w.weeklyMin / 60}h`;
  if (w.kind === 'hirePart') return `Contratar, parcial ${w.weeklyMin / 60}h`;
  return `${w.weeklyMin / 60}h por semana`;
}

export function shiftLabel(s: Shift): string {
  return `${hhmm(shiftBegin(s))}–${hhmm(shiftEnd(s))}`;
}

/** Quanto do turno cai fora do horário de trabalho da empresa naquele dia (antes de abrir / depois de fechar). */
const OUTSIDE_TOLERANCE = 10;

type Win = { ws: number; we: number };

export function outsideWindow(win: Win | null, s: Shift): { before: number; after: number } {
  if (!win) return { before: 0, after: 0 };
  return { before: Math.max(0, win.ws - shiftBegin(s)), after: Math.max(0, shiftEnd(s) - win.we) };
}

/** Até 10 minutos é arredondamento da jornada (art. 58, §1º, da CLT): não vale aviso. */
export function isOutside(win: Win | null, s: Shift): boolean {
  const out = outsideWindow(win, s);
  return out.before + out.after > OUTSIDE_TOLERANCE;
}

/** Conteúdo de um turno: horário, faixa do dia, intervalo, extras e o que passa do horário. */
export function ShiftInner({ s, win }: { s: Shift; win: Win }) {
  const out = outsideWindow(win, s);
  return (
    <>
      <span className="t">{shiftLabel(s)}</span>
      <ShiftBar win={win} s={s} />
      {s.lunch > 0 && <BreakLabel start={s.lunchStart} minutes={s.lunch} />}
      {s.otBefore + s.otAfter > 0 && <span className="x">+{minutesLabel(s.otBefore + s.otAfter)} extra</span>}
      {isOutside(win, s) && <span className="x">{out.before > 0 ? `${minutesLabel(out.before)} antes de abrir` : `${minutesLabel(out.after)} após fechar`}</span>}
    </>
  );
}

/** Intervalo do turno: ícone (talheres no almoço, xícara na pausa curta) e horário de início e fim. */
function BreakLabel({ start, minutes }: { start: number; minutes: number }) {
  const lunch = minutes > LEGAL.shortBreak;
  const name = lunch ? 'Almoço' : 'Pausa';
  const range = `${hhmm(start)}–${hhmm(start + minutes)}`;
  return (
    <span className="l" title={`${name} das ${hhmm(start)} às ${hhmm(start + minutes)}`}>
      <svg className="l-ico" viewBox="0 0 16 16" aria-hidden="true">
        {lunch ? (
          <path d="M4 1.5v4.2a1.6 1.6 0 0 0 1.2 1.55V14.5M2.4 1.5v3.8M5.6 1.5v3.8M11.6 14.5V1.5c-1.6.6-2.4 2.4-2.4 4.6 0 1.6.8 2.4 2.4 2.4" />
        ) : (
          <path d="M2.5 6h8.5v3.5a3.5 3.5 0 0 1-3.5 3.5H6A3.5 3.5 0 0 1 2.5 9.5V6Zm8.5 1h1a1.75 1.75 0 0 1 0 3.5h-1.3M5 1.8v2M7.5 1.8v2" />
        )}
      </svg>
      <span className="sr-only">{name} </span>
      {range}
    </span>
  );
}

export function ScheduleTable({
  plan,
  ctx,
  onEdit,
}: {
  plan: Plan;
  ctx: Ctx;
  onEdit?: (wi: number, d: number, s: Shift | null) => void;
}) {
  const [editing, setEditing] = useState<{ wi: number; d: number } | null>(null);
  // Dias em que a empresa fecha não viram coluna: só ocupariam espaço com traços.
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => ctx.windows[d] !== null);
  const closed = [0, 1, 2, 3, 4, 5, 6].filter((d) => ctx.windows[d] === null);
  const staffed = days.map((d) => plan.shifts.filter((row) => row[d]).length);
  let outsideCount = 0;

  return (
    <>
      <div className="table-wrap">
        <table className="data schedule">
          <thead>
            <tr>
              <th scope="col">Funcionário</th>
              {days.map((d) => {
                const win = ctx.windows[d]!;
                return (
                  <th scope="col" key={d}>
                    {DAY_SHORT[d]}
                    <span className="day-hours">
                      {hhmm(win.ws)}–{hhmm(win.we)}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {plan.workers.map((w, wi) => {
              const row = plan.shifts[wi];
              const worked = row.filter(Boolean) as Shift[];
              const total = worked.reduce((a, x) => a + x.work + x.otBefore + x.otAfter, 0);
              const hire = w.kind === 'hireFull' || w.kind === 'hirePart';
              return (
                <tr key={w.id} className={hire ? 'is-hire' : undefined}>
                  <th scope="row" className="who">
                    {w.name}
                    <small>
                      {workerTag(w)}, {worked.length} dias
                      {Math.abs(total - w.weeklyMin) >= 3 && w.kind !== 'owner' && `, ${duration(total / 60)} nesta semana`}
                    </small>
                  </th>
                  {days.map((d) => {
                    const sh = row[d];
                    const outside = !!sh && isOutside(ctx.windows[d], sh);
                    if (outside) outsideCount++;
                    return (
                      <td key={d}>
                        <button
                          type="button"
                          className={`slot-btn${sh ? '' : ' off'}${hire ? ' hire' : ''}${outside ? ' outside' : ''}`}
                          onClick={() => onEdit && setEditing({ wi, d })}
                          disabled={!onEdit}
                          aria-label={`${w.name}, ${DAY_LONG[d]}: ${sh ? shiftLabel(sh) : 'folga'}. Alterar`}
                        >
                          {sh ? <ShiftInner s={sh} win={ctx.windows[d]!} /> : <span className="t">Folga</span>}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Pessoas trabalhando</th>
              {days.map((d, k) => (
                <td key={d} className="num">
                  {staffed[k]}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {(closed.length > 0 || outsideCount > 0) && (
        <p className="small muted schedule-note">
          {closed.length > 0 && `${closed.map((d) => DAY_LONG[d].replace(/^./, (c) => c.toUpperCase())).join(', ')}: empresa fechada. `}
          {outsideCount > 0 &&
            `Em ${outsideCount === 1 ? '1 turno' : `${outsideCount} turnos`} a jornada do dia não cabe no horário de funcionamento, e parte das horas fica antes de abrir ou depois de fechar (em laranja). Clique no turno para ajustar.`}
        </p>
      )}
      {editing && onEdit && (
        <EditShift
          worker={plan.workers[editing.wi]}
          day={editing.d}
          shift={plan.shifts[editing.wi][editing.d]}
          ctx={ctx}
          onClose={() => setEditing(null)}
          onSave={(x) => {
            onEdit(editing.wi, editing.d, x);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/** Faixa do turno dentro do dia de funcionamento: trabalho, almoço e o que passa do horário. */
function ShiftBar({ win, s }: { win: Win; s: Shift }) {
  const from = Math.min(win.ws, shiftBegin(s));
  const to = Math.max(win.we, shiftEnd(s));
  const pc = (m: number) => `${((m - from) / (to - from)) * 100}%`;
  const w = (a: number, b: number) => `${((b - a) / (to - from)) * 100}%`;
  return (
    <span className="shift-bar" aria-hidden="true">
      <span className="sb-open" style={{ left: pc(win.ws), width: w(win.ws, win.we) }} />
      <span className="sb-work" style={{ left: pc(shiftBegin(s)), width: w(shiftBegin(s), shiftEnd(s)) }} />
      {s.lunch > 0 && <span className="sb-lunch" style={{ left: pc(s.lunchStart), width: w(s.lunchStart, s.lunchStart + s.lunch) }} />}
      {shiftBegin(s) < win.ws && <span className="sb-out" style={{ left: pc(shiftBegin(s)), width: w(shiftBegin(s), win.ws) }} />}
      {shiftEnd(s) > win.we && <span className="sb-out" style={{ left: pc(win.we), width: w(win.we, shiftEnd(s)) }} />}
    </span>
  );
}

function EditShift({
  worker,
  day,
  shift,
  ctx,
  onClose,
  onSave,
}: {
  worker: WorkerDef;
  day: number;
  shift: Shift | null;
  ctx: Ctx;
  onClose: () => void;
  onSave: (s: Shift | null) => void;
}) {
  const win = ctx.windows[day];
  const work = shift?.work ?? worker.dailyMin;
  const lunch = shift?.lunch ?? lunchFor(ctx, work);
  const initialStart = shift?.start ?? (win ? win.ws : 480);
  const [works, setWorks] = useState(!!shift);
  const [start, setStart] = useState(initialStart);
  const [lunchOffset, setLunchOffset] = useState(shift ? shift.lunchStart - shift.start : Math.round(work / 2 / 30) * 30);
  const [otBefore, setOtBefore] = useState(shift?.otBefore ?? 0);
  const [otAfter, setOtAfter] = useState(shift?.otAfter ?? 0);

  const maxOT = worker.canOT ? Math.min(LEGAL.maxOvertimeDay, LEGAL.maxDailyTotal - work) : 0;
  const otOptions = [0, 30, 60, 90, 120].filter((m) => m <= maxOT);
  const draft: Shift = { start, work, lunch, lunchStart: start + lunchOffset, otBefore: Math.min(otBefore, maxOT), otAfter: Math.min(otAfter, Math.max(0, maxOT - otBefore)) };
  const end = shiftEnd(draft);
  const lunchOpts: number[] = [];
  for (let off = 60; off <= work - 60; off += 30) lunchOpts.push(off);
  if (!lunchOpts.includes(lunchOffset)) lunchOpts.push(lunchOffset);
  lunchOpts.sort((a, b) => a - b);
  const invalid = shiftBegin(draft) < 0 || end > 1440;

  return (
    <Dialog
      title={`${worker.name}, ${DAY_LONG[day]}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={works && invalid} onClick={() => onSave(works ? draft : null)}>
            Salvar horário
          </button>
        </>
      }
    >
      <p className="muted small">
        Jornada de {duration(work / 60)} neste dia{lunch ? `, com ${minutesLabel(lunch)} de intervalo` : ''}. Os custos e a cobertura são recalculados na hora.
      </p>
      <div className="row">
        <div className="seg" role="group" aria-label="Trabalha neste dia?">
          <button type="button" aria-pressed={works} onClick={() => setWorks(true)}>
            Trabalha
          </button>
          <button type="button" aria-pressed={!works} onClick={() => setWorks(false)}>
            Folga
          </button>
        </div>
      </div>
      {works && (
        <>
          <div className="row">
            <Field label="Entrada">
              <TimeSelect label="Entrada" value={start} onChange={setStart} step={15} to={1440 - work} />
            </Field>
            {lunch > 0 && (
              <Field label={lunch > LEGAL.shortBreak ? 'Almoço às' : 'Pausa às'}>
                <select className="select num" aria-label="Horário do intervalo" value={lunchOffset} onChange={(e) => setLunchOffset(Number(e.target.value))}>
                  {lunchOpts.map((off) => (
                    <option key={off} value={off}>
                      {hhmm(start + off)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {otOptions.length > 1 && (
            <div className="row">
              <Field label="Hora extra antes">
                <select className="select" aria-label="Hora extra antes da entrada" value={otBefore} onChange={(e) => setOtBefore(Number(e.target.value))}>
                  {otOptions.map((m) => (
                    <option key={m} value={m}>
                      {m ? minutesLabel(m) : 'Nenhuma'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Hora extra depois">
                <select className="select" aria-label="Hora extra depois da saída" value={otAfter} onChange={(e) => setOtAfter(Number(e.target.value))}>
                  {otOptions
                    .filter((m) => m + otBefore <= maxOT)
                    .map((m) => (
                      <option key={m} value={m}>
                        {m ? minutesLabel(m) : 'Nenhuma'}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
          )}
          <p className="summary-line" style={{ marginTop: 16 }}>
            {invalid ? (
              'Esse horário passa da meia-noite. Escolha uma entrada mais cedo.'
            ) : (
              <>
                Das <strong>{hhmm(shiftBegin(draft))}</strong> às <strong>{hhmm(end)}</strong>
                {lunch > 0 && `, intervalo das ${hhmm(draft.lunchStart)} às ${hhmm(draft.lunchStart + lunch)}`}.
              </>
            )}
          </p>
        </>
      )}
    </Dialog>
  );
}
