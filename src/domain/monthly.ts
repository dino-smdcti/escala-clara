/**
 * Escala mês a mês: estende a semana-modelo pelo calendário real.
 *
 * - Cada semana usa a jornada em vigor no seu domingo (na semana da mudança, a jornada nova,
 *   que é a mais curta: assim nenhum dia passa do limite).
 * - As folgas giram de uma semana para outra entre pessoas da mesma função e jornada, para
 *   dividir sábados e domingos.
 * - Semana com feriado é recalculada: fechado (ou aberto com folga compensatória) tira um dia de
 *   trabalho de cada funcionário naquela semana; aberto pagando em dobro mantém os dias e soma
 *   o custo do feriado trabalhado.
 * - Domingo: no comércio, a folga precisa cair no domingo ao menos uma vez a cada 3 semanas
 *   (Lei 10.101/2000, art. 6º); nas demais atividades, a cada 7 semanas (Portaria MTP 671/2021).
 */
import {
  ACTION_LABEL,
  addDays,
  choiceFor,
  compDeadline,
  dayIndexOf,
  DEFAULT_COMP_RULE,
  daysInMonth,
  holidaysBetween,
  localDate,
  mondayOf,
  monthLabel,
  msOf,
  periodOf,
  shortDate,
  type CalendarSettings,
  type CompRule,
  type Holiday,
  type HolidayAction,
  type HolidayChoice,
} from './calendar';
import {
  buildContext,
  clonePlan,
  dayLoss,
  dropDays,
  evaluate,
  forceDayOff,
  otHourCost,
  planObjective,
  restoreDay,
  solve,
  strategyOpts,
  type Ctx,
  type Evaluation,
  type SolveOpts,
} from './engine';
import { DAY_LONG, duration } from './format';
import { journeyInForce, LEGAL, type JourneyDef } from './rules';
import type { Plan, SegmentId, Shift, SimInput, StrategyId, WorkerKind } from './types';

export interface MonthlyRequest {
  input: SimInput;
  calendar: CalendarSettings;
  /** Hoje (AAAA-MM-DD): o período começa no primeiro dia deste mês. */
  today: string;
  /** Escala-modelo de cada jornada (a escolhida na tela ou a recomendada). */
  plans: Record<number, { plan: Plan; strategy: StrategyId }>;
}

export type CellStatus = 'work' | 'off' | 'holiday' | 'closed' | 'absent';

export interface MonthlyCell {
  st: CellStatus;
  s: Shift | null;
  /** Trabalhou num feriado. */
  hw?: boolean;
  /** Folga compensatória de quem trabalhou no feriado ("Abre e dá folga"): a data do feriado que ela compensa. */
  comp?: string;
  /** No feriado trabalhado com folga: a data da folga que o compensa. */
  compOn?: string;
  /** No feriado trabalhado "Abre e dá folga": a folga não coube no prazo e o dia é pago em dobro. */
  noComp?: boolean;
  /** No feriado trabalhado: a folga cai depois do período simulado. */
  compLater?: boolean;
}

export interface MonthlyRow {
  id: string;
  name: string;
  roleId: string;
  kind: WorkerKind;
}

export interface MonthDay {
  date: string;
  dow: number;
  journey: number;
  open: boolean;
  /** Janela de trabalho do dia (já com o horário especial do feriado), para desenhar os turnos. */
  win: { ws: number; we: number } | null;
  holiday: (Holiday & HolidayChoice) | null;
  demandHours: number;
  shortHours: number;
}

export interface RowTotals {
  workMin: number;
  otMin: number;
  sundays: number;
  holidayMin: number;
  days: number;
}

/** Quem trabalhou num feriado aberto pago em dobro e quanto isso custa a mais. */
export interface HolidayPayPerson {
  name: string;
  /** Início e fim do turno, já com as horas extras. */
  begin: number;
  end: number;
  /** Minutos de jornada normal no feriado (as extras entram no custo de horas extras). */
  minutes: number;
  /** Valor da hora com encargos. */
  hourCost: number;
  cost: number;
}

