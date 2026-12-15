import { useState } from 'react';
import { DAY_LONG, duration, hhmm, minutesLabel } from '../../domain/format';
import type { DayHours } from '../../domain/types';
import { Field, Stepper, TimeSelect, YesNo } from '../ui';
import type { StepProps, Update } from '../Wizard';

const same = (a: DayHours, b: DayHours) => a.open === b.open && a.start === b.start && a.end === b.end;

export function StepHours({ input, update }: StepProps) {
  const days = input.operation.days;
  const weekdaysEqual = days.slice(1, 5).every((d) => same(d, days[0]));
  const [perDay, setPerDay] = useState(!weekdaysEqual);
  const op = input.operation;

  const weekly = days.reduce((a, d) => {
    if (!d.open || d.end <= d.start) return a;
    let m = d.end - d.start;
    if (op.midClose.enabled) m -= Math.max(0, Math.min(d.end, op.midClose.end) - Math.max(d.start, op.midClose.start));
    return a + m;
  }, 0);

  const rows: { label: string; idx: number[] }[] = perDay
    ? days.map((_, i) => ({ label: cap(DAY_LONG[i]), idx: [i] }))
    : [
        { label: 'Segunda a sexta', idx: [0, 1, 2, 3, 4] },
        { label: 'Sábado', idx: [5] },
        { label: 'Domingo', idx: [6] },
      ];

  const isRestaurant = input.segment === 'restaurante';
  const isBakery = input.segment === 'padaria';

  return (
    <>
      <div className="question">
        <h1>Quando sua empresa funciona?</h1>
        <p className="help">Informe o horário em que as portas ficam abertas para os clientes.</p>
      </div>

      <div className="block card">
        <div className="hours-table">
          <span className="head">Dia</span>
          <span className="head">Abre?</span>
          <span className="head">Abertura</span>
          <span className="head">Fechamento</span>
          {rows.map((row) => {
            const d = days[row.idx[0]];
            const set = (patch: Partial<DayHours>) => update((dr) => row.idx.forEach((i) => Object.assign(dr.operation.days[i], patch)));
            return (
              <Row key={row.label} label={row.label} d={d} set={set} overnight={op.overnight} />
            );
          })}
        </div>
        <p style={{ marginTop: 16 }}>
          <button className="link-btn" onClick={() => setPerDay(!perDay)} disabled={perDay && !weekdaysEqual}>
            {perDay ? 'Agrupar segunda a sexta' : 'Os horários mudam de um dia para outro'}
          </button>
        </p>
      </div>

      <p className="summary-line" aria-live="polite">
        Sua empresa fica aberta <strong>{duration(weekly / 60)} por semana</strong>.
      </p>

      <div className="block">
        <h3>Mais alguns detalhes</h3>
        <p className="muted">Responda só o que se aplica ao seu negócio.</p>
        <div className="card">
          <YesNo
            question={isRestaurant ? 'Funciona em dois períodos, como almoço e jantar?' : 'A empresa fecha para almoço?'}
            hint={isRestaurant ? 'Informe o intervalo em que as portas ficam fechadas.' : undefined}
            value={op.midClose.enabled}
            onChange={(v) => update((d) => void (d.operation.midClose.enabled = v))}
          >
            <div className="row">
              <Field label="Fecha às">
                <TimeSelect label="Fecha às" value={op.midClose.start} onChange={(v) => update((d) => void (d.operation.midClose.start = v))} />
              </Field>
              <Field label="Reabre às">
                <TimeSelect label="Reabre às" value={op.midClose.end} onChange={(v) => update((d) => void (d.operation.midClose.end = v))} />
              </Field>
            </div>
          </YesNo>
          <WindowQuestion
            kind="prepBefore"
            question="Alguém precisa chegar antes de abrir?"
            hint={isBakery ? 'Na padaria, a produção costuma começar antes das portas abrirem.' : 'Para preparar, abrir o caixa ou receber mercadoria.'}
            input={input}
            update={update}
          />
          <WindowQuestion kind="closeAfter" question="Alguém precisa ficar depois de fechar?" hint="Para fechar o caixa, limpar ou organizar." input={input} update={update} />
          <YesNo
            question="Funciona durante a madrugada?"
            value={op.overnight}
            onChange={(v) => update((d) => void (d.operation.overnight = v))}
          >
            <p className="muted small">
              Você pode marcar o fechamento às 24:00. O simulador considera cada dia até a meia-noite; turnos que atravessam a madrugada devem ser
              conferidos à parte.
            </p>
          </YesNo>
        </div>
      </div>
    </>
  );
}

