import type { ReactNode } from 'react';
import { adequacyPlan, assess, blockLabel, recOf, recommendation, STRATEGIES, type Alert, type Block, type CrossTip, type HourProfit } from '../../domain/diagnosis';
import { resolveFinance, shiftBegin, shiftEnd, STRATEGY_ORDER, type Ctx, type Evaluation } from '../../domain/engine';
import { DAY_LONG, DAY_SHORT, duration, hhmm, money, moneyCents, pct } from '../../domain/format';
import { SEGMENTS } from '../../domain/presets';
import { ACTION_LABEL, COMP_RULE_HINT, COMP_RULE_LABEL, dayIndexOf, shortDate, type CompRule } from '../../domain/calendar';
import type { HolidayPay, MonthlyResult, MonthSchedule } from '../../domain/monthly';
import { journeyByHours, LEGAL } from '../../domain/rules';
import type { SimInput, SimulationResult, StrategyResult } from '../../domain/types';
import { shiftLabel, workerTag } from './ScheduleSection';
import { describe } from './Results';
import { CREDIT } from '../../domain/credit';

const DOW_LETTER = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];

function people(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${String(r).replace('.', ',')} ${r < 2 ? 'pessoa' : 'pessoas'}`;
}

/** Versão do resultado para impressão / "Salvar como PDF". Fica escondida na tela. */
export function PrintReport({
  input,
  result,
  hours,
  current,
  ctx,
  profits,
  alerts,
  shortBefore,
  surplus,
  gapNotes,
  crossTip,
  monthly,
}: {
  input: SimInput;
  result: SimulationResult;
  hours: number;
  current: StrategyResult;
  ev: Evaluation;
  ctx: Ctx;
  profits: HourProfit[];
  alerts: Alert[];
  shortBefore: Block[];
  surplus: Block[];
  gapNotes: string[];
  crossTip: CrossTip | null;
  monthly: MonthlyResult | null;
}) {
  const j = result.journeys.find((x) => x.hours === hours)!;
  const J = journeyByHours(hours);
  const v = recommendation(input, j);
  const rec = recOf(j);
  const fin = resolveFinance(input.finance);
  const seg = SEGMENTS.find((s) => s.id === input.segment);
  const plan = adequacyPlan(input, result.journeys);
  const staff = input.roles.reduce((a, r) => a + r.count, 0);
  const created = new Date(result.createdAt).toLocaleDateString('pt-BR');
  let n = 0;
  const num = () => ++n;

  return (
    <div className="print-only report">
      <header className="rp-cover">
        <div className="rp-brand">
          <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#0F6E6E" />
            <rect x="6" y="9" width="12" height="4" rx="2" fill="#fff" />
            <rect x="10" y="15" width="16" height="4" rx="2" fill="#9FE0D6" />
            <rect x="6" y="21" width="9" height="4" rx="2" fill="#fff" />
          </svg>
          Escala Clara
        </div>
        <h1>Diagnóstico da jornada de trabalho</h1>
        <dl className="rp-meta">
          <div>
            <dt>Segmento</dt>
            <dd>{seg?.label ?? 'Outro'}</dd>
          </div>
          <div>
            <dt>Funcionários</dt>
            <dd>{staff}</dd>
          </div>
          <div>
            <dt>Jornada analisada</dt>
            <dd>
              {hours}h, {J.period.toLowerCase()}
            </dd>
          </div>
          <div>
            <dt>Gerado em</dt>
            <dd>{created}</dd>
          </div>
        </dl>
      </header>

      <section className="rp-verdict rp-avoid">
        <p className="rp-kicker">Recomendação para a jornada de {hours}h</p>
        <h2>{v.title}</h2>
        <ul>
          {v.actions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
        {v.closing && <p className="rp-closing">{v.closing}</p>}
        {crossTip && (
          <p className="rp-tip">
            <strong>{crossTip.title}</strong> {crossTip.text}
          </p>
        )}
      </section>

      <dl className="rp-kpis">
        <Kpi label="Funcionários atuais" value={String(staff)} />
        <Kpi label="Novas contratações" value={String(rec.metrics.hiresFull + rec.metrics.hiresPart)} />
        <Kpi label="Horas extras por semana" value={duration(rec.metrics.overtimeHoursWeek)} />
        <Kpi label="Cobertura do atendimento" value={pct(rec.metrics.coverage, 1)} />
        <Kpi label="Aumento mensal" value={rec.impact == null ? 'Depende das vendas' : money(rec.impact)} strong />
        <Kpi label="Aumento em 12 meses" value={rec.impact == null ? 'Depende das vendas' : money(rec.impact * 12)} />
      </dl>

      <Section n={num()} title={`Comparação das alternativas na jornada de ${hours}h`}>
        <table className="rp-table">
          <thead>
            <tr>
              <th>Alternativa</th>
              <th>O que muda</th>
              <th className="r">Impacto mensal</th>
              <th className="r">Cobertura</th>
              <th>Avaliação</th>
            </tr>
          </thead>
          <tbody>
            {STRATEGY_ORDER.map((id) => {
              const r = j.strategies.find((s) => s.strategy === id)!;
              return (
                <tr key={id} className={id === j.recommended ? 'rp-rec' : undefined}>
                  <td className="b">{STRATEGIES[id].name}</td>
                  <td>{describe(r)}</td>
                  <td className="r num">{r.impact == null ? 'Depende das vendas' : money(r.impact)}</td>
                  <td className="r num">{pct(r.metrics.coverage, 1)}</td>
                  <td>{assess(r, j, fin.budget).label}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="rp-note">Linha destacada: a alternativa recomendada. O impacto mensal compara com a folha de pagamento atual.</p>
      </Section>

      <Section n={num()} title="Da jornada de 44h para a de 40h">
        <table className="rp-table">
          <thead>
            <tr>
              <th>Jornada</th>
              <th>Período</th>
              <th>Melhor alternativa</th>
              <th className="r">Horas extras/sem.</th>
              <th className="r">Contratações</th>
              <th className="r">Impacto mensal</th>
            </tr>
          </thead>
          <tbody>
            {result.journeys.map((jj) => {
              const r = recOf(jj);
              return (
                <tr key={jj.hours} className={jj.hours === hours ? 'rp-rec' : undefined}>
                  <td className="b">{jj.hours}h</td>
                  <td>{journeyByHours(jj.hours).period}</td>
                  <td>{STRATEGIES[r.strategy].name}</td>
                  <td className="r num">{duration(r.metrics.overtimeHoursWeek)}</td>
                  <td className="r num">{r.metrics.hiresFull + r.metrics.hiresPart}</td>
                  <td className="r num">{r.impact == null ? 'Depende das vendas' : money(r.impact)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      <Section n={num()} title="Horários críticos" avoid>
        <div className="rp-two">
          <div>
            <h3>Onde falta gente</h3>
            <p className="rp-note">Só reorganizando a equipe atual, sem extras nem contratações.</p>
            <BlockRows blocks={shortBefore} verb="faltam" empty="Nenhum horário descoberto: a equipe atual dá conta." />
          </div>
          <div>
            <h3>Onde sobra gente</h3>
            <p className="rp-note">Na alternativa escolhida, com pelo menos uma pessoa além do necessário.</p>
            <BlockRows blocks={surplus} verb="sobram" empty="Nenhum excesso relevante." />
          </div>
        </div>
        {gapNotes.map((t) => (
          <p key={t} className="rp-callout">
            {t}
          </p>
        ))}
      </Section>

      {profits.length > 0 && (
        <Section n={num()} title="Vale a pena abrir nesse horário?" avoid>
          <table className="rp-table">
            <thead>
              <tr>
                <th>Horário</th>
                <th className="r">Vendas médias</th>
                <th className="r">Contribuição</th>
                <th className="r">Custo da equipe</th>
                <th className="r">Resultado por dia</th>
                <th className="r">Vendas mínimas</th>
              </tr>
            </thead>
            <tbody>
              {profits.map((p) => (
                <tr key={p.kind}>
                  <td className="b">
                    {p.kind === 'last' ? 'Última' : 'Primeira'} hora, {hhmm(p.from)}–{hhmm(p.to)}
                  </td>
                  <td className="r num">{p.sales == null ? '—' : moneyCents(p.sales)}</td>
                  <td className="r num">{p.contribution == null ? '—' : moneyCents(p.contribution)}</td>
                  <td className="r num">{moneyCents(p.laborCost)}</td>
                  <td className="r num b">{p.result == null ? '—' : moneyCents(p.result)}</td>
                  <td className="r num">{p.breakEvenSales == null ? '—' : moneyCents(p.breakEvenSales)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="rp-note">Vendas mínimas: abaixo desse valor por dia, a hora custa mais em equipe do que traz de margem.</p>
        </Section>
      )}

      <Section n={num()} title={`Escala da semana: ${STRATEGIES[current.strategy].name}, jornada de ${hours}h`} breakBefore>
        <WeekTable plan={current.plan} ctx={ctx} />
      </Section>

      <Section n={num()} title="Condições legais desta escala" avoid>
        <ul className="rp-alerts">
          {alerts.map((a) => (
            <li key={a.text} className={`rp-alert-${a.level}`}>
              {a.text}
            </li>
          ))}
          <li className="rp-alert-info">Feriados, férias e afastamentos não entram no cálculo da semana. Confira a convenção coletiva da sua categoria.</li>
        </ul>
      </Section>

      <Section n={num()} title="Plano de adequação">
        <ol className="rp-plan">
          {plan.map((p) => (
            <li key={p.journey} className="rp-avoid">
              <div className="rp-plan-when">
                <strong>{p.period}</strong>
                <span>Jornada de {p.journey}h</span>
                <span className="num">{p.impact == null ? 'Depende das vendas' : `${money(p.impact)} por mês`}</span>
              </div>
              <div>
                <strong>{p.title}</strong>
                <ul>
                  {p.actions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section n={num()} title="Premissas e dados informados" avoid>
        <div className="rp-two">
          <table className="rp-table rp-kv">
            <tbody>
              <tr>
                <th>Encargos sobre o salário</th>
                <td className="r num">
                  {pct(fin.charges)}
                  {fin.chargesAssumed ? ' (estimado)' : ''}
                </td>
              </tr>
              <tr>
                <th>Benefícios por nova contratação</th>
                <td className="r num">{money(fin.benefits)}</td>
              </tr>
              <tr>
                <th>Adicional de horas extras</th>
                <td className="r num">{pct(fin.otPct)}, 100% aos domingos</td>
              </tr>
              <tr>
                <th>Reflexo das extras no DSR</th>
                <td className="r num">1/6</td>
              </tr>
              <tr>
                <th>Margem de contribuição</th>
                <td className="r num">{fin.margin == null ? 'Não informada' : pct(fin.margin)}</td>
              </tr>
              <tr>
                <th>Faturamento médio por mês</th>
                <td className="r num">{fin.monthlyRevenue == null ? 'Não informado' : money(fin.monthlyRevenue)}</td>
              </tr>
              <tr>
                <th>Orçamento mensal disponível</th>
                <td className="r num">{fin.budget == null ? 'Não informado' : money(fin.budget)}</td>
              </tr>
              {monthly && (
                <tr>
                  <th>Folga de quem trabalha no feriado</th>
                  <td className="r">{COMP_RULE_LABEL[monthly.compRule]}</td>
                </tr>
              )}
            </tbody>
          </table>
          <table className="rp-table">
            <thead>
              <tr>
                <th>Função</th>
                <th className="r">Pessoas</th>
                <th className="r">Salário</th>
                <th className="r">Jornada</th>
              </tr>
            </thead>
            <tbody>
              {input.roles.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td className="r num">{r.count}</td>
                  <td className="r num">{money(r.salary)}</td>
                  <td className="r num">{r.hours}h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="rp-note">
          Salários mantidos na redução da jornada; valor da hora pelo divisor 220, 210 ou 200; mês de 4,33 semanas. Os encargos são uma média: o cálculo não é exato e
          serve apenas como demonstração. Confirme os valores com o seu contador e com a convenção coletiva antes de aplicar.
        </p>
      </Section>

      <footer className="rp-foot">
        Os cálculos foram feitos no navegador de quem gerou este relatório, sem guardar salários ou dados da empresa em servidores. Considera a Emenda Constitucional
        141/2026 e o Decreto 13.173/2026. Resultados estimados para apoiar a decisão.
        <strong className="rp-credit">Desenvolvido pela {CREDIT}</strong>
      </footer>

      {monthly?.months.map((m, k) => (
        <MonthPage key={m.label} m={m} rows={monthly.rows} compRule={monthly.compRule} alerts={k === monthly.months.length - 1 ? monthly.alerts : []} />
      ))}
    </div>
  );
}

function Section({ n, title, children, avoid, breakBefore }: { n: number; title: string; children: ReactNode; avoid?: boolean; breakBefore?: boolean }) {
  return (
    <section className={`rp-section${avoid ? ' rp-avoid' : ''}${breakBefore ? ' rp-break' : ''}`}>
      <h2>
        <span className="rp-n">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Kpi({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'rp-kpi-strong' : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function BlockRows({ blocks, verb, empty }: { blocks: Block[]; verb: string; empty: string }) {
  if (!blocks.length) return <p className="rp-empty">{empty}</p>;
  return (
    <table className="rp-table rp-compact">
      <tbody>
        {blocks.map((b) => (
          <tr key={`${b.day}-${b.from}`}>
            <td>{blockLabel(b)}</td>
            <td className="r num b">
              {verb} até {people(b.amount)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WeekTable({ plan, ctx }: { plan: StrategyResult['plan']; ctx: Ctx }) {
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => ctx.windows[d] !== null);
  const closed = [0, 1, 2, 3, 4, 5, 6].filter((d) => ctx.windows[d] === null);
  return (
    <>
      <table className="rp-table rp-week">
        <thead>
          <tr>
            <th>Funcionário</th>
            {days.map((d) => (
              <th key={d} className="c">
                {DAY_SHORT[d]}
                <small>
                  {hhmm(ctx.windows[d]!.ws)}–{hhmm(ctx.windows[d]!.we)}
                </small>
              </th>
            ))}
            <th className="r">Semana</th>
          </tr>
        </thead>
        <tbody>
          {plan.workers.map((w, wi) => {
            const row = plan.shifts[wi];
            const total = row.reduce((a, s) => a + (s ? s.work + s.otBefore + s.otAfter : 0), 0);
            const hire = w.kind === 'hireFull' || w.kind === 'hirePart';
            return (
              <tr key={w.id} className={hire ? 'rp-hire' : undefined}>
                <td className="b">
                  {w.name}
                  <small>{workerTag(w)}</small>
                </td>
                {days.map((d) => {
                  const s = row[d];
                  return (
                    <td key={d} className={`c${s ? '' : ' rp-off'}`}>
                      {s ? (
                        <>
                          <span className="b num">{shiftLabel(s)}</span>
                          {s.lunch > 0 && (
                            <small>
                              {s.lunch > LEGAL.shortBreak ? 'almoço' : 'pausa'} {hhmm(s.lunchStart)}
                            </small>
                          )}
                          {s.otBefore + s.otAfter > 0 && <small className="rp-ot">+{duration((s.otBefore + s.otAfter) / 60)} extra</small>}
                        </>
                      ) : (
                        'Folga'
                      )}
                    </td>
                  );
                })}
                <td className="r num b">{duration(total / 60)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td>Pessoas trabalhando</td>
            {days.map((d) => (
              <td key={d} className="c num">
                {plan.shifts.filter((row) => row[d]).length}
              </td>
            ))}
            <td />
          </tr>
        </tfoot>
      </table>
      {closed.length > 0 && <p className="rp-note">{closed.map((d) => DAY_LONG[d].replace(/^./, (c) => c.toUpperCase())).join(', ')}: empresa fechada.</p>}
    </>
  );
}

function MonthPage({ m, rows, alerts, compRule }: { m: MonthSchedule; rows: MonthlyResult['rows']; alerts: string[]; compRule: CompRule }) {
  const holidays = m.days.filter((d) => d.holiday);
  return (
    <section className="report-month">
      <div className="rp-month-head">
        <h2>
          Escala de {m.label.toLowerCase()}
          {m.partialFrom && <span className="rp-from">, a partir de {shortDate(m.partialFrom)}</span>}
        </h2>
        <dl className="rp-month-kpis">
          <div>
            <dt>Cobertura</dt>
            <dd>{pct(m.coverage, 1)}</dd>
          </div>
          <div>
            <dt>Horas extras</dt>
            <dd>{money(m.otCost)}</dd>
          </div>
          <div>
            <dt>Feriados em dobro</dt>
            <dd>{money(m.holidayCost)}</dd>
          </div>
          <div>
            <dt>Contratações</dt>
            <dd>{money(m.hireCost)}</dd>
          </div>
        </dl>
      </div>
      {holidays.some((d) => d.holiday!.action === 'openFolga') && (
        <p className="rp-rule">
          <strong>Folga de quem trabalha no feriado: {COMP_RULE_LABEL[compRule].toLowerCase()}.</strong> {COMP_RULE_HINT[compRule]}
        </p>
      )}
      <table className="print-month">
        <thead>
          <tr>
            <th>Funcionário</th>
            {m.days.map((d) => (
              <th key={d.date} className={`${d.holiday ? 'ph' : d.dow === 6 ? 'ps' : ''}${d.dow === 0 ? ' pw' : ''}`}>
                {Number(d.date.slice(8))}
                <small>{DOW_LETTER[d.dow]}</small>
              </th>
            ))}
            <th>Horas</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) =>
            m.cells[ri].every((c) => c.st === 'absent') ? null : (
              <tr key={r.id}>
                <td>{r.name}</td>
                {m.cells[ri].map((c, k) => {
                  const d = m.days[k];
                  const cls = [d.holiday ? 'ph' : d.dow === 6 ? 'ps' : '', d.dow === 0 ? 'pw' : '', c.st !== 'work' ? 'pm' : '', c.hw ? 'phw' : '', c.comp ? 'pff' : ''].filter(Boolean).join(' ');
                  return (
                    <td key={k} className={cls}>
                      {c.st === 'work' && c.s ? (
                        <>
                          {hhmm(shiftBegin(c.s))}
                          <br />
                          {hhmm(shiftEnd(c.s))}
                        </>
                      ) : c.st === 'off' ? (
                        c.comp ? 'FF' : 'F'
                      ) : c.st === 'holiday' ? (
                        'Fer'
                      ) : c.st === 'closed' ? (
                        '·'
                      ) : (
                        ''
                      )}
                    </td>
                  );
                })}
                <td className="b">{duration(m.totals[ri].workMin / 60)}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      <p className="rp-note">
        F: folga. Fer: feriado, descanso remunerado. ·: empresa fechada. Em negrito: trabalha no feriado.
        {m.cells.some((r) => r.some((c) => c.comp)) && ` FF: folga do feriado, que compensa o feriado trabalhado (regra: ${COMP_RULE_LABEL[compRule].toLowerCase()}).`}
        {holidays.length > 0 && ` Feriados: ${holidays.map((d) => `${shortDate(d.date)} ${d.holiday!.name} (${ACTION_LABEL[d.holiday!.action].toLowerCase()})`).join('; ')}.`}
      </p>
      {m.holidayPay.map((h) => (
        <HolidayPayTable key={h.date} h={h} />
      ))}
      {alerts.length > 0 && (
        <ul className="rp-alerts">
          {alerts.map((a) => (
            <li key={a} className="rp-alert-info">
              {a}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Detalhe do feriado pago em dobro: quem trabalha, quantas horas e quanto cada um custa a mais. */
function HolidayPayTable({ h }: { h: HolidayPay }) {
  const minutes = h.people.reduce((a, p) => a + p.minutes, 0);
  const d = DAY_SHORT[dayIndexOf(h.date)];
  return (
    <div className="rp-hpay rp-avoid">
      <h3>
        {h.noComp ? 'Feriado sem folga no prazo, pago em dobro' : 'Feriado pago em dobro'}: {d} {shortDate(h.date)}, {h.name}
        <span>{money(h.total)} a mais</span>
      </h3>
      {h.people.length > 0 ? (
        <table className="rp-table rp-compact">
          <thead>
            <tr>
              <th>Pessoa</th>
              <th>Turno</th>
              <th className="r">Horas</th>
              <th className="r">Hora com encargos</th>
              <th className="r">Pago a mais</th>
            </tr>
          </thead>
          <tbody>
            {h.people.map((p, i) => (
              <tr key={i}>
                <td>{p.name}</td>
                <td className="num">
                  {hhmm(p.begin)}–{hhmm(p.end)}
                </td>
                <td className="r num">{duration(p.minutes / 60)}</td>
                <td className="r num">{moneyCents(p.hourCost)}</td>
                <td className="r num">{money(p.cost)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total, {h.people.length} {h.people.length === 1 ? 'pessoa' : 'pessoas'}</td>
              <td className="r num">{duration(minutes / 60)}</td>
              <td />
              <td className="r num">{money(h.total)}</td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <p className="rp-note">Ninguém da equipe contratada trabalha nesse feriado, então não há valor em dobro.</p>
      )}
      <p className="rp-note">
        Sem folga compensatória dentro do prazo, o dia trabalhado no feriado é pago em dobro (Lei 605/1949, art. 9º): o salário do mês já cobre a primeira vez, e o valor acima
        é a segunda, com {pct(h.charges)} de encargos. Horas extras feitas nesse dia entram em Horas extras, com adicional de 100%.
      </p>
    </div>
  );
}
