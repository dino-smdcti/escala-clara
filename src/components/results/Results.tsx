import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  assess,
  blockLabel,
  criticalBlocks,
  crossTrainAdvice,
  crossTrainInput,
  gapSentence,
  evaluateResult,
  hourProfit,
  isFull,
  legalAlerts,
  recOf,
  recommendation,
  roleGaps,
  STRATEGIES,
  type HourProfit,
} from '../../domain/diagnosis';
import { resolveFinance, scorePlan, STRATEGY_ORDER } from '../../domain/engine';
import { DAY_SHORT, duration, hhmm, money, moneyCents, pct, plural } from '../../domain/format';
import { ASSUMPTIONS, journeyByHours, journeyInForce, JOURNEYS } from '../../domain/rules';
import type { CalendarSettings } from '../../domain/calendar';
import type { MonthlyRequest, MonthlyResult } from '../../domain/monthly';
import type { Plan, Shift, SimInput, SimulationResult, StrategyId } from '../../domain/types';
import { saveSimulationFile } from '../../export/file';
import { runSimulation } from '../../runSimulation';
import { Ribbon } from '../Ribbon';
import { Dot, DownloadIcon, type DownloadIconName } from '../ui';
import { PrintReport } from './PrintReport';
import { MonthlySection } from './MonthlySection';
import { AdequacyPlan } from './AdequacyPlan';
import { ScheduleTable } from './ScheduleSection';
import { WhatIfSection } from './WhatIfSection';

export function defaultJourneyHours(): number {
  return journeyInForce(new Date(Date.now() + 30 * 86400000)).hours;
}