export interface HolidayPay {
  date: string;
  name: string;
  charges: number;
  /** "Abre e dá folga", mas sem folga dentro do prazo para estas pessoas: pago em dobro. */
  noComp: boolean;
  people: HolidayPayPerson[];
  total: number;
}

export interface MonthSchedule {
  year: number;
  month: number;
  /** Quando o mês começa depois do dia 1 (mês atual, a partir de hoje). */
  partialFrom: string | null;
  label: string;
  days: MonthDay[];
  /** [linha][dia do mês] */
  cells: MonthlyCell[][];
  totals: RowTotals[];
  otCost: number;
  holidayCost: number;
  /** Detalhe do custo de cada feriado pago em dobro. */
  holidayPay: HolidayPay[];
  hireCost: number;
  coverage: number;
  journeys: number[];
}

export interface MonthlyResult {
  from: string;
  to: string;
  rows: MonthlyRow[];
  months: MonthSchedule[];
  holidays: (Holiday & HolidayChoice)[];
  alerts: string[];
  /** Regra usada para a folga de quem trabalha no feriado. */
  compRule: CompRule;
}

interface Week {
  monday: string;
  J: JourneyDef;
  strategy: StrategyId;
  ctx: Ctx;
  plan: Plan;
  ev?: Evaluation;
  holidays: Map<number, Holiday & HolidayChoice>;
  /** A semana como seria sem feriado (a semana-modelo girada), para achar a folga que o compensa. */
  normal?: Plan;
}

const COMMERCE: SegmentId[] = ['supermercado', 'loja', 'farmacia', 'padaria'];

/** Quantos domingos seguidos alguém pode trabalhar antes de a folga ter de cair no domingo. */
export function sundayLimit(segment: SegmentId): number {
  return COMMERCE.includes(segment) ? 2 : 6;
}

const isEmployee = (kind: WorkerKind) => kind !== 'owner';
const reducesWeek = (a: HolidayAction) => a === 'closed' || a === 'openFolga';

/** O prazo da folga do feriado, para frases: "sem folga compensatória {…}". */
const COMP_RULE_PHRASE: Record<CompRule, string> = {
  week: 'na mesma semana',
  weekAfter: 'depois do feriado, na mesma semana',
  days7: 'em até 7 dias depois do feriado',
  monthEnd: 'depois do feriado, até o fim do mês',
};

/** Gira os turnos entre pessoas da mesma função e jornada: a semana k usa o padrão k posições adiante. */
export function rotatePlan(plan: Plan, k: number): Plan {
  const p = clonePlan(plan);
  const groups = new Map<string, number[]>();
  plan.workers.forEach((w, wi) => {
    if (!isEmployee(w.kind) || w.fixedDays || w.forced) return;
    const key = `${w.roleId}|${w.weeklyMin}|${w.dailyMin}`;
    groups.set(key, [...(groups.get(key) ?? []), wi]);
  });
  for (const idx of groups.values()) {
    const n = idx.length;
    if (n < 2) continue;
    idx.forEach((wi, i) => {
      p.shifts[wi] = plan.shifts[idx[(i + k) % n]].map((s) => (s ? { ...s } : null));
    });
  }
  return p;
}

