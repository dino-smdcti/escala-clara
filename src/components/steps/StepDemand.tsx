import { useMemo } from 'react';
import { buildContext, evaluate, SLOT } from '../../domain/engine';
import { duration, uid } from '../../domain/format';
import { journeyInForce, JOURNEYS } from '../../domain/rules';
import type { PeakDays } from '../../domain/types';
import { Ribbon } from '../Ribbon';
import { Field, Stepper, TimeSelect } from '../ui';
import type { StepProps } from '../Wizard';

const DAY_OPTIONS: { id: PeakDays; label: string }[] = [
  { id: 'all', label: 'Todos os dias' },
  { id: 'weekdays', label: 'Segunda a sexta' },
  { id: 'saturday', label: 'Sábado' },
  { id: 'sunday', label: 'Domingo' },
];

export function StepDemand({ input, update }: StepProps) {
  const roles = input.roles.filter((r) => r.name.trim());
  const J = JOURNEYS.find((j) => j.hours === Math.min(42, journeyInForce().hours)) ?? JOURNEYS[1];

  const { hours, demandHours } = useMemo(() => {
    const ctx = buildContext(input, J);
    const ev = evaluate(ctx, { workers: [], shifts: [], trims: ctx.trims });
    let slots = 0;
    for (let i = 0; i < ctx.dAll.length; i++) slots += ctx.dAll[i];
    return { hours: ev.hours, demandHours: (slots * SLOT) / 60 };
  }, [input, J]);

  const ownerHours = input.team.owner.works ? input.team.owner.hoursPerDay * input.team.owner.days.filter(Boolean).length : 0;
  const teamHours = input.roles.reduce((a, r) => a + r.count * Math.min(r.hours, J.hours), 0) + ownerHours;

  return (
    <>
      <div className="question">
        <h1>Em quais horários você precisa de mais gente?</h1>
        <p className="help">
          Esta é a etapa mais importante. Comece pelo mínimo que precisa estar trabalhando o dia inteiro e depois acrescente só os horários de maior
          movimento.
        </p>
      </div>

      <div className="block">
        <h3>O dia inteiro, no mínimo</h3>
        <p className="muted">Quantas pessoas de cada função precisam estar trabalhando ao mesmo tempo, do momento em que abre até fechar?</p>
        <div className="card">
          <div className="peak-counts">
            {roles.map((r) => (
              <div className="role-count" key={r.id}>
                <span>{r.name}</span>
                <Stepper
                  label={`${r.name}, mínimo o dia todo`}
                  value={input.demand.base[r.id] ?? 0}
                  max={50}
                  onChange={(v) => update((d) => void (d.demand.base[r.id] = v))}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="block">
        <h3>Horários de mais movimento</h3>
        <p className="muted">Em cada horário, informe quantas pessoas de cada função precisam estar trabalhando juntas.</p>
        {input.demand.peaks.map((p, i) => (
          <div className="card peak-row" key={p.id}>
            <div className="peak-times">
              <Field label="Quando" className="field-days">
                <select className="select" aria-label="Dias do pico" value={p.days} onChange={(e) => update((d) => void (d.demand.peaks[i].days = e.target.value as PeakDays))}>
                  {DAY_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Das">
                <TimeSelect label="Início do pico" value={p.start} onChange={(v) => update((d) => void (d.demand.peaks[i].start = v))} />
              </Field>
              <Field label="Até">
                <TimeSelect label="Fim do pico" value={p.end} onChange={(v) => update((d) => void (d.demand.peaks[i].end = v))} />
              </Field>
              <button type="button" className="icon-btn" style={{ marginBottom: 6 }} onClick={() => update((d) => void d.demand.peaks.splice(i, 1))}>
                Remover
              </button>
            </div>
            <div className="peak-counts">
              {roles.map((r) => (
                <div className="role-count" key={r.id}>
                  <span>{r.name}</span>
                  <Stepper
                    label={`${r.name} neste horário`}
                    value={p.counts[r.id] ?? input.demand.base[r.id] ?? 0}
                    max={50}
                    onChange={(v) => update((d) => void (d.demand.peaks[i].counts[r.id] = v))}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
        <button
          type="button"
          className="add-btn"
          onClick={() =>
            update((d) => {
              const counts: Record<string, number> = {};
              d.roles.forEach((r, k) => (counts[r.id] = (d.demand.base[r.id] ?? 0) + (k === 0 ? 1 : 0)));
              d.demand.peaks.push({ id: uid(), start: 11 * 60, end: 13 * 60, days: 'all', counts });
            })
          }
        >
          + Adicionar horário de pico
        </button>
      </div>

      <div className="block">
        <h3>Como fica a sua semana</h3>
        <p className="muted">Quanto mais escuro, mais gente precisa estar trabalhando naquela hora.</p>
        <div className="card">
          <Ribbon hours={hours} mode="demand" label="Necessidade de pessoas ao longo da semana" />
        </div>
        <p className={`summary-line ${teamHours >= demandHours ? 'good' : 'warn'}`} aria-live="polite">
          Na jornada de {J.hours}h, sua equipe soma <strong>{duration(teamHours)} de trabalho por semana</strong>. A necessidade que você descreveu soma{' '}
          <strong>{duration(demandHours)}</strong>.{' '}
          {teamHours >= demandHours
            ? 'Há horas suficientes: a questão é encaixá-las nos horários certos.'
            : 'Mesmo encaixando tudo perfeitamente, faltam horas. Vamos comparar as saídas possíveis.'}
        </p>
      </div>
    </>
  );
}
