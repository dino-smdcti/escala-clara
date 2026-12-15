import { useState } from 'react';
import { hhmm, minutesLabel } from '../../domain/format';
import type { LunchMode } from '../../domain/types';
import { Field, NumberInput, TimeSelect, YesNo } from '../ui';
import type { StepProps } from '../Wizard';
import { LunchIcon } from '../icons';

const DURATIONS = [30, 60, 90, 120];

const MODES: { id: LunchMode; title: string; desc: string }[] = [
  { id: 'together', title: 'Todos juntos', desc: 'Todo mundo sai no mesmo horário.' },
  { id: 'staggered', title: 'Em horários diferentes', desc: 'Cada um sai num horário, conforme o dia.' },
  { id: 'groups', title: 'Divididos em turmas', desc: 'Metade sai primeiro, a outra metade depois.' },
  { id: 'auto', title: 'Quero que o sistema organize', desc: 'Encontramos os melhores horários para não faltar gente.' },
];

export function StepLunch({ input, update }: StepProps) {
  const l = input.lunch;
  const [other, setOther] = useState(!DURATIONS.includes(l.minutes));
  const mc = input.operation.midClose;

  return (
    <>
      <div className="question">
        <h1>Como funciona o almoço?</h1>
        <p className="help">O intervalo não conta como hora trabalhada, mas tira a pessoa do atendimento. Por isso ele pesa na escala.</p>
      </div>

      <div className="block">
        <h3>Quanto tempo dura o intervalo?</h3>
        <p className="muted">Vale para quem trabalha mais de 6 horas por dia.</p>
        <div className="pills" role="group" aria-label="Duração do intervalo">
          {DURATIONS.map((m) => (
            <button
              key={m}
              type="button"
              className="pill"
              aria-pressed={!other && l.minutes === m}
              onClick={() => {
                setOther(false);
                update((d) => void (d.lunch.minutes = m));
              }}
            >
              {m === 60 ? '1 hora' : m === 120 ? '2 horas' : minutesLabel(m)}
            </button>
          ))}
          <button type="button" className="pill" aria-pressed={other} onClick={() => setOther(true)}>
            Outro
          </button>
        </div>
        {other && (
          <div className="row" style={{ marginTop: 14 }}>
            <Field label="Duração em minutos">
              <NumberInput label="Duração em minutos" suffix="min" value={l.minutes} onChange={(v) => update((d) => void (d.lunch.minutes = Math.round(v ?? 0)))} />
            </Field>
          </div>
        )}
        {l.minutes < 60 && (
          <p className="summary-line warn">Intervalo menor que 1 hora só vale com convenção ou acordo coletivo, e nunca abaixo de 30 minutos.</p>
        )}
        {l.minutes > 120 && <p className="summary-line warn">Intervalo maior que 2 horas precisa de acordo escrito ou convenção coletiva.</p>}
      </div>

      <div className="block">
        <h3>Como os funcionários almoçam?</h3>
        <div className="choice-grid" style={{ marginTop: 12 }}>
          {MODES.map((m) => (
            <button key={m.id} type="button" className="choice choice-lunch" aria-pressed={l.mode === m.id} onClick={() => update((d) => void (d.lunch.mode = m.id))}>
              <LunchIcon mode={m.id} />
              <span>
                <span className="title">{m.title}</span>
                <span className="desc" style={{ display: 'block' }}>
                  {m.desc}
                </span>
              </span>
            </button>
          ))}
        </div>
        {(l.mode === 'together' || l.mode === 'groups') && (
          <div className="row" style={{ marginTop: 16 }}>
            <Field label={l.mode === 'together' ? 'Horário do almoço' : 'Horário da primeira turma'}>
              <TimeSelect label="Horário do almoço" value={l.start} from={600} to={900} onChange={(v) => update((d) => void (d.lunch.start = v))} />
            </Field>
            {l.mode === 'groups' && (
              <p className="muted small" style={{ paddingBottom: 12 }}>
                Segunda turma às {hhmm(l.start + l.minutes)}.
              </p>
            )}
          </div>
        )}
        {l.mode === 'auto' && <p className="summary-line good">Vamos escolher o almoço de cada pessoa para que ninguém fique sozinho no horário de movimento.</p>}
      </div>

      {mc.enabled && (
        <div className="block card">
          <YesNo
            question={`Usar o fechamento das ${hhmm(mc.start)} às ${hhmm(mc.end)} como intervalo?`}
            hint="É o turno dividido: a pessoa trabalha um período, descansa enquanto a empresa está fechada e volta para o outro."
            value={l.splitAtClose}
            onChange={(v) => update((d) => void (d.lunch.splitAtClose = v))}
          >
            {mc.end - mc.start > 120 && (
              <p className="muted small">Como esse intervalo passa de 2 horas, ele precisa de acordo escrito ou convenção coletiva (art. 71 da CLT).</p>
            )}
          </YesNo>
        </div>
      )}
    </>
  );
}
