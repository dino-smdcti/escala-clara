import { presetFor, SEGMENTS } from '../../domain/presets';
import type { StepProps } from '../Wizard';
import { SegmentIcon } from '../icons';
import { countOf } from '../../domain/format';

export function StepBusiness({ input, update }: StepProps) {
  const current = SEGMENTS.find((s) => s.id === input.segment);
  return (
    <>
      <div className="question">
        <h1>Qual é o seu negócio?</h1>
        <p className="help">Com isso, já preenchemos as próximas etapas com valores típicos do seu ramo. Você ajusta o que for diferente.</p>
      </div>
      <div className="block">
        <div className="choice-grid cols-4">
          {SEGMENTS.map((s) => (
            <button
              key={s.id}
              type="button"
              className="choice choice-segment"
              aria-pressed={input.segment === s.id}
              onClick={() => {
                if (input.segment !== s.id) update((d) => Object.assign(d, presetFor(s.id)));
              }}
            >
              <span className="icon" aria-hidden="true">
                <SegmentIcon id={s.id} />
              </span>
              <span>
                <span className="title">{s.label}</span>
                <span className="desc" style={{ display: 'block' }}>
                  {s.hint}
                </span>
              </span>
            </button>
          ))}
        </div>
        {current && (
          <p className="summary-line" aria-live="polite">
            Começamos com um exemplo de <strong>{current.label.toLowerCase()}</strong>: {input.roles.map((r) => countOf(r.count, r.name)).join(', ')}.
          </p>
        )}
      </div>
    </>
  );
}
