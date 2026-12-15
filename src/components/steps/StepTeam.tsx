import { useState } from 'react';
import { DAY_SHORT, money, uid } from '../../domain/format';
import type { SimInput } from '../../domain/types';
import { Check, Field, MoneyInput, Stepper, YesNo } from '../ui';
import type { StepProps } from '../Wizard';

const HOURS = [44, 42, 40, 36, 30, 26, 20];

export function removeRole(d: SimInput, id: string) {
  d.roles = d.roles.filter((r) => r.id !== id);
  delete d.demand.base[id];
  d.demand.peaks.forEach((p) => delete p.counts[id]);
  const first = d.roles[0]?.id ?? '';
  if (d.operation.prepBefore.roleId === id) d.operation.prepBefore.roleId = first;
  if (d.operation.closeAfter.roleId === id) d.operation.closeAfter.roleId = first;
  if (d.team.owner.roleId === id) d.team.owner.roleId = first;
}

export function StepTeam({ input, update }: StepProps) {
  const [hasFixed, setHasFixed] = useState(input.roles.some((r) => r.fixedStart != null));
  const [hasReduced, setHasReduced] = useState(input.roles.some((r) => r.hours < 36));
  const people = input.roles.reduce((a, r) => a + r.count, 0);
  const payroll = input.roles.reduce((a, r) => a + r.count * (r.salary || 0), 0);
  const { owner } = input.team;

  return (
    <>
      <div className="question">
        <h1>Quantas pessoas trabalham com você?</h1>
        <p className="help">Preencha por função. Quem faz a mesma coisa e ganha o mesmo entra na mesma linha: não precisa cadastrar ninguém pelo nome.</p>
      </div>

      <div className="block">
        {input.roles.map((r, i) => (
          <div className="card" key={r.id}>
            <div className="role-card-head">
              <h4>Função {i + 1}</h4>
              {input.roles.length > 1 && (
                <button type="button" className="icon-btn" onClick={() => update((d) => removeRole(d, r.id))} aria-label={`Remover a função ${r.name}`}>
                  Remover
                </button>
              )}
            </div>
            <div className="role-card">
              <Field label="Nome da função" className="field-name">
                <input
                  className="input"
                  aria-label="Nome da função"
                  placeholder="Ex.: Atendente"
                  value={r.name}
                  onChange={(e) => update((d) => void (d.roles[i].name = e.target.value))}
                />
              </Field>
              <Field label="Quantidade">
                <Stepper label="quantidade" value={r.count} min={0} max={200} onChange={(v) => update((d) => void (d.roles[i].count = v))} />
              </Field>
              <Field label="Salário de cada um">
                <MoneyInput label="Salário de cada um" value={r.salary || null} onChange={(v) => update((d) => void (d.roles[i].salary = v ?? 0))} placeholder="2.000" />
              </Field>
              <Field label="Jornada atual">
                <select className="select" aria-label="Jornada atual" value={r.hours} onChange={(e) => update((d) => void (d.roles[i].hours = Number(e.target.value)))}>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {h}h por semana
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="role-more">
              <Check checked={r.exclusive} onChange={(v) => update((d) => void (d.roles[i].exclusive = v))}>
                Só faz esta função (não cobre nem é coberta por outras)
              </Check>
              {hasFixed && (
                <span className="row" style={{ alignItems: 'center' }}>
                  <span className="small muted">Entrada fixa</span>
                  <select
                    className="select"
                    style={{ width: 'auto' }}
                    aria-label="Entrada fixa"
                    value={r.fixedStart ?? ''}
                    onChange={(e) => update((d) => void (d.roles[i].fixedStart = e.target.value === '' ? null : Number(e.target.value)))}
                  >
                    <option value="">Sem horário fixo</option>
                    {Array.from({ length: 40 }, (_, k) => 240 + k * 30).map((m) => (
                      <option key={m} value={m}>
                        {String(Math.floor(m / 60)).padStart(2, '0')}:{String(m % 60).padStart(2, '0')}
                      </option>
                    ))}
                  </select>
                </span>
              )}
            </div>
          </div>
        ))}
        <button
          type="button"
          className="add-btn"
          onClick={() =>
            update((d) => {
              const id = uid();
              d.roles.push({ id, name: '', count: 1, salary: 2000, hours: 44, exclusive: false, fixedStart: null });
              d.demand.base[id] = 1;
            })
          }
        >
          + Adicionar outra função
        </button>
      </div>

      <p className="summary-line" aria-live="polite">
        {people} {people === 1 ? 'pessoa' : 'pessoas'} e <strong>{money(payroll)}</strong> por mês em salários.
      </p>

      <div className="block">
        <h3>Como a equipe funciona hoje</h3>
        <div className="card">
          <YesNo question="Todos trabalham no mesmo horário?" value={input.team.sameSchedule} onChange={(v) => update((d) => void (d.team.sameSchedule = v))} />
          <YesNo
            question="Alguém possui horário fixo?"
            hint="Por exemplo, quem abre a loja sempre às 7h."
            value={hasFixed}
            onChange={(v) => {
              setHasFixed(v);
              if (!v) update((d) => d.roles.forEach((r) => (r.fixedStart = null)));
            }}
          >
            <p className="muted small">Escolha a entrada fixa em cada função, logo acima.</p>
          </YesNo>
          <YesNo
            question="Os funcionários podem cobrir outras funções?"
            hint="Por exemplo, o caixa ajuda no atendimento quando não há fila."
            value={input.team.canCover}
            onChange={(v) => update((d) => void (d.team.canCover = v))}
          >
            <p className="muted small">Desmarque &quot;Só faz esta função&quot; nas funções que podem se ajudar.</p>
          </YesNo>
          <YesNo question="Existem pessoas que já trabalham em jornada reduzida?" value={hasReduced} onChange={setHasReduced}>
            <p className="muted small">
              Cadastre essas pessoas como uma função separada, com a jornada delas. Exemplo: &quot;Atendente meio período&quot;, 1 pessoa, 30h por semana.
            </p>
          </YesNo>
          <YesNo question="O proprietário também trabalha na operação?" value={owner.works} onChange={(v) => update((d) => void (d.team.owner.works = v))}>
            <div className="row">
              <Field label="Em qual função">
                <select className="select" aria-label="Função do proprietário" value={owner.roleId} onChange={(e) => update((d) => void (d.team.owner.roleId = e.target.value))}>
                  {input.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name || 'Função sem nome'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Horas por dia">
                <Stepper label="horas por dia" value={owner.hoursPerDay} min={1} max={12} onChange={(v) => update((d) => void (d.team.owner.hoursPerDay = v))} />
              </Field>
            </div>
            <div className="field" style={{ marginTop: 14 }}>
              <span className="small muted" style={{ fontWeight: 600 }}>
                Em quais dias
              </span>
              <div className="pills">
                {DAY_SHORT.map((label, k) => (
                  <button
                    key={label}
                    type="button"
                    className="pill pill-day"
                    aria-pressed={owner.days[k]}
                    onClick={() => update((d) => void (d.team.owner.days[k] = !d.team.owner.days[k]))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </YesNo>
        </div>
      </div>
    </>
  );
}