export function generateMonthly(req: MonthlyRequest, onProgress?: (done: number, total: number) => void): MonthlyResult {
  const { input, calendar } = req;
  const period = periodOf(req.today, calendar.months);
  const holidays = holidaysBetween(period.from, period.to, calendar.custom).map((h) => ({ ...h, ...choiceFor(calendar, h) }));
  const active = holidays.filter((h) => h.action !== 'ignore');
  const so = strategyOpts(input);

  const firstMonday = mondayOf(period.from);
  const lastMonday = mondayOf(period.to);
  const nWeeks = Math.round((msOf(lastMonday) - msOf(firstMonday)) / (7 * 86400000)) + 1;

  const ctxCache = new Map<string, Ctx>();
  const ctxFor = (wkInput: SimInput, J: JourneyDef, trims: Plan['trims'], key: string) => {
    let c = ctxCache.get(key);
    if (!c) {
      c = buildContext(wkInput, J, trims);
      ctxCache.set(key, c);
    }
    return c;
  };

  const rule: CompRule = calendar.compRule ?? DEFAULT_COMP_RULE;
  const comps: CompMarks = { at: new Map(), on: new Map(), doubled: new Map(), later: new Map() };
  // Folgas de feriado que ficaram para a semana seguinte (regras "depois do feriado").
  let owed: Owed[] = [];

  const weeks: Week[] = [];
  for (let k = 0; k < nWeeks; k++) {
    const monday = addDays(firstMonday, 7 * k);
    const J = journeyInForce(localDate(addDays(monday, 6)));
    const base = req.plans[J.hours] ?? Object.values(req.plans)[0];
    const opts = { ...so[base.strategy].opts, hires: [] };
    const rotated = rotatePlan(base.plan, k);

    const wkHolidays = new Map<number, Holiday & HolidayChoice>();
    for (const h of active) {
      if (h.date < monday || h.date > addDays(monday, 6)) continue;
      const d = dayIndexOf(h.date);
      // Feriado num dia em que a empresa já não abre não muda nada.
      if (input.operation.days[d].open) wkHolidays.set(d, h);
    }

    // Folga devida de um feriado anterior: cai nesta semana, se ainda estiver no prazo.
    const due = owed.filter((o) => o.deadline >= monday);
    for (const o of owed) if (o.deadline < monday) mark(comps.doubled, o.id, o.holiday, '');
    owed = [];

    if (!wkHolidays.size && !due.length) {
      const ctx = ctxFor(input, J, base.plan.trims, `${J.hours}|${base.strategy}`);
      weeks.push({ monday, J, strategy: base.strategy, ctx, plan: rotated, holidays: wkHolidays });
      continue;
    }

    const wkInput: SimInput = structuredClone(input);
    let reduce = 0;
    const prefer: number[] = [];
    for (const [d, h] of wkHolidays) {
      const day = wkInput.operation.days[d];
      if (h.action === 'closed') day.open = false;
      else {
        if (h.start != null) day.start = h.start;
        if (h.end != null) day.end = h.end;
        if (day.end - day.start < 60) day.open = false;
      }
      if (reducesWeek(h.action)) {
        reduce++;
        prefer.push(d);
      }
    }
    const key = wkHolidays.size
      ? `${J.hours}|${base.strategy}|${[...wkHolidays.entries()].map(([d, h]) => `${d}:${h.action}:${h.start ?? ''}-${h.end ?? ''}`).join(',')}`
      : `${J.hours}|${base.strategy}`;
    const ctx = ctxFor(wkInput, J, base.plan.trims, key);
    const plan = clonePlan(rotated);
    if (reduce > 0) {
      plan.workers.forEach((w, wi) => {
        if (!isEmployee(w.kind) || w.fixedDays) return;
        const n = Math.min(reduce, Math.max(0, w.days - 1));
        const workOf = () => plan.shifts[wi].reduce((acc, x) => acc + (x ? x.work : 0), 0);
        const before = workOf();
        dropDays(ctx, plan, wi, n, prefer);
        // Com turnos de tamanhos diferentes, a semana encolhe exatamente o que saiu da escala.
        const left = plan.shifts[wi].filter(Boolean).length;
        // Nesta semana a pessoa não ganha um dia novo para repor o feriado.
        plan.workers[wi] = { ...w, days: Math.min(w.days, left), maxDays: left, weeklyMin: w.weeklyMin - (before - workOf()) };
      });
    }
    // Folgas devidas: um dia a menos, dentro do prazo.
    const placed: { wi: number; o: Owed; allowed: number[]; day: number }[] = [];
    for (const o of due) {
      const wi = plan.workers.findIndex((x) => x.id === o.id);
      if (wi < 0) {
        mark(comps.doubled, o.id, o.holiday, '');
        continue;
      }
      const w = plan.workers[wi];
      const allowed = [0, 1, 2, 3, 4, 5, 6].filter((d) => {
        const date = addDays(monday, d);
        return date > o.holiday && date <= o.deadline && !!ctx.windows[d] && !wkHolidays.has(d);
      });
      const workOf = () => plan.shifts[wi].reduce((acc, x) => acc + (x ? x.work : 0), 0);
      const before = workOf();
      const dropped = w.days > 1 ? dropDays(ctx, plan, wi, 1, [], allowed) : [];
      if (!dropped.length) {
        mark(comps.doubled, o.id, o.holiday, '');
        continue;
      }
      const left = plan.shifts[wi].filter(Boolean).length;
      plan.workers[wi] = { ...w, days: left, maxDays: left, weeklyMin: w.weeklyMin - (before - workOf()) };
      placed.push({ wi, o, allowed, day: dropped[0] });
    }

    let solved = solve(ctx, opts, plan);
    if (placed.length) {
      // A escala refeita pode trocar a folga de dia; ela só vale se continuar dentro do prazo.
      const offIn = (p: Plan, x: (typeof placed)[number]) => {
        const ni = rotated.workers.findIndex((w) => w.id === x.o.id);
        return x.allowed.filter((d) => !p.shifts[x.wi][d] && (ni < 0 || rotated.shifts[ni][d]));
      };
      if (placed.some((x) => !offIn(solved, x).length)) {
        // Trava os dias de quem tem folga devida e refaz só os horários.
        const locked = clonePlan(plan);
        for (const x of placed) locked.workers[x.wi] = { ...locked.workers[x.wi], fixedDays: locked.shifts[x.wi].map(Boolean) };
        solved = solve(ctx, opts, locked);
      }
      for (const x of placed) {
        const offs = offIn(solved, x);
        const day = offs.includes(x.day) ? x.day : offs[0];
        if (day === undefined) mark(comps.doubled, x.o.id, x.o.holiday, '');
        else setComp(comps, x.o.id, x.o.holiday, addDays(monday, day));
        solved.workers[x.wi] = { ...solved.workers[x.wi], fixedDays: solved.shifts[x.wi].map(Boolean) };
      }
    }
    if (rule !== 'week') {
      const r = placeAfter(ctx, opts, rule, monday, wkHolidays, rotated, solved, comps);
      solved = r.plan;
      owed.push(...r.owed);
    }
    weeks.push({ monday, J, strategy: base.strategy, ctx, plan: solved, holidays: wkHolidays, normal: rotated });
    onProgress?.(k + 1, nWeeks);
  }
  // Folgas que ficariam para depois do período simulado.
  for (const o of owed) mark(comps.later, o.id, o.holiday, '');

  const alerts: string[] = [];
  enforceSundays(input, weeks, so, alerts);
  for (const w of weeks) {
    w.ev = evaluate(w.ctx, w.plan);
    if (rule === 'week') inferComps(w, comps);
  }

  // Linhas: todas as pessoas que aparecem em alguma semana, na ordem em que aparecem.
  const rows: MonthlyRow[] = [];
  const seen = new Set<string>();
  for (const w of weeks)
    for (const wd of w.plan.workers)
      if (!seen.has(wd.id)) {
        seen.add(wd.id);
        rows.push({ id: wd.id, name: wd.name, roleId: wd.roleId, kind: wd.kind });
      }

  const months = period.list.map(({ year, month }) => buildMonth(year, month, weeks, rows, firstMonday, period.from, comps));

  // Avisos.
  const journeys = [...new Set(weeks.map((w) => w.J.hours))];
  if (journeys.length > 1) {
    const change = weeks.find((w, i) => i > 0 && w.J.hours !== weeks[i - 1].J.hours)!;
    alerts.push(
      `A jornada muda de ${weeks[0].J.hours}h para ${change.J.hours}h em ${shortDate(change.J.from ?? change.monday)}. Na semana da mudança a escala já segue a jornada nova, a partir de ${shortDate(change.monday)}: ninguém passa do novo limite.`,
    );
  }
  const opened = active.filter((h) => h.action === 'openFolga' || h.action === 'openDouble');
  if (opened.length) {
    alerts.push(
      `Abrir em feriado (${opened.map((h) => shortDate(h.date)).join(', ')}) exige autorização na convenção coletiva, no comércio (Lei 10.101/2000, art. 6º-A), e respeito à lei municipal. Sem folga compensatória ${COMP_RULE_PHRASE[rule]}, o dia trabalhado é pago em dobro (Lei 605/1949, art. 9º).`,
    );
  }
  const noComp = new Map<string, number>();
  for (const m of comps.doubled.values()) for (const date of m.keys()) noComp.set(date, (noComp.get(date) ?? 0) + 1);
  for (const [date, n] of [...noComp].sort()) {
    if (!active.some((h) => h.date === date && h.action === 'openFolga')) continue;
    alerts.push(
      `No feriado de ${shortDate(date)}, ${n} ${n === 1 ? 'pessoa trabalha' : 'pessoas trabalham'} sem folga ${COMP_RULE_PHRASE[rule]}: esse dia é pago em dobro.`,
    );
  }
  if (active.some((h) => reducesWeek(h.action))) {
    alerts.push('Nas semanas com feriado fechado ou com folga compensatória, cada funcionário trabalha um dia a menos, sem desconto no salário.');
  }
  if (weeks.some((w) => w.ctx.windows[6])) {
    alerts.push('Para mulheres, a CLT (art. 386) prevê folga em domingo a cada 15 dias. Confira a escala de quem se enquadra.');
  }
  return { from: period.from, to: period.to, rows, months, holidays, alerts, compRule: rule };
}

