import type { ReactNode } from 'react';
import { money } from '../../domain/format';
import { ASSUMPTIONS } from '../../domain/rules';
import type { ChargesRegime, Finance, Preferences } from '../../domain/types';
import { Check, MoneyInput, NumberInput } from '../ui';
import type { StepProps } from '../Wizard';

const PREFS: { key: keyof Preferences; label: string }[] = [
  { key: 'reorganize', label: 'Reorganizar horários de entrada e saída' },
  { key: 'changeLunch', label: 'Alterar horários de almoço' },
  { key: 'rotateDaysOff', label: 'Revezar folgas' },
  { key: 'overtime', label: 'Utilizar horas extras' },
  { key: 'hireFull', label: 'Contratar funcionários' },
  { key: 'hirePart', label: 'Contratar em jornada parcial' },
  { key: 'changeHours', label: 'Alterar horário de funcionamento' },
];

const REGIMES: { id: ChargesRegime; label: string }[] = [
  { id: 'simples', label: 'Simples Nacional' },
  { id: 'presumido', label: 'Lucro Presumido ou Real' },
  { id: 'custom', label: 'Sei o percentual' },
  { id: 'unknown', label: 'Não sei informar' },
];

export function StepPrefs({ input, update, remember, setRemember }: StepProps) {
  const f = input.finance;
  const setFin = <K extends keyof Finance>(k: K, v: Finance[K]) => update((d) => void (d.finance[k] = v));
  const openDays = input.operation.days.filter((d) => d.open).length;
  const perDay = f.monthlyRevenue != null && openDays ? f.monthlyRevenue / ASSUMPTIONS.weeksPerMonth / openDays : null;

  return (
    <>
      <div className="question">
        <h1>O que você aceita mudar?</h1>
        <p className="help">Vamos testar só o que você permitir. As outras alternativas aparecem no resultado apenas para comparação.</p>
      </div>

      <div className="block">
        <div className="pref-list">
          {PREFS.map((p) => {
            const on = input.prefs[p.key];
            return (
              <button key={p.key} type="button" role="checkbox" aria-checked={on} className="pref" onClick={() => update((d) => void (d.prefs[p.key] = !on))}>
                <span className="box" aria-hidden="true">
                  {on ? '✓' : ''}
                </span>
                <span>{p.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="block">
        <h3>Se souber, informe também</h3>
        <p className="muted">Deixe em branco o que não souber. Usamos estimativas e mostramos quais foram.</p>

        <div className="card">
          <div className="field">
            <span className="small" style={{ fontWeight: 600, color: 'var(--ink-2)' }}>
              Encargos trabalhistas (INSS, FGTS, férias, 13º)
            </span>
            <div className="pills">
              {REGIMES.map((r) => (
                <button key={r.id} type="button" className="pill" aria-pressed={f.chargesRegime === r.id} onClick={() => setFin('chargesRegime', r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            {f.chargesRegime === 'custom' && (
              <div style={{ maxWidth: 200, marginTop: 10 }}>
                <NumberInput label="Encargos em percentual" suffix="%" value={f.chargesPct} onChange={(v) => setFin('chargesPct', v)} placeholder="40" />
              </div>
            )}
            <p className="muted small">
              {f.chargesRegime === 'simples' && 'Usaremos 33% sobre o salário.'}
              {f.chargesRegime === 'presumido' && 'Usaremos 68% sobre o salário.'}
              {f.chargesRegime === 'unknown' && 'Usaremos 40% sobre o salário, um valor intermediário.'}
            </p>
            <div className="alert warn charges-note" role="note">
              <span className="alert-icon" aria-hidden="true">
                !
              </span>
              <p>
                Esses percentuais são médias. O cálculo não é exato e serve apenas como demonstração: os encargos reais dependem da atividade, do
                enquadramento e da folha de cada empresa. Para valores precisos, procure o seu contador.
              </p>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="fin-grid">
            <FinField label="Benefícios por funcionário, por mês" hint="Vale-transporte, refeição, plano de saúde." value={f.benefits} onChange={(v) => setFin('benefits', v)} money />
            <FinField label="Adicional de horas extras" hint="O mínimo legal é 50%." value={f.overtimePct} onChange={(v) => setFin('overtimePct', v)} suffix="%" />
            <FinField
              label="Faturamento médio por mês"
              hint={
                perDay != null
                  ? `Cerca de ${money(perDay)} por dia aberto. Nas contas, cada dia recebe uma parte conforme o movimento.`
                  : 'Todas as vendas do mês. O faturamento de cada dia é estimado a partir dele.'
              }
              value={f.monthlyRevenue}
              onChange={(v) => setFin('monthlyRevenue', v)}
              money
            />
            <FinField
              label="Margem de contribuição"
              hint="Quanto sobra de cada R$ 100 vendidos depois de pagar a mercadoria e os impostos."
              value={f.marginPct}
              onChange={(v) => setFin('marginPct', v)}
              suffix="%"
            />
            <FinField label="Vendas na primeira hora do dia" value={f.firstHourSales} onChange={(v) => setFin('firstHourSales', v)} money />
            <FinField label="Vendas na última hora do dia" value={f.lastHourSales} onChange={(v) => setFin('lastHourSales', v)} money />
            <FinField label="Orçamento disponível por mês" hint="Quanto a empresa pode gastar a mais com a adequação." value={f.budget} onChange={(v) => setFin('budget', v)} money />
          </div>
        </div>

        {setRemember && (
          <div style={{ marginTop: 18 }}>
            <Check checked={!!remember} onChange={setRemember}>
              Guardar minhas respostas neste navegador para continuar depois
            </Check>
          </div>
        )}
      </div>
    </>
  );
}

function FinField({
  label,
  hint,
  value,
  onChange,
  money,
  suffix,
}: {
  label: string;
  hint?: ReactNode;
  value: number | null;
  onChange: (v: number | null) => void;
  money?: boolean;
  suffix?: string;
}) {
  return (
    <div className="field fin-item">
      <span>{label}</span>
      {money ? <MoneyInput label={label} value={value} onChange={onChange} /> : <NumberInput label={label} value={value} onChange={onChange} suffix={suffix} />}
      {hint && <small className="muted">{hint}</small>}
      <Check checked={value == null} onChange={(v) => v && onChange(null)}>
        Não sei informar
      </Check>
    </div>
  );
}