function Row({ label, d, set, overnight }: { label: string; d: DayHours; set: (p: Partial<DayHours>) => void; overnight: boolean }) {
  return (
    <>
      <span className="day">{label}</span>
      <span className="closed-toggle">
        <span className="seg" role="group" aria-label={`${label}: abre?`}>
          <button type="button" aria-pressed={d.open} onClick={() => set({ open: true })}>
            Abre
          </button>
          <button type="button" aria-pressed={!d.open} onClick={() => set({ open: false })}>
            Fechado
          </button>
        </span>
      </span>
      {d.open ? (
        <>
          <TimeSelect label={`${label}: abertura`} value={d.start} onChange={(v) => set({ start: v })} to={overnight ? 1410 : 1380} />
          <TimeSelect label={`${label}: fechamento`} value={d.end} onChange={(v) => set({ end: v })} from={30} to={1440} />
        </>
      ) : (
        <>
          <span className="muted">—</span>
          <span className="muted">—</span>
        </>
      )}
    </>
  );
}

const PREP_OPTIONS = [15, 30, 45, 60, 90, 120];

function WindowQuestion({
  kind,
  question,
  hint,
  input,
  update,
}: {
  kind: 'prepBefore' | 'closeAfter';
  question: string;
  hint: string;
  input: StepProps['input'];
  update: Update;
}) {
  const w = input.operation[kind];
  const roleName = input.roles.find((r) => r.id === w.roleId)?.name ?? '';
  return (
    <YesNo question={question} hint={hint} value={w.enabled} onChange={(v) => update((d) => void (d.operation[kind].enabled = v))}>
      <div className="field">
        <span className="muted small" style={{ fontWeight: 600 }}>
          Quanto tempo {kind === 'prepBefore' ? 'antes' : 'depois'}?
        </span>
        <div className="pills">
          {PREP_OPTIONS.map((m) => (
            <button key={m} type="button" className="pill" aria-pressed={w.minutes === m} onClick={() => update((d) => void (d.operation[kind].minutes = m))}>
              {minutesLabel(m)}
            </button>
          ))}
        </div>
      </div>
      <div className="row" style={{ marginTop: 14 }}>
        <Field label="Quantas pessoas">
          <Stepper label="pessoas" value={w.people} min={1} max={20} onChange={(v) => update((d) => void (d.operation[kind].people = v))} />
        </Field>
        <Field label="De qual função" className="grow">
          <select className="select" aria-label="Função" value={w.roleId} onChange={(e) => update((d) => void (d.operation[kind].roleId = e.target.value))}>
            {input.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name || 'Função sem nome'}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {roleName && (
        <p className="muted small" style={{ marginTop: 10 }}>
          {w.people} {w.people === 1 ? 'pessoa' : 'pessoas'} ({roleName.toLowerCase()}) {kind === 'prepBefore' ? 'chegando' : 'saindo'} {minutesLabel(w.minutes)}{' '}
          {kind === 'prepBefore' ? 'antes da abertura' : 'depois do fechamento'}
          {input.operation.days[0].open && kind === 'prepBefore' && `, por exemplo às ${hhmm(input.operation.days[0].start - w.minutes)} na segunda`}.
        </p>
      )}
    </YesNo>
  );
}

function cap(s: string) {
  return s[0].toUpperCase() + s.slice(1);
}