/** Dá folga no domingo a quem passaria do limite de domingos seguidos. */
/** Folgas do feriado já decididas: por pessoa. */
interface CompMarks {
  /** Data da folga -> data do feriado que ela compensa. */
  at: Map<string, Map<string, string>>;
  /** Data do feriado -> data da folga. */
  on: Map<string, Map<string, string>>;
  /** Feriados trabalhados sem folga no prazo: pagos em dobro. */
  doubled: Map<string, Map<string, string>>;
  /** Feriados cuja folga cai depois do período simulado. */
  later: Map<string, Map<string, string>>;
}

interface Owed {
  id: string;
  holiday: string;
  deadline: string;
}

function mark(m: Map<string, Map<string, string>>, id: string, key: string, value: string) {
  const inner = m.get(id) ?? new Map<string, string>();
  inner.set(key, value);
  m.set(id, inner);
}

function setComp(c: CompMarks, id: string, holiday: string, comp: string) {
  mark(c.at, id, comp, holiday);
  mark(c.on, id, holiday, comp);
}

/**
 * Regra "na mesma semana": quem trabalha num feriado "Abre e dá folga" tem, na mesma semana, um
 * dia de trabalho a menos. É o dia que estava na semana normal e saiu da escala refeita.
 */
function inferComps(w: Week, c: CompMarks) {
  const folgaDays = [...w.holidays.entries()].filter(([, h]) => h.action === 'openFolga').map(([d]) => d);
  if (!folgaDays.length || !w.normal) return;
  w.plan.workers.forEach((wd, wi) => {
    if (!isEmployee(wd.kind)) return;
    const workedDays = folgaDays.filter((d) => w.plan.shifts[wi][d]);
    if (!workedDays.length) return;
    const ni = w.normal!.workers.findIndex((x) => x.id === wd.id);
    if (ni < 0) return;
    const normal = w.normal!.shifts[ni];
    const now = w.plan.shifts[wi];
    const lost = normal.filter(Boolean).length - now.filter(Boolean).length;
    if (lost <= 0) return;
    // Dias que eram de trabalho na semana normal e viraram folga (fora o próprio feriado).
    const candidates = [0, 1, 2, 3, 4, 5, 6].filter((d) => normal[d] && !now[d] && !w.holidays.has(d) && w.ctx.windows[d]);
    candidates.slice(0, Math.min(lost, workedDays.length)).forEach((d, i) => {
      setComp(c, wd.id, w.holidays.get(workedDays[Math.min(i, workedDays.length - 1)])!.date, addDays(w.monday, d));
    });
  });
}