export function Results({
  input,
  result,
  onEdit,
  calendar,
  onCalendarChange,
}: {
  input: SimInput;
  result: SimulationResult;
  onEdit: () => void;
  calendar: CalendarSettings;
  onCalendarChange: (c: CalendarSettings) => void;
}) {
  const [hours, setHours] = useState(defaultJourneyHours);
  const j = result.journeys.find((x) => x.hours === hours)!;
  const J = journeyByHours(hours);
  const [picked, setPicked] = useState<Record<number, StrategyId>>({});
  const strategy = picked[hours] ?? j.recommended;
  const [edits, setEdits] = useState<Record<string, Plan>>({});
  const editKey = `${hours}-${strategy}`;
  const [busy, setBusy] = useState<string | null>(null);

  const base = j.strategies.find((s) => s.strategy === strategy)!;
  const current = useMemo(
    () => (edits[editKey] ? scorePlan(input, J, strategy, base.allowed, edits[editKey]) : base),
    [edits, editKey, input, J, strategy, base],
  );
  const { ctx, ev } = useMemo(() => evaluateResult(input, current), [input, current]);
  const reorg = j.strategies.find((s) => s.strategy === 'reorg')!;
  const reorgEval = useMemo(() => evaluateResult(input, reorg), [input, reorg]);

  const rec = recOf(j);
  const verdict = useMemo(() => recommendation(input, j), [input, j]);
  const fin = resolveFinance(input.finance);
  const alerts = useMemo(() => legalAlerts(input, J, current, ev), [input, J, current, ev]);
  const profits = useMemo(() => hourProfit(input, evaluateResult(input, rec).ctx), [input, rec]);
  const shortBefore = useMemo(() => criticalBlocks(reorgEval.ev, 'short').slice(0, 6), [reorgEval]);
  const shortNow = useMemo(() => criticalBlocks(ev, 'short').slice(0, 6), [ev]);
  const surplus = useMemo(() => criticalBlocks(ev, 'surplus').slice(0, 6), [ev]);

  const existingCount = input.roles.reduce((a, r) => a + r.count, 0);
  const now = journeyInForce();

  const onEditShift = (wi: number, d: number, s: Shift | null) => {
    const p: Plan = structuredClone(current.plan);
    p.shifts[wi][d] = s;
    setEdits({ ...edits, [editKey]: p });
  };

  // Escala-modelo de cada jornada para o mês a mês: a escolhida (e editada) na tela, ou a recomendada.
  const monthlyPlans = useMemo<MonthlyRequest['plans']>(
    () =>
      Object.fromEntries(
        result.journeys.map((jj) => {
          const st = picked[jj.hours] ?? jj.recommended;
          const plan = edits[`${jj.hours}-${st}`] ?? jj.strategies.find((s) => s.strategy === st)!.plan;
          return [jj.hours, { plan, strategy: st }];
        }),
      ),
    [result, picked, edits],
  );
  const [monthly, setMonthly] = useState<MonthlyResult | null>(null);

  const exportExcel = async (only: 'all' | 'schedule' | 'monthly') => {
    setBusy(only);
    try {
      const { exportWorkbook, exportMonthlyWorkbook } = await import('../../export/excel');
      if (only === 'monthly') {
        if (monthly) await exportMonthlyWorkbook(input, monthly);
      } else await exportWorkbook(input, result, { hours, strategy: current, only });
    } finally {
      setBusy(null);
    }
  };

  const m = rec.metrics;
  const paidVsDemand = reorgEval.ev.metrics;

  // Funções que só a própria equipe cobre e ficam descobertas mesmo reorganizando.
  const gaps = useMemo(() => roleGaps(reorgEval.ctx, reorg.plan), [reorgEval, reorg]);
  const trainable = gaps.filter((g) => g.coverableHours >= 0.5);
  const trainKey = trainable.map((g) => g.roleId).join(',');
  const [cross, setCross] = useState<{ input: SimInput; key: string; res: SimulationResult } | null>(null);
  useEffect(() => {
    if (!trainKey) return;
    if (cross && cross.input === input && cross.key === trainKey) return;
    let alive = true;
    runSimulation(crossTrainInput(input, trainable))
      .then((res) => alive && setCross({ input, key: trainKey, res }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, trainKey]);
  const crossTip = useMemo(() => {
    if (!cross || cross.input !== input || cross.key !== trainKey) return null;
    const cj = cross.res.journeys.find((x) => x.hours === hours);
    return cj ? crossTrainAdvice(trainable, hours, rec, recOf(cj)) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cross, input, trainKey, hours, rec]);

  return (
    <>
      <main className="page screen-only">
        <div className="results-head">
          <div>
            <p className="muted">Diagnóstico da sua empresa</p>
            <h1>Nossa recomendação</h1>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={onEdit}>
            Editar respostas
          </button>
        </div>

        <div className="journey-tabs" role="tablist" aria-label="Jornada simulada">
          {JOURNEYS.map((jj) => {
            const r = recOf(result.journeys.find((x) => x.hours === jj.hours)!);
            return (
              <button key={jj.hours} role="tab" aria-selected={hours === jj.hours} className="journey-tab" onClick={() => setHours(jj.hours)}>
                <span className="big">{jj.hours} horas</span>
                <span className="muted small">{jj.period}</span>
                <span className="tag">{jj.hours === now.hours ? 'Em vigor hoje' : r.impact != null ? `${money(r.impact)}/mês` : 'Depende das vendas'}</span>
              </button>
            );
          })}
        </div>

        <section className={`verdict ${verdict.tone === 'good' ? '' : verdict.tone}`} aria-labelledby="verdict-title">
          <div className="kicker">
            <Dot tone={verdict.tone} />
            Jornada de {hours} horas, {J.period.toLowerCase()}
          </div>
          <h2 id="verdict-title">{verdict.title}</h2>
          <ul>
            {verdict.actions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          {verdict.closing && <p className="closing">{verdict.closing}</p>}
          {crossTip && (
            <div className="verdict-tip" aria-live="polite">
              <strong>{crossTip.title}</strong>
              <p>{crossTip.text}</p>
            </div>
          )}
        </section>

        <dl className="kpis">
          <Kpi label="Funcionários atuais" value={String(existingCount)} />
          <Kpi label="Novas contratações" value={String(m.hiresFull + m.hiresPart)} />
          <Kpi label="Horas extras semanais" value={duration(m.overtimeHoursWeek)} />
          <Kpi label="Cobertura do atendimento" value={pct(m.coverage)} />
          <Kpi label="Aumento mensal estimado" value={rec.impact == null ? 'Depende' : money(rec.impact)} />
          <Kpi label="Aumento anualizado" value={rec.impact == null ? 'Depende' : money(rec.impact * 12)} />
        </dl>

        <section className="section" aria-labelledby="compare">
          <div className="section-head">
            <div>
              <h2 id="compare">Comparação financeira</h2>
              <p>As seis estratégias testadas na jornada de {hours}h. Toque numa linha para ver a escala e a cobertura dela.</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Alternativa</th>
                  <th scope="col" className="right">
                    Impacto mensal
                  </th>
                  <th scope="col" className="right">
                    Cobertura
                  </th>
                  <th scope="col">Avaliação</th>
                </tr>
              </thead>
              <tbody>
                {STRATEGY_ORDER.map((id) => {
                  const r = j.strategies.find((s) => s.strategy === id)!;
                  const a = assess(r, j, fin.budget);
                  return (
                    <tr
                      key={id}
                      className={`clickable ${strategy === id ? 'is-selected' : ''}`}
                      onClick={() => setPicked({ ...picked, [hours]: id })}
                      aria-selected={strategy === id}
                    >
                      <th scope="row">
                        <button type="button" className="link-btn strategy-name" style={{ textDecoration: 'none', color: 'inherit' }} onClick={() => setPicked({ ...picked, [hours]: id })}>
                          {STRATEGIES[id].name}
                        </button>
                        <div className="muted small">{describe(r)}</div>
                      </th>
                      <td className="right">{r.impact == null ? '—' : money(r.impact)}</td>
                      <td className="right">{pct(r.metrics.coverage, r.metrics.coverage < 0.995 ? 1 : 0)}</td>
                      <td>
                        <span className="status">
                          <Dot tone={a.tone} />
                          {a.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ marginTop: 10 }}>
            Valores estimados, condicionados às premissas financeiras abaixo e à possibilidade legal de cada alternativa na sua convenção coletiva.
          </p>
        </section>

        <section className="section" aria-labelledby="journeys">
          <div className="section-head">
            <div>
              <h2 id="journeys">Da jornada de 44h para a de 40h</h2>
              <p>A melhor alternativa em cada etapa da transição.</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Jornada</th>
                  <th scope="col">Período</th>
                  <th scope="col">Melhor alternativa</th>
                  <th scope="col" className="right">
                    Horas extras/sem.
                  </th>
                  <th scope="col" className="right">
                    Contratações
                  </th>
                  <th scope="col" className="right">
                    Impacto mensal
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.journeys.map((jj) => {
                  const r = recOf(jj);
                  return (
                    <tr key={jj.hours} className={jj.hours === hours ? 'is-selected' : ''}>
                      <th scope="row">{jj.hours}h</th>
                      <td>{journeyByHours(jj.hours).period}</td>
                      <td>
                        {STRATEGIES[r.strategy].name}
                        {!isFull(r) && <span className="muted small"> (cobertura {pct(r.metrics.coverage)})</span>}
                      </td>
                      <td className="right">{duration(r.metrics.overtimeHoursWeek)}</td>
                      <td className="right">{r.metrics.hiresFull + r.metrics.hiresPart}</td>
                      <td className="right">{r.impact == null ? 'Depende' : money(r.impact)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section" aria-labelledby="coverage">
          <div className="section-head">
            <div>
              <h2 id="coverage">Cobertura hora a hora</h2>
              <p>
                {STRATEGIES[strategy].name}
                {edits[editKey] ? ' com as suas alterações' : ''}: {pct(current.metrics.coverage, 1)} da necessidade atendida.
              </p>
            </div>
          </div>
          <div className="card">
            <Ribbon hours={ev.hours} mode="coverage" label={`Cobertura da estratégia ${STRATEGIES[strategy].name}`} />
          </div>
          <div className="two-col" style={{ marginTop: 16 }}>
            <div className="card">
              <h4>Onde falta gente</h4>
              <p className="muted small">Só reorganizando a equipe atual, sem extras nem contratações.</p>
              <BlockList blocks={shortBefore} empty="Nenhum horário descoberto: a equipe atual dá conta." unit="falta" />
              {gaps.map((g) => (
                <p key={g.roleId} className="small" style={{ marginTop: 12 }}>
                  {gapSentence(g)}
                </p>
              ))}
              {!gaps.length && paidVsDemand.paidHoursWeek >= paidVsDemand.demandHoursWeek && paidVsDemand.coverage < ASSUMPTIONS.fullCoverage && (
                <p className="small" style={{ marginTop: 12 }}>
                  Sua equipe trabalha {duration(paidVsDemand.paidHoursWeek)} por semana e a necessidade soma {duration(paidVsDemand.demandHoursWeek)}. Há gente suficiente,
                  mas em horários que não batem com o movimento.
                </p>
              )}
              {strategy !== 'reorg' && shortNow.length > 0 && (
                <>
                  <p className="muted small" style={{ marginTop: 14 }}>
                    Ainda descoberto com {STRATEGIES[strategy].name.toLowerCase()}:
                  </p>
                  <BlockList blocks={shortNow} empty="" unit="falta" />
                </>
              )}
            </div>
            <div className="card">
              <h4>Onde sobra gente</h4>
              <p className="muted small">Horários com pelo menos uma pessoa além do necessário.</p>
              <BlockList blocks={surplus} empty="Nenhum excesso relevante." unit="sobra" />
              {current.metrics.lunchConflictHoursWeek > 0.05 && (
                <p className="small" style={{ marginTop: 12 }}>
                  Conflito de almoço: {duration(current.metrics.lunchConflictHoursWeek)} por semana ficam descobertas porque alguém está em intervalo.
                </p>
              )}
              {current.metrics.crossCoverHoursWeek > 0.05 && (
                <p className="small" style={{ marginTop: 12 }}>
                  Funcionários cobrindo outras funções: {duration(current.metrics.crossCoverHoursWeek)} por semana.
                </p>
              )}
            </div>
          </div>
        </section>

        <ProfitSection profits={profits} />

        <MonthlySection
          input={input}
          calendar={calendar}
          onCalendarChange={onCalendarChange}
          plans={monthlyPlans}
          onResult={setMonthly}
          subtitle={
            <>
              {STRATEGIES[strategy].name}, jornada de {hours}h. A escala segue o calendário, com rodízio de folgas, feriados e a troca de jornada na data certa.
            </>
          }
          model={
            <>
              {edits[editKey] && (
                <div className="edited-bar" aria-live="polite">
                  <span>
                    Escala editada: cobertura de <strong>{pct(current.metrics.coverage, 1)}</strong> (sugerida: {pct(base.metrics.coverage, 1)}), custo adicional de{' '}
                    <strong>{current.impact == null ? 'valor que depende das vendas' : money(current.impact)}</strong> por mês (sugerida:{' '}
                    {base.impact == null ? 'depende das vendas' : money(base.impact)}).
                  </span>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      const next = { ...edits };
                      delete next[editKey];
                      setEdits(next);
                    }}
                  >
                    Restaurar escala sugerida
                  </button>
                </div>
              )}
              <ScheduleTable plan={current.plan} ctx={ctx} onEdit={onEditShift} />
              {current.metrics.overtimeHoursWeek > 0 && (
                <p className="muted small" style={{ marginTop: 10 }}>
                  Para dividir o esforço, alterne na semana seguinte quem faz as horas extras.
                </p>
              )}
            </>
          }
        />

        <WhatIfSection input={input} result={result} hours={hours} ctx={ctx} plan={current.plan} />

        <section className="section" aria-labelledby="alerts">
          <div className="section-head">
            <div>
              <h2 id="alerts">Condições legais desta escala</h2>
              <p>Pontos para conferir com seu contador antes de aplicar.</p>
            </div>
          </div>
          <div className="alerts">
            {alerts.map((a) => (
              <div key={a.text} className={`alert ${a.level}`}>
                <span className="alert-icon" aria-hidden="true">
                  {a.level === 'warn' ? '!' : 'i'}
                </span>
                <p>{a.text}</p>
              </div>
            ))}
            <div className="alert">
              <span className="alert-icon" aria-hidden="true">
                i
              </span>
              <p>Feriados, férias e afastamentos não entram no cálculo. Confira a convenção coletiva da sua categoria: ela pode ter regras próprias.</p>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="plan">
          <div className="section-head">
            <div>
              <h2 id="plan">Plano de adequação</h2>
              <p>O que fazer em cada etapa da redução da jornada, na ordem em que elas chegam.</p>
            </div>
          </div>
          <AdequacyPlan input={input} result={result} />
        </section>

        <section className="section" aria-labelledby="downloads">
          <div className="section-head">
            <div>
              <h2 id="downloads">Baixar e guardar</h2>
              <p>Os arquivos são gerados aqui mesmo, no seu navegador.</p>
            </div>
          </div>
          <div className="downloads">
            <DownloadButton icon="report" format="PDF" title="Relatório completo" onClick={() => window.print()}>
              Diagnóstico, horários críticos, escala e plano de adequação. Na janela de impressão, escolha &quot;Salvar como PDF&quot;.
            </DownloadButton>
            <DownloadButton icon="compare" format="Excel" title={busy === 'all' ? 'Gerando planilha…' : 'Comparativo financeiro'} onClick={() => exportExcel('all')} disabled={!!busy}>
              As 18 combinações de jornada e estratégia, com premissas e horários críticos.
            </DownloadButton>
            <DownloadButton icon="week" format="Excel" title={busy === 'schedule' ? 'Gerando planilha…' : 'Escala da semana'} onClick={() => exportExcel('schedule')} disabled={!!busy}>
              A escala que está na tela, pronta para imprimir ou ajustar.
            </DownloadButton>
            <DownloadButton
              icon="month"
              format="Excel"
              title={busy === 'monthly' ? 'Gerando planilha…' : 'Escala mês a mês'}
              onClick={() => exportExcel('monthly')}
              disabled={!!busy || !monthly}
            >
              {monthly ? 'Uma aba por mês, com feriados, horas de cada pessoa e custos.' : 'Gere a escala mês a mês acima para liberar este arquivo.'}
            </DownloadButton>
            <DownloadButton icon="save" format="Arquivo" title="Guardar para continuar depois" onClick={() => saveSimulationFile({ ...input, calendar })} wide>
              Abra na página inicial para retomar a simulação de onde parou. O arquivo fica só com você.
            </DownloadButton>
          </div>
          <Assumptions input={input} />
        </section>
      </main>
      <PrintReport input={input} result={result} hours={hours} current={current} ev={ev} ctx={ctx} profits={profits} alerts={alerts} shortBefore={shortBefore} surplus={surplus} gapNotes={gaps.map(gapSentence)} crossTip={crossTip} monthly={monthly} />
    </>
  );
}

function DownloadButton({
  icon,
  format,
  title,
  onClick,
  disabled,
  wide,
  children,
}: {
  icon: DownloadIconName;
  format: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="button" className={`download${wide ? ' download-wide' : ''}`} onClick={onClick} disabled={disabled}>
      <span className="download-tile">
        <DownloadIcon name={icon} />
      </span>
      <span className="download-text">
        <strong>{title}</strong>
        <span>{children}</span>
      </span>
      <span className="download-format">{format}</span>
    </button>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="kpi">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function describe(r: SimulationResult['journeys'][number]['strategies'][number]): string {
  const m = r.metrics;
  const parts: string[] = [];
  if (m.overtimeHoursWeek > 0) parts.push(`${duration(m.overtimeHoursWeek)} extras/sem.`);
  if (m.hiresFull) parts.push(`${plural(m.hiresFull, 'contratação integral', 'contratações integrais')}`);
  if (m.hiresPart) parts.push(`${plural(m.hiresPart, 'contratação parcial', 'contratações parciais')}`);
  if (m.trimmedMinutesWeek) parts.push(`${duration(m.trimmedMinutesWeek / 60)} a menos de funcionamento/sem.`);
  if (!parts.length) parts.push(r.strategy === 'reorg' ? STRATEGIES.reorg.desc : 'Só a reorganização, sem outras mudanças');
  return parts.join(', ');
}

function BlockList({ blocks, empty, unit }: { blocks: ReturnType<typeof criticalBlocks>; empty: string; unit: 'falta' | 'sobra' }) {
  if (!blocks.length) return empty ? <p style={{ marginTop: 10 }}>{empty}</p> : null;
  return (
    <ul className="list-plain" style={{ marginTop: 8 }}>
      {blocks.map((b) => (
        <li key={`${b.day}-${b.from}`}>
          <span>{blockLabel(b)}</span>
          <strong className="num">
            {unit === 'falta' ? 'faltam' : 'sobram'} até {fmtPeople(b.amount)}
          </strong>
        </li>
      ))}
    </ul>
  );
}

function fmtPeople(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${String(r).replace('.', ',')} ${r < 2 ? 'pessoa' : 'pessoas'}`;
}

function ProfitSection({ profits }: { profits: HourProfit[] }) {
  if (!profits.length) return null;
  return (
    <section className="section" aria-labelledby="profit">
      <div className="section-head">
        <div>
          <h2 id="profit">Vale a pena abrir nesse horário?</h2>
          <p>Comparamos o que cada ponta do dia traz de margem com o custo da equipe que ela exige.</p>
        </div>
      </div>
      <div className="profit-grid">
        {profits.map((p) => (
          <ProfitCard key={p.kind} p={p} />
        ))}
      </div>
    </section>
  );
}

function ProfitCard({ p }: { p: HourProfit }) {
  const what = p.kind === 'last' ? 'última hora' : 'primeira hora';
  const days = p.days.map((d) => DAY_SHORT[d]).join(', ');
  const worth = p.result != null ? p.result >= 0 : null;
  return (
    <div className="card">
      <h4>
        {p.kind === 'last' ? 'Última' : 'Primeira'} hora: {hhmm(p.from)} às {hhmm(p.to)}
      </h4>
      <p className="muted small">{days}</p>
      <table className="profit-table">
        <tbody>
          <tr>
            <td>Vendas médias{p.salesEstimated ? ' (estimadas)' : ''}</td>
            <td>{p.sales == null ? 'Não informado' : moneyCents(p.sales)}</td>
          </tr>
          <tr>
            <td>Margem de contribuição</td>
            <td>{p.margin == null ? 'Não informada' : pct(p.margin)}</td>
          </tr>
          <tr>
            <td>Contribuição gerada</td>
            <td>{p.contribution == null ? '—' : moneyCents(p.contribution)}</td>
          </tr>
          <tr>
            <td>Custo da equipe nessa hora ({String(Math.round(p.people * 10) / 10).replace('.', ',')} pessoas)</td>
            <td>{moneyCents(p.laborCost)}</td>
          </tr>
          <tr className="total">
            <td>Resultado por dia</td>
            <td>{p.result == null ? '—' : moneyCents(p.result)}</td>
          </tr>
        </tbody>
      </table>
      {worth === true && (
        <p>
          <strong>Vale a pena manter a {what}.</strong> Depois de pagar a equipe, ela ainda contribui com cerca de {money(p.monthly!)} por mês.
          {p.breakEvenSales != null && ` Se as vendas nessa hora caírem abaixo de ${moneyCents(p.breakEvenSales)} por dia, reavalie o horário.`}
        </p>
      )}
      {worth === false && (
        <p>
          <strong>A {what} custa mais do que traz.</strong> São cerca de {money(-p.monthly!)} por mês a menos no resultado. Ela só se paga com vendas acima de{' '}
          {moneyCents(p.breakEvenSales!)} por dia.
        </p>
      )}
      {worth === null && (
        <p>
          {p.breakEvenSales != null ? (
            <>
              Para cobrir o custo da equipe, essa hora precisa vender pelo menos <strong>{moneyCents(p.breakEvenSales)}</strong> por dia.
            </>
          ) : (
            <>
              Para cobrir o custo da equipe, precisam sobrar <strong>{moneyCents(p.laborCost)}</strong> das vendas dessa hora, depois de pagar mercadoria e impostos.
            </>
          )}
        </p>
      )}
    </div>
  );
}

function Assumptions({ input }: { input: SimInput }) {
  const fin = resolveFinance(input.finance);
  return (
    <div className="assumptions">
      <strong>Premissas usadas</strong>
      <ul>
        <li>
          Encargos de {pct(fin.charges)} sobre o salário{fin.chargesAssumed ? ' (estimativa, você não informou)' : ''}; benefícios de {money(fin.benefits)} por nova
          contratação{fin.benefitsAssumed ? ' (estimativa)' : ''}. Os encargos são uma média, apenas para demonstração: para valores exatos, procure o seu
          contador.
        </li>
        <li>
          Horas extras com adicional de {pct(fin.otPct)}
          {fin.otAssumed ? ' (mínimo legal)' : ''}, 100% aos domingos, mais reflexo de 1/6 no DSR e encargos.
        </li>
        <li>Salário mantido na redução da jornada; valor da hora pelo divisor 220, 210 ou 200. Mês de {ASSUMPTIONS.weeksPerMonth.toFixed(2).replace('.', ',')} semanas.</li>
        <li>Contratação parcial de 20h ou 30h por semana, com salário proporcional ao da função.</li>
        <li>O custo adicional compara com a folha atual: os salários de hoje continuam iguais em todas as alternativas.</li>
      </ul>
    </div>
  );
}