/**
 * Regras "depois do feriado": quem trabalha no feriado precisa de uma folga depois dele, dentro
 * do prazo. Para cada pessoa, compara folgar num dia seguinte desta semana com levar a folga para
 * a semana seguinte (quando o prazo deixa) e fica com o que menos desfalca o atendimento. Sem dia
 * possível, a pessoa trabalha a semana inteira e o feriado é pago em dobro.
 */
function placeAfter(
  ctx: Ctx,
  opts: SolveOpts,
  rule: CompRule,
  monday: string,
  wkHolidays: Map<number, Holiday & HolidayChoice>,
  normalPlan: Plan,
  start: Plan,
  c: CompMarks,
): { plan: Plan; owed: Owed[] } {
  let plan = start;
  const owed: Owed[] = [];
  const sunday = addDays(monday, 6);
  const used = (id: string, d: number) => c.at.get(id)?.has(addDays(monday, d)) ?? false;
  for (const [h, hol] of wkHolidays) {
    if (hol.action !== 'openFolga') continue;
    const deadline = compDeadline(rule, hol.date);
    for (let wi = 0; wi < plan.workers.length; wi++) {
      const w = plan.workers[wi];
      if (!isEmployee(w.kind) || !plan.shifts[wi][h]) continue;
      const ni = normalPlan.workers.findIndex((x) => x.id === w.id);
      const normal = ni >= 0 ? normalPlan.shifts[ni] : null;
      const now = plan.shifts[wi];
      const lost = normal ? [0, 1, 2, 3, 4, 5, 6].filter((d) => normal[d] && !now[d] && !wkHolidays.has(d) && !!ctx.windows[d] && !used(w.id, d)) : [];
      const lock = (p: Plan) => {
        p.workers[wi] = { ...p.workers[wi], fixedDays: p.shifts[wi].map(Boolean) };
        return p;
      };
      // A escala refeita já deu a folga depois do feriado: fica.
      const after = lost.find((d) => d > h && addDays(monday, d) <= deadline);
      if (after !== undefined) {
        plan = lock(clonePlan(plan));
        setComp(c, w.id, hol.date, addDays(monday, after));
        continue;
      }
      // Pessoa de dias fixos ou que não perdeu dia na semana: não há folga a mover.
      if (!normal || !lost.length || normalPlan.workers[ni].fixedDays) {
        mark(c.doubled, w.id, hol.date, '');
        continue;
      }
      const work = normal[lost[0]]!.work;
      const options: { plan: Plan; score: number; comp: number | null }[] = [];
      for (let a = h + 1; a < 7; a++) {
        if (!plan.shifts[wi][a] || wkHolidays.has(a) || !ctx.windows[a] || addDays(monday, a) > deadline || used(w.id, a)) continue;
        const p = forceDayOff(ctx, plan, wi, a, opts);
        if (!p.shifts[wi][a]) options.push({ plan: p, score: planObjective(ctx, p), comp: a });
      }
      // Devolve o dia desta semana: a folga vai para a próxima (ou o feriado é pago em dobro).
      const back = restoreDay(ctx, plan, wi, work, opts, [...wkHolidays.keys()]);
      const carry = deadline > sunday;
      if (carry) {
        // O que a semana seguinte vai perder com a folga, estimado pelo dia que menos faz falta.
        const losses = [0, 1, 2, 3, 4, 5, 6].filter((d) => back.shifts[wi][d] && !wkHolidays.has(d)).map((d) => dayLoss(ctx, back, wi, d));
        options.push({ plan: back, score: planObjective(ctx, back) + (losses.length ? Math.min(...losses) : 0), comp: null });
      }
      if (!options.length) {
        plan = back;
        mark(c.doubled, w.id, hol.date, '');
        continue;
      }
      const best = options.reduce((a, b) => (b.score < a.score - 1e-6 ? b : a));
      plan = best.plan;
      if (best.comp === null) owed.push({ id: w.id, holiday: hol.date, deadline });
      else setComp(c, w.id, hol.date, addDays(monday, best.comp));
    }
  }
  return { plan, owed };
}

function enforceSundays(input: SimInput, weeks: Week[], so: ReturnType<typeof strategyOpts>, alerts: string[]) {
  if (!weeks.some((w) => w.ctx.windows[6])) return;
  const limit = sundayLimit(input.segment);
  const worksSunday = (w: Week, id: string) => {
    const wi = w.plan.workers.findIndex((x) => x.id === id);
    return wi >= 0 && !!w.plan.shifts[wi][6];
  };
  const ids = [...new Set(weeks.flatMap((w) => w.plan.workers.filter((x) => isEmployee(x.kind)).map((x) => x.id)))];
  const unresolved = new Set<string>();
  for (let attempt = 0; attempt < 60; attempt++) {
    let fixed = false;
    for (const id of ids) {
      if (unresolved.has(id)) continue;
      let run = 0;
      for (let k = 0; k < weeks.length; k++) {
        run = worksSunday(weeks[k], id) ? run + 1 : 0;
        if (run > limit) {
          const w = weeks[k];
          const wi = w.plan.workers.findIndex((x) => x.id === id);
          if (w.plan.workers[wi].fixedDays) {
            unresolved.add(id);
            break;
          }
          w.plan = forceDayOff(w.ctx, w.plan, wi, 6, { ...so[w.strategy].opts, hires: [] });
          fixed = true;
          break;
        }
      }
      if (fixed) break;
    }
    if (!fixed) break;
  }
  if (unresolved.size) {
    const names = [...unresolved].map((id) => weeks.flatMap((w) => w.plan.workers).find((w) => w.id === id)!.name);
    alerts.push(
      `${names.join(', ')} ${names.length > 1 ? 'trabalham' : 'trabalha'} mais domingos seguidos do que a lei permite (${limit === 2 ? 'no comércio, a folga deve cair no domingo ao menos 1 vez a cada 3 semanas' : 'a folga deve cair no domingo ao menos 1 vez a cada 7 semanas'}). Ajuste os dias fixos dessa pessoa.`,
    );
  }
}

function buildMonth(year: number, month: number, weeks: Week[], rows: MonthlyRow[], firstMonday: string, from: string, comps: CompMarks): MonthSchedule {
  const n = daysInMonth(year, month);
  const days: MonthDay[] = [];
  const cells: MonthlyCell[][] = rows.map(() => []);
  const totals: RowTotals[] = rows.map(() => ({ workMin: 0, otMin: 0, sundays: 0, holidayMin: 0, days: 0 }));
  const present: number[] = rows.map(() => 0);
  let otCost = 0;
  let holidayCost = 0;
  const holidayPay: HolidayPay[] = [];
  let demand = 0;
  let short = 0;
  const journeys = new Set<number>();

  // O mês atual começa hoje: dias que já passaram não entram na escala nem nos custos.
  const firstDay = from.slice(0, 7) === `${year}-${String(month).padStart(2, '0')}` ? Number(from.slice(8)) : 1;
  for (let day = firstDay; day <= n; day++) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const w = weeks[Math.floor((msOf(date) - msOf(firstMonday)) / (7 * 86400000))];
    const d = dayIndexOf(date);
    const holiday = w.holidays.get(d) ?? null;
    const open = !!w.ctx.windows[d];
    const hours = w.ev!.hours[d];
    const dem = hours.reduce((a, c) => a + c.demand, 0);
    const sh = hours.reduce((a, c) => a + c.short, 0);
    demand += dem;
    short += sh;
    journeys.add(w.J.hours);
    const payAll = holiday?.action === 'openDouble';
    const payNoComp = holiday?.action === 'openFolga' && [...comps.doubled.values()].some((m) => m.has(date));
    const pay: HolidayPay | null =
      payAll || payNoComp ? { date, name: holiday!.name, charges: w.ctx.fin.charges, noComp: !payAll, people: [], total: 0 } : null;
    if (pay) holidayPay.push(pay);
    days.push({ date, dow: d, journey: w.J.hours, open, win: w.ctx.windows[d] ? { ws: w.ctx.windows[d]!.ws, we: w.ctx.windows[d]!.we } : null, holiday, demandHours: dem, shortHours: sh });

    rows.forEach((row, ri) => {
      const wi = w.plan.workers.findIndex((x) => x.id === row.id);
      if (wi < 0) {
        cells[ri].push({ st: 'absent', s: null });
        return;
      }
      present[ri]++;
      const wd = w.plan.workers[wi];
      const s = w.plan.shifts[wi][d];
      if (!s) {
        const comp = !holiday && open ? comps.at.get(row.id)?.get(date) : undefined;
        cells[ri].push({ st: holiday ? 'holiday' : open ? 'off' : 'closed', s: null, ...(comp ? { comp } : {}) });
        return;
      }
      const ot = s.otBefore + s.otAfter;
      const hw = !!holiday;
      const folga = hw && holiday!.action === 'openFolga';
      const compOn = folga ? comps.on.get(row.id)?.get(date) : undefined;
      const noComp = folga && isEmployee(wd.kind) && !!comps.doubled.get(row.id)?.has(date);
      const compLater = folga && !!comps.later.get(row.id)?.has(date);
      cells[ri].push({ st: 'work', s, hw, ...(compOn ? { compOn } : {}), ...(noComp ? { noComp } : {}), ...(compLater ? { compLater } : {}) });
      const t = totals[ri];
      t.workMin += s.work + ot;
      t.otMin += ot;
      t.days++;
      if (d === 6) t.sundays++;
      if (hw) t.holidayMin += s.work + ot;
      if (isEmployee(wd.kind)) {
        const prem = d === 6 || hw ? LEGAL.sundayOvertimePremium : w.ctx.fin.otPct;
        otCost += (ot / 60) * otHourCost(w.ctx, wd.hourly, prem);
        if (pay && (payAll || noComp)) {
          const hourCost = wd.hourly * (1 + w.ctx.fin.charges);
          const cost = (s.work / 60) * hourCost;
          holidayCost += cost;
          pay.people.push({ name: wd.name, begin: s.start - s.otBefore, end: s.start + s.work + s.lunch + s.otAfter, minutes: s.work, hourCost, cost });
          pay.total += cost;
        }
      }
    });
  }

  // Contratações: custo mensal proporcional aos dias em que a pessoa já está na equipe.
  let hireCost = 0;
  rows.forEach((row, ri) => {
    if (row.kind !== 'hireFull' && row.kind !== 'hirePart') return;
    const w = weeks.find((wk) => wk.plan.workers.some((x) => x.id === row.id))!;
    const wd = w.plan.workers.find((x) => x.id === row.id)!;
    hireCost += (wd.monthlyCost * present[ri]) / n;
  });

  return {
    year,
    month,
    label: monthLabel(year, month),
    partialFrom: firstDay > 1 ? days[0]?.date ?? null : null,
    days,
    cells,
    totals,
    otCost,
    holidayCost,
    holidayPay,
    hireCost,
    coverage: demand > 0 ? 1 - short / demand : 1,
    journeys: [...journeys],
  };
}

/** Frase curta sobre um feriado para listas e relatórios. */
export function holidayLine(h: Holiday & HolidayChoice): string {
  const d = DAY_LONG[dayIndexOf(h.date)];
  return `${shortDate(h.date)} (${d}), ${h.name}: ${ACTION_LABEL[h.action].toLowerCase()}`;
}

export function monthHours(t: RowTotals): string {
  return duration(t.workMin / 60);
}

