/**
 * Motor de escalas do Escala Clara.
 *
 * A semana é dividida em intervalos de 3 minutos (480 por dia). Para cada
 * função calculamos quantas pessoas são necessárias em cada intervalo e
 * procuramos turnos (entrada, almoço, folgas, horas extras e contratações)
 * que cubram essa necessidade pelo menor custo.
 *
 * O método é uma heurística construtiva seguida de busca local: cada turno é
 * reposicionado enquanto houver ganho, usando somas prefixadas para avaliar
 * cada candidato em tempo constante.
 */
import { ASSUMPTIONS, JOURNEYS, LEGAL, type JourneyDef } from './rules';
import type {
  Finance,
  Metrics,
  Plan,
  Role,
  Shift,
  SimInput,
  StrategyId,
  StrategyResult,
  Trim,
  WorkerDef,
  SimulationResult,
  JourneyResult,
} from './types';

export const SLOT = 3;
export const SPD = 1440 / SLOT;
export const NS = 7 * SPD;

const WPM = ASSUMPTIONS.weeksPerMonth;
const EPS_IDLE = 0.01;
const EPS_SURPLUS = 0.004;
const EPS_CONSISTENCY = 0.02;
/** Fração do custo de falta cobrada por intervalo trabalhado fora do horário da empresa. */
const OUTSIDE_FACTOR = 1;
/** Menor turno que a compensação de horas pode criar (4h, sem intervalo obrigatório). */
const MIN_FLEX_WORK = 240;
const FLEX_STEPS = [60, 30, 9, 3];
/** Art. 67 da CLT: pelo menos um descanso semanal; no máximo 6 dias de trabalho. */
const MAX_WORK_DAYS = 6;

/* ------------------------------------------------------------------ */
/* Finanças                                                            */
/* ------------------------------------------------------------------ */

export interface Fin {
  charges: number;
  benefits: number;
  otPct: number;
  margin: number | null;
  firstHourSales: number | null;
  lastHourSales: number | null;
  monthlyRevenue: number | null;
  budget: number | null;
  chargesAssumed: boolean;
  benefitsAssumed: boolean;
  otAssumed: boolean;
}

export function resolveFinance(f: Finance): Fin {
  let charges: number;
  let chargesAssumed = false;
  if (f.chargesRegime === 'custom' && f.chargesPct != null) charges = f.chargesPct / 100;
  else if (f.chargesRegime === 'simples') charges = ASSUMPTIONS.chargesByRegime.simples;
  else if (f.chargesRegime === 'presumido') charges = ASSUMPTIONS.chargesByRegime.presumido;
  else {
    charges = ASSUMPTIONS.chargesByRegime.unknown;
    chargesAssumed = true;
  }
  return {
    charges,
    chargesAssumed,
    benefits: f.benefits ?? ASSUMPTIONS.benefitsUnknown,
    benefitsAssumed: f.benefits == null,
    otPct: Math.max(LEGAL.minOvertimePremium, (f.overtimePct ?? 50) / 100),
    otAssumed: f.overtimePct == null,
    margin: f.marginPct != null ? f.marginPct / 100 : null,
    firstHourSales: f.firstHourSales,
    lastHourSales: f.lastHourSales,
    monthlyRevenue: f.monthlyRevenue,
    budget: f.budget,
  };
}

/* ------------------------------------------------------------------ */
/* Contexto: demanda por intervalo                                     */
/* ------------------------------------------------------------------ */

export interface DayWindow {
  ws: number;
  we: number;
}

export interface Ctx {
  input: SimInput;
  J: JourneyDef;
  roles: Role[];
  R: number;
  roleIndex: Map<string, number>;
  demand: Int16Array[];
  dAll: Int16Array;
  pooled: boolean[];
  windows: (DayWindow | null)[];
  roleWindows: (DayWindow | null)[][];
  fin: Fin;
  /** Custo de 1 pessoa faltando por 1 intervalo, em R$/mês. */
  P: number;
  trims: Trim[];
  dayDemandTotal: number[];
}

export const noTrims = (): Trim[] => Array.from({ length: 7 }, () => ({ open: 0, close: 0 }));

function peakApplies(days: string, d: number): boolean {
  if (days === 'all') return true;
  if (days === 'weekdays') return d <= 4;
  if (days === 'saturday') return d === 5;
  return d === 6;
}

export function openSpan(input: SimInput, d: number, trims: Trim[]): { start: number; end: number } | null {
  const day = input.operation.days[d];
  if (!day.open) return null;
  const start = day.start + trims[d].open;
  const end = day.end - trims[d].close;
  if (end - start < 30) return null;
  return { start, end };
}

export function buildContext(input: SimInput, J: JourneyDef, trims: Trim[] = noTrims()): Ctx {
  const roles = input.roles.filter((r) => r.count > 0 || (input.team.owner.works && input.team.owner.roleId === r.id) || hasDemand(input, r.id));
  const R = roles.length;
  const roleIndex = new Map(roles.map((r, i) => [r.id, i]));
  const demand = roles.map(() => new Int16Array(NS));
  const op = input.operation;

  for (let d = 0; d < 7; d++) {
    const span = openSpan(input, d, trims);
    if (!span) continue;
    for (let r = 0; r < R; r++) {
      const id = roles[r].id;
      const base = input.demand.base[id] ?? 0;
      const peaks = input.demand.peaks.filter((p) => peakApplies(p.days, d) && (p.counts[id] ?? 0) > 0);
      for (let m = span.start; m < span.end; m += SLOT) {
        if (op.midClose.enabled && m >= op.midClose.start && m < op.midClose.end) continue;
        let v = base;
        for (const p of peaks) if (m >= p.start && m < p.end) v = Math.max(v, p.counts[id] ?? 0);
        demand[r][d * SPD + m / SLOT] = v;
      }
    }
    const applyWindow = (from: number, to: number, roleId: string, people: number) => {
      const r = roleIndex.get(roleId);
      if (r === undefined) return;
      for (let m = Math.max(0, from); m < Math.min(1440, to); m += SLOT) {
        const i = d * SPD + Math.floor(m / SLOT);
        demand[r][i] = Math.max(demand[r][i], people);
      }
    };
    if (op.prepBefore.enabled && op.prepBefore.minutes > 0) {
      applyWindow(span.start - op.prepBefore.minutes, span.start, op.prepBefore.roleId, op.prepBefore.people);
    }
    if (op.closeAfter.enabled && op.closeAfter.minutes > 0) {
      applyWindow(span.end, span.end + op.closeAfter.minutes, op.closeAfter.roleId, op.closeAfter.people);
    }
  }

  const dAll = new Int16Array(NS);
  for (let r = 0; r < R; r++) for (let i = 0; i < NS; i++) dAll[i] += demand[r][i];

  const windowOf = (arr: ArrayLike<number>, d: number): DayWindow | null => {
    let first = -1;
    let last = -1;
    for (let s = 0; s < SPD; s++) {
      if (arr[d * SPD + s] > 0) {
        if (first < 0) first = s;
        last = s;
      }
    }
    return first < 0 ? null : { ws: first * SLOT, we: (last + 1) * SLOT };
  };

  const windows = Array.from({ length: 7 }, (_, d) => windowOf(dAll, d));
  const roleWindows = demand.map((arr) => Array.from({ length: 7 }, (_, d) => windowOf(arr, d)));
  const dayDemandTotal = Array.from({ length: 7 }, (_, d) => {
    let t = 0;
    for (let s = 0; s < SPD; s++) t += dAll[d * SPD + s];
    return t;
  });

  return {
    input,
    J,
    roles,
    R,
    roleIndex,
    demand,
    dAll,
    pooled: roles.map((r) => input.team.canCover && !r.exclusive),
    windows,
    roleWindows,
    fin: resolveFinance(input.finance),
    P: ASSUMPTIONS.shortagePenaltyPerHour * (SLOT / 60) * WPM,
    trims,
    dayDemandTotal,
  };
}

function hasDemand(input: SimInput, roleId: string): boolean {
  if ((input.demand.base[roleId] ?? 0) > 0) return true;
  return input.demand.peaks.some((p) => (p.counts[roleId] ?? 0) > 0);
}

/* ------------------------------------------------------------------ */
/* Trabalhadores                                                       */
/* ------------------------------------------------------------------ */

const round3 = (v: number) => Math.round(v / SLOT) * SLOT;

function openDayCount(ctx: Ctx): number {
  return ctx.windows.filter(Boolean).length;
}

export function lunchFor(ctx: Ctx, work: number): number {
  if (work > 360) return ctx.input.lunch.minutes;
  if (work > 240) return LEGAL.shortBreak;
  return 0;
}

export function buildWorkers(ctx: Ctx): WorkerDef[] {
  const workers: WorkerDef[] = [];
  const nOpen = Math.max(1, openDayCount(ctx));
  const { owner } = ctx.input.team;

  for (const role of ctx.roles) {
    const weeklyH = Math.min(role.hours, ctx.J.hours);
    const days = Math.min(5, nOpen);
    const daily = Math.min(LEGAL.maxDailyTotal, round3((weeklyH * 60) / days));
    for (let k = 0; k < role.count; k++) {
      workers.push({
        id: `${role.id}-${k + 1}`,
        name: `${role.name} ${k + 1}`,
        roleId: role.id,
        kind: 'existing',
        weeklyMin: weeklyH * 60,
        dailyMin: daily,
        days,
        hourly: role.salary / (weeklyH * 5),
        monthlyCost: 0,
        canOT: weeklyH >= 36,
        fixedStart: role.fixedStart,
        fixedDays: null,
        seq: k,
      });
    }
  }

  if (owner.works && ctx.roleIndex.has(owner.roleId)) {
    const fixedDays = owner.days.map((on, d) => on && ctx.windows[d] !== null);
    const nDays = fixedDays.filter(Boolean).length;
    if (nDays > 0 && owner.hoursPerDay > 0) {
      const daily = Math.min(720, round3(owner.hoursPerDay * 60));
      workers.push({
        id: 'owner',
        name: 'Proprietário(a)',
        roleId: owner.roleId,
        kind: 'owner',
        weeklyMin: daily * nDays,
        dailyMin: daily,
        days: nDays,
        hourly: 0,
        monthlyCost: 0,
        canOT: false,
        fixedStart: null,
        fixedDays,
        seq: 99,
      });
    }
  }

  for (const h of ctx.input.forcedHires ?? []) {
    const role = ctx.roles.find((r) => r.id === h.roleId);
    if (role) workers.push({ ...makeHire(ctx, role, h.kind, workers.filter((w) => w.roleId === role.id && w.kind !== 'owner').length, true), forced: true });
  }
  return workers;
}

export type HireKind = 'full' | 'part20' | 'part30';

export function makeHire(ctx: Ctx, role: Role, kind: HireKind, seq: number, forced = false): WorkerDef {
  const nOpen = Math.max(1, openDayCount(ctx));
  const days = Math.min(5, nOpen);
  const hourly = role.salary / ctx.J.divisor;
  const prefix = forced ? 'Simulação' : 'Contratar';
  if (kind === 'full') {
    const weekly = ctx.J.hours * 60;
    return {
      id: `hire-${role.id}-${seq}-${kind}`,
      name: `${role.name} ${seq + 1} (${prefix.toLowerCase()})`,
      roleId: role.id,
      kind: 'hireFull',
      weeklyMin: weekly,
      dailyMin: Math.min(LEGAL.maxDailyTotal, round3(weekly / days)),
      days,
      hourly,
      monthlyCost: role.salary * (1 + ctx.fin.charges) + ctx.fin.benefits,
      canOT: true,
      fixedStart: null,
      fixedDays: null,
      seq,
    };
  }
  const hours = kind === 'part20' ? 20 : 30;
  const salary = (role.salary * hours) / ctx.J.hours;
  return {
    id: `hire-${role.id}-${seq}-${kind}`,
    name: `${role.name} ${seq + 1} (${prefix.toLowerCase()}, ${hours}h)`,
    roleId: role.id,
    kind: 'hirePart',
    weeklyMin: hours * 60,
    dailyMin: round3((hours * 60) / days),
    days,
    hourly,
    monthlyCost: salary * (1 + ctx.fin.charges) + ctx.fin.benefits,
    canOT: false,
    fixedStart: null,
    fixedDays: null,
    seq,
  };
}

/* ------------------------------------------------------------------ */
/* Turnos                                                              */
/* ------------------------------------------------------------------ */

export function shiftEnd(s: Shift): number {
  return s.start + s.work + s.lunch + s.otAfter;
}

export function shiftBegin(s: Shift): number {
  return s.start - s.otBefore;
}

/** Trechos trabalhados do turno, em minutos [início, fim). */
export function segments(s: Shift): [number, number][] {
  const a = shiftBegin(s);
  const b = shiftEnd(s);
  if (!s.lunch) return [[a, b]];
  return [
    [a, s.lunchStart],
    [s.lunchStart + s.lunch, b],
  ];
}

export function otSlotCost(ctx: Ctx, w: WorkerDef, d: number): number {
  const prem = d === 6 ? LEGAL.sundayOvertimePremium : ctx.fin.otPct;
  return otHourCost(ctx, w.hourly, prem) * (SLOT / 60) * WPM;
}

export function otHourCost(ctx: Ctx, hourly: number, premium = ctx.fin.otPct): number {
  return hourly * (1 + premium) * (1 + ASSUMPTIONS.dsrFactor) * (1 + ctx.fin.charges);
}

function applyShift(ctx: Ctx, cov: Int16Array[], r: number, d: number, s: Shift, sign: 1 | -1) {
  const arr = cov[r];
  const base = d * SPD;
  for (const [a, b] of segments(s)) {
    const sa = Math.max(0, Math.floor(a / SLOT));
    const sb = Math.min(SPD, Math.ceil(b / SLOT));
    for (let k = sa; k < sb; k++) arr[base + k] += sign;
  }
  void ctx;
}

/** Custo de um intervalo com a cobertura atual (+ `add` pessoas na função `rAdd`). */
function slotCost(ctx: Ctx, cov: Int16Array[], i: number, rAdd: number, add: number): number {
  let cost = 0;
  let def = 0;
  let sur = 0;
  let covSum = 0;
  for (let r = 0; r < ctx.R; r++) {
    const dm = ctx.demand[r][i];
    const c = cov[r][i] + (r === rAdd ? add : 0);
    covSum += c;
    if (c < dm) {
      if (ctx.pooled[r]) def += dm - c;
      else cost += ctx.P * (dm - c);
    } else if (c > dm) {
      if (ctx.pooled[r]) sur += c - dm;
      if (dm > 0) cost -= EPS_SURPLUS;
    }
  }
  if (def > 0) cost += ctx.P * Math.max(0, def - sur);
  if (ctx.dAll[i] === 0) cost += EPS_IDLE * covSum;
  return cost;
}

/** Somas prefixadas do ganho de adicionar 1 pessoa da função r em cada intervalo do dia d. */
function gainPrefix(ctx: Ctx, cov: Int16Array[], r: number, d: number): Float64Array {
  const pre = new Float64Array(SPD + 1);
  const base = d * SPD;
  for (let s = 0; s < SPD; s++) {
    const i = base + s;
    pre[s + 1] = pre[s] + slotCost(ctx, cov, i, r, 1) - slotCost(ctx, cov, i, r, 0);
  }
  return pre;
}

function rangeFromPrefix(pre: Float64Array, a: number, b: number): number {
  const sa = Math.max(0, Math.min(SPD, Math.floor(a / SLOT)));
  const sb = Math.max(0, Math.min(SPD, Math.ceil(b / SLOT)));
  return sb > sa ? pre[sb] - pre[sa] : 0;
}

function shiftValue(ctx: Ctx, pre: Float64Array, w: WorkerDef, d: number, s: Shift): number {
  let v = 0;
  for (const [a, b] of segments(s)) v += rangeFromPrefix(pre, a, b);
  v += ((s.otBefore + s.otAfter) / SLOT) * otSlotCost(ctx, w, d);
  v += outsidePenalty(ctx, d, s);
  return v;
}

/**
 * Turno que começa antes de a empresa abrir ou termina depois de fechar: a pessoa fica sem
 * o que fazer (ou nem tem como estar lá). Custa bem menos que faltar gente, mas o bastante para
 * o motor preferir turnos mais curtos nesse dia e compensar as horas nos outros.
 */
export function outsideMinutes(ctx: Ctx, d: number, s: Shift): number {
  const win = ctx.windows[d];
  if (!win) return 0;
  return Math.max(0, win.ws - shiftBegin(s)) + Math.max(0, shiftEnd(s) - win.we);
}

function outsidePenalty(ctx: Ctx, d: number, s: Shift): number {
  const m = outsideMinutes(ctx, d, s);
  return m > 0 ? (m / SLOT) * OUTSIDE_FACTOR * ctx.P : 0;
}

export interface SolveOpts {
  reorganize: boolean;
  changeLunch: boolean;
  rotate: boolean;
  overtime: boolean;
  hires: HireKind[];
}

function baselineStart(ctx: Ctx, w: WorkerDef, d: number): number {
  const r = ctx.roleIndex.get(w.roleId)!;
  const win = ctx.roleWindows[r][d] ?? ctx.windows[d];
  return win ? win.ws : 480;
}

function startOptions(ctx: Ctx, w: WorkerDef, d: number, len: number, opts: SolveOpts): number[] {
  const win = ctx.windows[d];
  if (!win) return [];
  const maxStart = 1440 - len;
  const fixed = w.fixedStart ?? (opts.reorganize || w.kind !== 'existing' ? null : baselineStart(ctx, w, d));
  if (fixed != null) return [Math.max(0, Math.min(maxStart, fixed))];
  let lo = Math.min(win.ws, win.we - len);
  let hi = Math.max(win.ws, win.we - len);
  lo = Math.max(0, lo);
  hi = Math.max(lo, Math.min(maxStart, hi));
  const out = [lo];
  for (let m = Math.ceil((lo + 1) / 30) * 30; m < hi; m += 30) out.push(m);
  if (hi > lo) out.push(hi);
  return out;
}

function lunchOptions(ctx: Ctx, w: WorkerDef, start: number, work: number, lunch: number, opts: SolveOpts): number[] {
  if (!lunch) return [start];
  let lo = Math.max(120, work - 360);
  let hi = Math.min(work - 120, 360);
  if (lunch === LEGAL.shortBreak) {
    // A CLT não fixa onde fica a pausa de 15 min (turnos de 4h a 6h): basta não ser
    // na primeira nem na última hora. Assim ela pode sair do horário de pico.
    lo = Math.min(60, Math.floor(work / 2));
    hi = Math.max(lo, work - 60);
  }
  if (hi < lo) hi = lo;
  const { mode, start: lunchAt } = ctx.input.lunch;
  const fixedLunch = !opts.changeLunch && (mode === 'together' || mode === 'groups') && w.kind !== 'owner' && lunch > LEGAL.shortBreak;
  if (fixedLunch) {
    const target = lunchAt + (mode === 'groups' && w.seq % 2 === 1 ? lunch : 0);
    return [start + Math.max(lo, Math.min(hi, target - start))];
  }
  const out: number[] = [];
  const a = start + lo;
  const b = start + hi;
  for (let m = Math.ceil(a / 30) * 30; m <= b; m += 30) out.push(m);
  if (!out.length) out.push(a);
  return out;
}

interface Candidate {
  shift: Shift;
  value: number;
}

function bestShift(
  ctx: Ctx,
  pre: Float64Array,
  w: WorkerDef,
  d: number,
  opts: SolveOpts,
  keepOT: { before: number; after: number },
  refStart: number | null,
  workOverride?: number,
): Candidate | null {
  let work = workOverride ?? w.dailyMin;
  // O proprietário não compensa horas entre dias: num dia curto, trabalha só o que cabe.
  const dayWin = ctx.windows[d];
  if (workOverride == null && w.kind === 'owner' && dayWin) work = Math.max(Math.min(work, fitWork(ctx, dayWin.we - dayWin.ws)), Math.min(work, 60));
  const lunch = lunchFor(ctx, work);
  const len = work + lunch;
  let best: Candidate | null = null;
  const consider = (start: number, l: number, lunchStart: number) => {
    const total = work + l;
    let otBefore = Math.min(keepOT.before, start);
    let otAfter = Math.max(0, Math.min(keepOT.after, 1440 - (start + total)));
    const room = LEGAL.maxDailyTotal - work;
    if (otBefore + otAfter > room) {
      otAfter = Math.max(0, Math.min(otAfter, room));
      otBefore = Math.max(0, Math.min(otBefore, room - otAfter));
    }
    const shift: Shift = { start, work, lunch: l, lunchStart, otBefore, otAfter };
    let value = shiftValue(ctx, pre, w, d, shift);
    if (refStart != null) value += (EPS_CONSISTENCY * Math.abs(start - refStart)) / 30;
    if (!best || value < best.value - 1e-9) best = { shift, value };
  };
  for (const start of startOptions(ctx, w, d, len, opts)) {
    for (const lunchStart of lunchOptions(ctx, w, start, work, lunch, opts)) consider(start, lunch, lunchStart);
  }

  // Turno dividido: o intervalo coincide com o fechamento entre os dois períodos.
  const mc = ctx.input.operation.midClose;
  const closeLen = mc.end - mc.start;
  if (ctx.input.lunch.splitAtClose && mc.enabled && lunch > LEGAL.shortBreak && closeLen > lunch && ctx.windows[d]) {
    const lo = Math.max(120, work - 360);
    const hi = Math.min(work - 120, 360);
    const fixed = w.fixedStart ?? (opts.reorganize || w.kind !== 'existing' ? null : baselineStart(ctx, w, d));
    const starts: number[] = [];
    if (fixed != null) starts.push(fixed);
    else {
      starts.push(mc.start - hi);
      for (let m = Math.ceil((mc.start - hi + 1) / 30) * 30; m < mc.start - lo; m += 30) starts.push(m);
      starts.push(mc.start - lo);
    }
    for (const start of starts) {
      const before = mc.start - start;
      if (before < lo || before > hi || start < 0 || start + work + closeLen > 1440) continue;
      consider(start, closeLen, mc.start);
    }
  }
  return best;
}

function refStartFor(plan: Plan, wi: number, d: number): number | null {
  const starts = plan.shifts[wi].filter((s, k): s is Shift => !!s && k !== d).map((s) => s.start);
  if (!starts.length) return null;
  starts.sort((a, b) => a - b);
  return starts[Math.floor(starts.length / 2)];
}

/* ------------------------------------------------------------------ */
/* Construção e melhoria                                               */
/* ------------------------------------------------------------------ */

export function emptyCov(ctx: Ctx): Int16Array[] {
  return Array.from({ length: ctx.R }, () => new Int16Array(NS));
}

export function coverageOf(ctx: Ctx, plan: Plan): Int16Array[] {
  const cov = emptyCov(ctx);
  plan.workers.forEach((w, wi) => {
    const r = ctx.roleIndex.get(w.roleId);
    if (r === undefined) return;
    plan.shifts[wi].forEach((s, d) => s && applyShift(ctx, cov, r, d, s, 1));
  });
  return cov;
}

function chooseDays(ctx: Ctx, cov: Int16Array[], w: WorkerDef, r: number, opts: SolveOpts): number[] {
  const open = [0, 1, 2, 3, 4, 5, 6].filter((d) => ctx.windows[d] !== null);
  if (w.fixedDays) return open.filter((d) => w.fixedDays![d]);
  const n = Math.min(w.days, open.length);
  if (!opts.rotate) {
    // Sem revezamento: todos folgam nos dias de menor movimento.
    return [...open].sort((a, b) => ctx.dayDemandTotal[b] - ctx.dayDemandTotal[a] || a - b).slice(0, n).sort((a, b) => a - b);
  }
  const scored = open.map((d) => {
    const pre = gainPrefix(ctx, cov, r, d);
    const c = bestShift(ctx, pre, w, d, opts, { before: 0, after: 0 }, null);
    return { d, v: c ? c.value : 0 };
  });
  scored.sort((a, b) => a.v - b.v || a.d - b.d);
  return scored.slice(0, n).map((x) => x.d).sort((a, b) => a - b);
}

function placeWorker(ctx: Ctx, plan: Plan, cov: Int16Array[], wi: number, opts: SolveOpts) {
  const w = plan.workers[wi];
  const r = ctx.roleIndex.get(w.roleId)!;
  const days = chooseDays(ctx, cov, w, r, opts);
  for (const d of days) {
    const pre = gainPrefix(ctx, cov, r, d);
    const c = bestShift(ctx, pre, w, d, opts, { before: 0, after: 0 }, refStartFor(plan, wi, d));
    if (c) {
      plan.shifts[wi][d] = c.shift;
      applyShift(ctx, cov, r, d, c.shift, 1);
    }
  }
}

function improve(ctx: Ctx, plan: Plan, cov: Int16Array[], opts: SolveOpts, only: number | null = null, maxPass = 5) {
  for (let pass = 0; pass < maxPass; pass++) {
    let changed = false;
    for (let wi = 0; wi < plan.workers.length; wi++) {
      if (only !== null && wi !== only) continue;
      const w = plan.workers[wi];
      const r = ctx.roleIndex.get(w.roleId)!;

      // 1. Reposicionar o turno de cada dia.
      for (let d = 0; d < 7; d++) {
        const s = plan.shifts[wi][d];
        if (!s) continue;
        applyShift(ctx, cov, r, d, s, -1);
        const pre = gainPrefix(ctx, cov, r, d);
        const ref = refStartFor(plan, wi, d);
        const cur = shiftValue(ctx, pre, w, d, s) + (ref != null ? (EPS_CONSISTENCY * Math.abs(s.start - ref)) / 30 : 0);
        const c = bestShift(ctx, pre, w, d, opts, { before: s.otBefore, after: s.otAfter }, ref, s.work);
        if (c && c.value < cur - 1e-6) {
          plan.shifts[wi][d] = c.shift;
          changed = true;
        }
        applyShift(ctx, cov, r, d, plan.shifts[wi][d]!, 1);
      }

      // 2. Trocar um dia de trabalho por um dia de folga.
      if (opts.rotate && !w.fixedDays) {
        let best: { from: number; to: number; shift: Shift; gain: number } | null = null;
        const worked = [0, 1, 2, 3, 4, 5, 6].filter((d) => plan.shifts[wi][d]);
        const free = [0, 1, 2, 3, 4, 5, 6].filter((d) => !plan.shifts[wi][d] && ctx.windows[d]);
        if (!free.length) continue;
        const freePre = free.map((d) => ({ d, pre: gainPrefix(ctx, cov, r, d) }));
        const freeCache = new Map<string, Candidate | null>();
        const freeBestFor = (work: number) =>
          freePre.map(({ d, pre }) => {
            const key = `${d}|${work}`;
            if (!freeCache.has(key)) freeCache.set(key, bestShift(ctx, pre, w, d, opts, { before: 0, after: 0 }, refStartFor(plan, wi, d), work));
            return { d, c: freeCache.get(key)! };
          });
        for (const d1 of worked) {
          const s1 = plan.shifts[wi][d1]!;
          applyShift(ctx, cov, r, d1, s1, -1);
          const keepValue = shiftValue(ctx, gainPrefix(ctx, cov, r, d1), w, d1, s1);
          applyShift(ctx, cov, r, d1, s1, 1);
          for (const fb of freeBestFor(s1.work)) {
            if (!fb.c) continue;
            const gain = keepValue - fb.c.value;
            if (gain > 1e-6 && (!best || gain > best.gain)) best = { from: d1, to: fb.d, shift: fb.c.shift, gain };
          }
        }
        if (best) {
          applyShift(ctx, cov, r, best.from, plan.shifts[wi][best.from]!, -1);
          plan.shifts[wi][best.from] = null;
          plan.shifts[wi][best.to] = best.shift;
          applyShift(ctx, cov, r, best.to, best.shift, 1);
          changed = true;
        }
      }

      // 3. Compensação: passar horas de um dia para outro (ex.: sábado curto, semana mais longa).
      if (w.kind !== 'owner' && flexHours(ctx, plan, cov, wi, opts)) changed = true;
      // 4. Trocar um dia por outro de expediente mais curto, compensando as horas nos demais.
      if (w.kind !== 'owner' && opts.rotate && !w.fixedDays && reshapeWeek(ctx, plan, cov, wi, opts)) changed = true;
    }
    if (!changed) break;
  }
  // A busca acima para depois de algumas rodadas; um turno que ainda passa do expediente
  // (ex.: 6h48 de trabalho + 2h de almoço num sábado de 8h) é encaixado agora.
  for (let wi = 0; wi < plan.workers.length; wi++) {
    if (only !== null && wi !== only) continue;
    if (plan.workers[wi].kind === 'owner') continue;
    for (let guard = 0; guard < 7 && fitIntoWindow(ctx, plan, cov, wi, opts); guard++);
  }
}

/**
 * Turno maior que o expediente do dia: diminui o trabalho desse dia até caber (com o intervalo
 * que a nova duração exige) e reparte os minutos que sobraram entre os outros dias da pessoa,
 * sem passar das 10h diárias nem do expediente de cada dia. Mantém as horas da semana.
 */
function fitIntoWindow(ctx: Ctx, plan: Plan, cov: Int16Array[], wi: number, opts: SolveOpts): boolean {
  const w = plan.workers[wi];
  const r = ctx.roleIndex.get(w.roleId)!;
  const worked = [0, 1, 2, 3, 4, 5, 6].filter((d) => plan.shifts[wi][d]);
  for (const a of worked) {
    const sa = plan.shifts[wi][a]!;
    const win = ctx.windows[a];
    if (!win || outsideMinutes(ctx, a, sa) === 0) continue;
    const target = fitWork(ctx, win.we - win.ws);
    if (target >= sa.work || target < MIN_FLEX_WORK) continue;
    let left = sa.work - target;

    // Quanto cada outro dia ainda comporta, dentro do expediente e das 10h.
    const room = worked
      .filter((d) => d !== a)
      .map((d) => {
        const s = plan.shifts[wi][d]!;
        const wd = ctx.windows[d];
        const cap = Math.min(LEGAL.maxDailyTotal - s.otBefore - s.otAfter, wd ? fitWork(ctx, wd.we - wd.ws) : s.work);
        return { d, room: Math.max(0, cap - s.work) };
      })
      .filter((x) => x.room > 0);
    if (room.reduce((acc, x) => acc + x.room, 0) < left) continue;

    // Reparte por igual (em múltiplos de 3 min), começando pelos dias com mais folga.
    room.sort((x, y) => y.room - x.room || x.d - y.d);
    const add = new Map<number, number>();
    for (let k = 0; k < room.length && left > 0; k++) {
      const share = Math.min(room[k].room, Math.ceil(left / (room.length - k) / SLOT) * SLOT, left);
      add.set(room[k].d, share);
      left -= share;
    }
    if (left > 0) continue;

    const changes: [number, Shift][] = [];
    let before = 0;
    let after = 0;
    for (const [d, work] of [[a, target] as const, ...[...add].map(([d, m]) => [d, plan.shifts[wi][d]!.work + m] as const)]) {
      const s = plan.shifts[wi][d]!;
      applyShift(ctx, cov, r, d, s, -1);
      const pre = gainPrefix(ctx, cov, r, d);
      const c = bestShift(ctx, pre, w, d, opts, { before: s.otBefore, after: s.otAfter }, refStartFor(plan, wi, d), work);
      before += shiftValue(ctx, pre, w, d, s);
      applyShift(ctx, cov, r, d, s, 1);
      if (!c) return false;
      after += c.value;
      changes.push([d, c.shift]);
    }
    if (after >= before - 1e-6) continue;
    for (const [d, ns] of changes) {
      applyShift(ctx, cov, r, d, plan.shifts[wi][d]!, -1);
      plan.shifts[wi][d] = ns;
      applyShift(ctx, cov, r, d, ns, 1);
    }
    return true;
  }
  return false;
}

/**
 * Tenta tirar alguns minutos do turno de um dia e somar ao de outro, mantendo as horas da
 * semana. Aceita a melhor troca que reduza o custo (cobertura, horas fora do expediente).
 */
function flexHours(ctx: Ctx, plan: Plan, cov: Int16Array[], wi: number, opts: SolveOpts): boolean {
  const w = plan.workers[wi];
  const r = ctx.roleIndex.get(w.roleId)!;
  const worked = [0, 1, 2, 3, 4, 5, 6].filter((d) => plan.shifts[wi][d]);
  if (worked.length < 2) return false;
  const pre = new Map<number, Float64Array>();
  const cur = new Map<number, number>();
  for (const d of worked) {
    const s = plan.shifts[wi][d]!;
    applyShift(ctx, cov, r, d, s, -1);
    const p = gainPrefix(ctx, cov, r, d);
    pre.set(d, p);
    cur.set(d, shiftValue(ctx, p, w, d, s));
    applyShift(ctx, cov, r, d, s, 1);
  }
  const cache = new Map<string, Candidate | null>();
  const cand = (d: number, work: number) => {
    const key = `${d}|${work}`;
    if (!cache.has(key)) {
      const s = plan.shifts[wi][d]!;
      cache.set(key, bestShift(ctx, pre.get(d)!, w, d, opts, { before: s.otBefore, after: s.otAfter }, refStartFor(plan, wi, d), work));
    }
    return cache.get(key)!;
  };
  let best: { a: number; b: number; sa: Shift; sb: Shift; gain: number } | null = null;
  for (const a of worked) {
    const sa = plan.shifts[wi][a]!;
    for (const b of worked) {
      if (a === b) continue;
      const sb = plan.shifts[wi][b]!;
      for (const delta of FLEX_STEPS) {
        const na = sa.work - delta;
        const nb = sb.work + delta;
        if (na < MIN_FLEX_WORK || nb + sb.otBefore + sb.otAfter > LEGAL.maxDailyTotal) continue;
        const ca = cand(a, na);
        const cb = cand(b, nb);
        if (!ca || !cb) continue;
        const gain = cur.get(a)! + cur.get(b)! - ca.value - cb.value;
        if (gain > 1e-6 && (!best || gain > best.gain)) best = { a, b, sa: ca.shift, sb: cb.shift, gain };
      }
    }
  }
  if (!best) return false;
  for (const [d, ns] of [
    [best.a, best.sa],
    [best.b, best.sb],
  ] as const) {
    applyShift(ctx, cov, r, d, plan.shifts[wi][d]!, -1);
    plan.shifts[wi][d] = ns;
    applyShift(ctx, cov, r, d, ns, 1);
  }
  return true;
}

/** Maior jornada (múltipla de 3 min) que, com o intervalo obrigatório, cabe em `len` minutos. */
function fitWork(ctx: Ctx, len: number): number {
  let work = Math.floor(len / SLOT) * SLOT;
  while (work > 0 && work + lunchFor(ctx, work) > len) work -= SLOT;
  return work;
}

/**
 * Reorganiza os dias da pessoa mantendo as horas da semana:
 * - troca um dia por outro de expediente mais curto (ex.: sábado até as 14h), com o turno novo
 *   cabendo no horário e o resto somado aos outros dias;
 * - acrescenta um dia curto (semana de 6 dias, como 8h de segunda a sexta e 4h no sábado),
 *   tirando as horas dos outros dias;
 * - tira um dia, somando as horas dele aos outros.
 */
function reshapeWeek(ctx: Ctx, plan: Plan, cov: Int16Array[], wi: number, opts: SolveOpts): boolean {
  const w = plan.workers[wi];
  const r = ctx.roleIndex.get(w.roleId)!;
  const worked = [0, 1, 2, 3, 4, 5, 6].filter((d) => plan.shifts[wi][d]);
  const free = [0, 1, 2, 3, 4, 5, 6].filter((d) => !plan.shifts[wi][d] && ctx.windows[d]);
  if (!worked.length) return false;
  const pre = new Map<number, Float64Array>();
  const cur = new Map<number, number>();
  for (const d of worked) {
    const s = plan.shifts[wi][d]!;
    applyShift(ctx, cov, r, d, s, -1);
    const p = gainPrefix(ctx, cov, r, d);
    pre.set(d, p);
    cur.set(d, shiftValue(ctx, p, w, d, s));
    applyShift(ctx, cov, r, d, s, 1);
  }
  for (const f of free) pre.set(f, gainPrefix(ctx, cov, r, f));
  const cache = new Map<string, Candidate | null>();
  const cand = (d: number, work: number) => {
    const key = `${d}|${work}`;
    if (!cache.has(key)) {
      const s = plan.shifts[wi][d];
      cache.set(key, bestShift(ctx, pre.get(d)!, w, d, opts, { before: s?.otBefore ?? 0, after: s?.otAfter ?? 0 }, refStartFor(plan, wi, d), work));
    }
    return cache.get(key)!;
  };

  let best: { changes: [number, Shift | null][]; gain: number } | null = null;
  /** Avalia: sai o dia `drop` (ou nenhum), entra `add` com `addWork` (ou nenhum); a diferença vai para os demais. */
  const tryMove = (drop: number | null, add: number | null, addWork: number) => {
    const others = worked.filter((d) => d !== drop);
    if (!others.length && add === null) return;
    let delta = (drop !== null ? plan.shifts[wi][drop]!.work : 0) - addWork;
    const k = others.length;
    const changes: [number, Shift | null][] = [];
    let before = drop !== null ? cur.get(drop)! : 0;
    let after = 0;
    if (drop !== null) changes.push([drop, null]);
    if (add !== null) {
      const c = cand(add, addWork);
      if (!c) return;
      after += c.value;
      changes.push([add, c.shift]);
    }
    if (delta !== 0) {
      if (!k) return;
      const per = Math.trunc(delta / k / SLOT) * SLOT;
      let rest = delta - per * k;
      for (const d of others) {
        const s = plan.shifts[wi][d]!;
        const nw = s.work + per + rest;
        rest = 0;
        if (nw < MIN_FLEX_WORK || nw + s.otBefore + s.otAfter > LEGAL.maxDailyTotal) return;
        const c = cand(d, nw);
        if (!c) return;
        before += cur.get(d)!;
        after += c.value;
        changes.push([d, c.shift]);
      }
    }
    void delta;
    const gain = before - after;
    if (gain > 1e-6 && (!best || gain > best.gain)) best = { changes, gain };
  };

  for (const f of free) {
    const win = ctx.windows[f]!;
    // Turno que cabe no expediente do dia, sem passar das 10h diárias (art. 59, §2º, CLT).
    const fit = Math.min(fitWork(ctx, win.we - win.ws), LEGAL.maxDailyTotal);
    if (fit < MIN_FLEX_WORK) continue;
    // Troca encaixada: só quando o turno inteiro não cabe no dia livre (a troca comum cobre o resto).
    for (const d1 of worked) {
      const s1 = plan.shifts[wi][d1]!;
      if (s1.work + lunchFor(ctx, s1.work) > win.we - win.ws) tryMove(d1, f, fit);
    }
    // Sexto dia (ou menos dias, se a pessoa trabalha poucos): um turno curto neste dia.
    if (worked.length < Math.min(MAX_WORK_DAYS, w.maxDays ?? MAX_WORK_DAYS)) {
      for (const wf of new Set([MIN_FLEX_WORK, Math.min(fit, 300), fit])) if (wf >= MIN_FLEX_WORK) tryMove(null, f, wf);
    }
  }
  // Tirar um dia (desfaz um sexto dia que deixou de compensar).
  if (worked.length > 1) for (const d1 of worked) tryMove(d1, null, 0);

  const pick = best as { changes: [number, Shift | null][]; gain: number } | null;
  if (!pick) return false;
  for (const [d, ns] of pick.changes) {
    const old = plan.shifts[wi][d];
    if (old) applyShift(ctx, cov, r, d, old, -1);
    plan.shifts[wi][d] = ns;
    if (ns) applyShift(ctx, cov, r, d, ns, 1);
  }
  return true;
}

function addOvertime(ctx: Ctx, plan: Plan, cov: Int16Array[]) {
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let wi = 0; wi < plan.workers.length; wi++) {
      const w = plan.workers[wi];
      if (!w.canOT) continue;
      const r = ctx.roleIndex.get(w.roleId)!;
      for (let d = 0; d < 7; d++) {
        for (;;) {
          const s = plan.shifts[wi][d];
          if (!s) break;
          const ot = s.otBefore + s.otAfter;
          if (ot + 30 > LEGAL.maxOvertimeDay || s.work + ot + 30 > LEGAL.maxDailyTotal) break;
          const pre = gainPrefix(ctx, cov, r, d);
          const chunk = (30 / SLOT) * otSlotCost(ctx, w, d);
          const b0 = shiftBegin(s);
          const e0 = shiftEnd(s);
          const before = b0 - 30 >= 0 ? rangeFromPrefix(pre, b0 - 30, b0) + chunk : Infinity;
          const after = e0 + 30 <= 1440 ? rangeFromPrefix(pre, e0, e0 + 30) + chunk : Infinity;
          const v = Math.min(before, after);
          if (!(v < -1e-6)) break;
          applyShift(ctx, cov, r, d, s, -1);
          const ns = before <= after ? { ...s, otBefore: s.otBefore + 30 } : { ...s, otAfter: s.otAfter + 30 };
          plan.shifts[wi][d] = ns;
          applyShift(ctx, cov, r, d, ns, 1);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
}

function reduceOvertime(ctx: Ctx, plan: Plan, cov: Int16Array[]) {
  for (let wi = 0; wi < plan.workers.length; wi++) {
    const w = plan.workers[wi];
    const r = ctx.roleIndex.get(w.roleId);
    if (r === undefined) continue;
    for (let d = 0; d < 7; d++) {
      for (;;) {
        const s = plan.shifts[wi][d];
        if (!s || s.otBefore + s.otAfter === 0) break;
        applyShift(ctx, cov, r, d, s, -1);
        const pre = gainPrefix(ctx, cov, r, d);
        const cur = shiftValue(ctx, pre, w, d, s);
        const opts: Shift[] = [];
        if (s.otBefore) opts.push({ ...s, otBefore: s.otBefore - 30 });
        if (s.otAfter) opts.push({ ...s, otAfter: s.otAfter - 30 });
        let best: Shift | null = null;
        let bestV = cur - 1e-6;
        for (const o of opts) {
          const v = shiftValue(ctx, pre, w, d, o);
          if (v < bestV) {
            bestV = v;
            best = o;
          }
        }
        plan.shifts[wi][d] = best ?? s;
        applyShift(ctx, cov, r, d, plan.shifts[wi][d]!, 1);
        if (!best) break;
      }
    }
  }
}

export function objective(ctx: Ctx, plan: Plan, cov: Int16Array[]): number {
  let total = 0;
  for (let i = 0; i < NS; i++) total += slotCost(ctx, cov, i, -1, 0);
  plan.workers.forEach((w, wi) => {
    total += w.monthlyCost;
    plan.shifts[wi].forEach((s, d) => {
      if (s) total += ((s.otBefore + s.otAfter) / SLOT) * otSlotCost(ctx, w, d) + outsidePenalty(ctx, d, s);
    });
  });
  return total;
}

export function clonePlan(p: Plan): Plan {
  return {
    workers: p.workers.map((w) => ({ ...w })),
    shifts: p.shifts.map((row) => row.map((s) => (s ? { ...s } : null))),
    trims: p.trims.map((t) => ({ ...t })),
  };
}

function cloneCov(cov: Int16Array[]): Int16Array[] {
  return cov.map((a) => a.slice());
}

function hireLoop(ctx: Ctx, plan: Plan, cov: Int16Array[], opts: SolveOpts): { plan: Plan; cov: Int16Array[] } {
  let cur = objective(ctx, plan, cov);
  const rolesWithDemand = ctx.roles.filter((_, r) => ctx.demand[r].some((v) => v > 0));
  for (let k = 0; k < 20; k++) {
    let best: { plan: Plan; cov: Int16Array[]; obj: number } | null = null;
    for (const role of rolesWithDemand) {
      for (const kind of opts.hires) {
        const tp = clonePlan(plan);
        const tc = cloneCov(cov);
        const seq = tp.workers.filter((w) => w.roleId === role.id && w.kind !== 'owner').length;
        tp.workers.push(makeHire(ctx, role, kind, seq));
        tp.shifts.push(Array(7).fill(null));
        const wi = tp.workers.length - 1;
        placeWorker(ctx, tp, tc, wi, opts);
        improve(ctx, tp, tc, opts, wi, 2);
        if (opts.overtime) reduceOvertime(ctx, tp, tc);
        const obj = objective(ctx, tp, tc);
        if (!best || obj < best.obj) best = { plan: tp, cov: tc, obj };
      }
    }
    if (!best || best.obj >= cur - 1) break;
    plan = best.plan;
    cov = best.cov;
    improve(ctx, plan, cov, opts, null, 3);
    if (opts.overtime) {
      reduceOvertime(ctx, plan, cov);
      addOvertime(ctx, plan, cov);
    }
    cur = objective(ctx, plan, cov);
  }
  return { plan, cov };
}

function hireKindOf(w: WorkerDef): HireKind {
  if (w.kind === 'hireFull') return 'full';
  return w.weeklyMin <= 20 * 60 ? 'part20' : 'part30';
}

const isFreeHire = (w: WorkerDef) => (w.kind === 'hireFull' || w.kind === 'hirePart') && !w.forced;

/** Renumera as contratações de cada função depois de uma remoção (Caixa 2, Caixa 3...). */
function renumberHires(ctx: Ctx, plan: Plan) {
  const seen = new Map<string, number>();
  plan.workers.forEach((w, wi) => {
    if (w.kind === 'owner') return;
    const seq = seen.get(w.roleId) ?? 0;
    seen.set(w.roleId, seq + 1);
    if (isFreeHire(w) && w.seq !== seq) {
      plan.workers[wi] = makeHire(ctx, ctx.roles[ctx.roleIndex.get(w.roleId)!], hireKindOf(w), seq);
    }
  });
}

/**
 * A busca de contratações é gulosa: escolhe uma pessoa por vez e pode parar numa combinação
 * mais cara do que precisa (duas de 30h quando 30h + 20h bastariam). Aqui cada contratação é
 * retirada ou trocada por uma mais barata, e a troca fica só se o custo total cair.
 */
function trimHires(ctx: Ctx, plan: Plan, cov: Int16Array[], opts: SolveOpts): { plan: Plan; cov: Int16Array[] } {
  let cur = objective(ctx, plan, cov);
  for (let round = 0; round < 6; round++) {
    let best: { plan: Plan; cov: Int16Array[]; obj: number } | null = null;
    for (let wi = 0; wi < plan.workers.length; wi++) {
      const w = plan.workers[wi];
      if (!isFreeHire(w)) continue;
      const role = ctx.roles[ctx.roleIndex.get(w.roleId)!];
      const options: (HireKind | null)[] = [null, ...opts.hires.filter((k) => k !== hireKindOf(w))];
      for (const k of options) {
        const tp = clonePlan(plan);
        if (k === null) {
          tp.workers.splice(wi, 1);
          tp.shifts.splice(wi, 1);
        } else {
          const nw = makeHire(ctx, role, k, w.seq);
          if (nw.monthlyCost >= w.monthlyCost - 1) continue;
          tp.workers[wi] = nw;
          tp.shifts[wi] = Array(7).fill(null);
        }
        const tc = coverageOf(ctx, tp);
        if (k !== null) placeWorker(ctx, tp, tc, wi, opts);
        improve(ctx, tp, tc, opts, null, 2);
        if (opts.overtime) {
          reduceOvertime(ctx, tp, tc);
          addOvertime(ctx, tp, tc);
        }
        const obj = objective(ctx, tp, tc);
        if (!best || obj < best.obj) best = { plan: tp, cov: tc, obj };
      }
    }
    if (!best || best.obj >= cur - 1) break;
    plan = best.plan;
    cov = best.cov;
    cur = best.obj;
  }
  renumberHires(ctx, plan);
  return { plan, cov };
}

/**
 * Tira `n` dias de trabalho de uma pessoa na semana (semana com feriado). Primeiro os dias de
 * `prefer` (o próprio feriado), depois os turnos que menos fazem falta na cobertura.
 */
export function dropDays(ctx: Ctx, plan: Plan, wi: number, n: number, prefer: number[], allowed?: number[]): number[] {
  const cov = coverageOf(ctx, plan);
  const w = plan.workers[wi];
  const r = ctx.roleIndex.get(w.roleId);
  const dropped: number[] = [];
  if (r === undefined) return dropped;
  for (let k = 0; k < n; k++) {
    const all = [0, 1, 2, 3, 4, 5, 6].filter((d) => plan.shifts[wi][d]);
    if (all.length <= 1) return dropped;
    // `allowed`: só esses dias podem virar folga (ex.: a folga do feriado tem de vir depois dele).
    const worked = allowed ? all.filter((d) => allowed.includes(d)) : all;
    if (!worked.length) return dropped;
    let pick = worked.find((d) => prefer.includes(d));
    if (pick === undefined) {
      let bestLoss = Infinity;
      for (const d of worked) {
        const s = plan.shifts[wi][d]!;
        applyShift(ctx, cov, r, d, s, -1);
        // Quanto o turno reduz o custo: quanto menos negativo, menos ele faz falta.
        const loss = -shiftValue(ctx, gainPrefix(ctx, cov, r, d), w, d, s);
        applyShift(ctx, cov, r, d, s, 1);
        if (loss < bestLoss) {
          bestLoss = loss;
          pick = d;
        }
      }
    }
    applyShift(ctx, cov, r, pick!, plan.shifts[wi][pick!]!, -1);
    plan.shifts[wi][pick!] = null;
    dropped.push(pick!);
  }
  return dropped;
}

/** Quanto a cobertura perde se a pessoa não trabalhar nesse dia (0 se ela já não trabalha). */
export function dayLoss(ctx: Ctx, plan: Plan, wi: number, d: number): number {
  const s = plan.shifts[wi][d];
  const r = ctx.roleIndex.get(plan.workers[wi].roleId);
  if (!s || r === undefined) return 0;
  const cov = coverageOf(ctx, plan);
  applyShift(ctx, cov, r, d, s, -1);
  return -shiftValue(ctx, gainPrefix(ctx, cov, r, d), plan.workers[wi], d, s);
}

/** Custo da escala da semana (falta de gente, extras, contratações): menor é melhor. */
export function planObjective(ctx: Ctx, plan: Plan): number {
  return objective(ctx, plan, coverageOf(ctx, plan));
}

/**
 * Devolve um dia de trabalho a uma pessoa (ex.: a folga do feriado foi para a semana seguinte):
 * um turno de `work` minutos no melhor dia livre fora de `exclude`. Os dias dela ficam travados.
 */
export function restoreDay(ctx: Ctx, plan: Plan, wi: number, work: number, opts: SolveOpts, exclude: number[] = []): Plan {
  const p = clonePlan(plan);
  const cov = coverageOf(ctx, p);
  const w = p.workers[wi];
  const r = ctx.roleIndex.get(w.roleId)!;
  let best: { d: number; c: Candidate } | null = null;
  for (let d = 0; d < 7; d++) {
    if (exclude.includes(d) || p.shifts[wi][d] || !ctx.windows[d]) continue;
    const c = bestShift(ctx, gainPrefix(ctx, cov, r, d), w, d, opts, { before: 0, after: 0 }, refStartFor(p, wi, d), fitWork(ctx, Math.min(work, ctx.windows[d]!.we - ctx.windows[d]!.ws)));
    if (c && (!best || c.value < best.c.value)) best = { d, c };
  }
  if (!best) return p;
  p.shifts[wi][best.d] = best.c.shift;
  applyShift(ctx, cov, r, best.d, best.c.shift, 1);
  const days = p.shifts[wi].filter(Boolean).length;
  p.workers[wi] = { ...w, days, maxDays: days, weeklyMin: w.weeklyMin + best.c.shift.work, fixedDays: p.shifts[wi].map(Boolean) };
  improve(ctx, p, cov, opts, null, 3);
  if (opts.overtime) {
    reduceOvertime(ctx, p, cov);
    addOvertime(ctx, p, cov);
  }
  return p;
}

/**
 * Dá folga a uma pessoa num dia (por exemplo, o domingo que a lei exige) e leva o turno dela
 * para o melhor dia livre da semana. Os outros se reorganizam para cobrir o dia.
 */
export function forceDayOff(ctx: Ctx, plan: Plan, wi: number, d: number, opts: SolveOpts): Plan {
  const p = clonePlan(plan);
  const s = p.shifts[wi][d];
  if (!s) return p;
  const cov = coverageOf(ctx, p);
  const w = p.workers[wi];
  const r = ctx.roleIndex.get(w.roleId)!;
  applyShift(ctx, cov, r, d, s, -1);
  p.shifts[wi][d] = null;
  let best: { d: number; c: Candidate } | null = null;
  for (let d2 = 0; d2 < 7; d2++) {
    if (d2 === d || p.shifts[wi][d2] || !ctx.windows[d2]) continue;
    const c = bestShift(ctx, gainPrefix(ctx, cov, r, d2), w, d2, opts, { before: 0, after: 0 }, refStartFor(p, wi, d2), s.work);
    if (c && (!best || c.value < best.c.value)) best = { d: d2, c };
  }
  if (best) {
    p.shifts[wi][best.d] = best.c.shift;
    applyShift(ctx, cov, r, best.d, best.c.shift, 1);
  }
  // Trava os dias dessa pessoa nesta semana para a folga não voltar para outro lugar.
  p.workers[wi] = { ...w, fixedDays: p.shifts[wi].map(Boolean) };
  improve(ctx, p, cov, opts, null, 3);
  if (opts.overtime) {
    reduceOvertime(ctx, p, cov);
    addOvertime(ctx, p, cov);
  }
  return p;
}

const MAX_KICK_TRIALS = 200;

function shortageSlots(ctx: Ctx, cov: Int16Array[]): Uint8Array {
  const out = new Uint8Array(NS);
  for (let i = 0; i < NS; i++) {
    if (!ctx.dAll[i]) continue;
    let excl = 0;
    let def = 0;
    let sur = 0;
    for (let r = 0; r < ctx.R; r++) {
      const dm = ctx.demand[r][i];
      const c = cov[r][i];
      if (c < dm) {
        if (ctx.pooled[r]) def += dm - c;
        else excl += dm - c;
      } else if (ctx.pooled[r]) sur += c - dm;
    }
    if (excl + Math.max(0, def - sur) > 0) out[i] = 1;
  }
  return out;
}

/**
 * Busca local presa em ótimo local (ex.: dois almoços que só melhoram se mudarem juntos).
 * Força a mudança de um turno perto de cada falta e deixa os demais se reajustarem;
 * fica com o resultado apenas se o custo total cair.
 */
function kick(ctx: Ctx, plan: Plan, cov: Int16Array[], opts: SolveOpts, budget = MAX_KICK_TRIALS): { plan: Plan; cov: Int16Array[] } {
  let trials = 0;
  for (let round = 0; round < 6; round++) {
    const short = shortageSlots(ctx, cov);
    let any = false;
    for (let i = 0; i < NS; i++) if (short[i]) { any = true; break; }
    if (!any) break;
    let accepted = false;
    outer: for (let wi = 0; wi < plan.workers.length; wi++) {
      const w = plan.workers[wi];
      const r = ctx.roleIndex.get(w.roleId)!;
      for (let d = 0; d < 7; d++) {
        const s = plan.shifts[wi][d];
        if (!s) continue;
        const near = (a: number, b: number) => {
          for (let m = Math.max(0, a); m < Math.min(1440, b); m += SLOT) if (short[d * SPD + m / SLOT]) return true;
          return false;
        };
        const alts: Shift[] = [];
        const regularLunch = s.lunch > 0 && s.lunch === lunchFor(ctx, s.work);
        if (regularLunch && near(s.lunchStart - 60, s.lunchStart + s.lunch + 60)) {
          for (const ls of lunchOptions(ctx, w, s.start, s.work, s.lunch, opts)) if (ls !== s.lunchStart) alts.push({ ...s, lunchStart: ls });
        }
        if (near(0, 1440)) {
          // Testa qualquer entrada possível neste dia (mantendo a posição relativa do almoço).
          const len = s.work + s.lunch;
          const starts = startOptions(ctx, w, d, len, opts).sort((a, b) => Math.abs(a - s.start) - Math.abs(b - s.start));
          for (const ns of starts.slice(0, 9)) {
            if (ns === s.start) continue;
            if (ns - s.otBefore < 0 || ns + len + s.otAfter > 1440) continue;
            alts.push({ ...s, start: ns, lunchStart: s.lunchStart + (ns - s.start) });
          }
        }
        const before = dayObjective(ctx, plan, cov, d);
        for (const alt of alts) {
          if (++trials > budget) break outer;
          const tp = clonePlan(plan);
          const tc = cloneCov(cov);
          applyShift(ctx, tc, r, d, s, -1);
          tp.shifts[wi][d] = alt;
          applyShift(ctx, tc, r, d, alt, 1);
          improveDayExcept(ctx, tp, tc, opts, wi, d);
          if (dayObjective(ctx, tp, tc, d) < before - 1) {
            plan = tp;
            cov = tc;
            accepted = true;
            break outer;
          }
        }
      }
    }
    if (!accepted) break;
  }
  return { plan, cov };
}

function dayObjective(ctx: Ctx, plan: Plan, cov: Int16Array[], d: number): number {
  let total = 0;
  for (let s = 0; s < SPD; s++) total += slotCost(ctx, cov, d * SPD + s, -1, 0);
  plan.workers.forEach((w, wi) => {
    const s = plan.shifts[wi][d];
    if (s) total += ((s.otBefore + s.otAfter) / SLOT) * otSlotCost(ctx, w, d) + outsidePenalty(ctx, d, s);
  });
  return total;
}

/** Duas passadas de melhoria nos turnos do dia d, exceto o turno que acabou de ser forçado. */
function improveDayExcept(ctx: Ctx, plan: Plan, cov: Int16Array[], opts: SolveOpts, wiFixed: number, d: number) {
  for (let pass = 0; pass < 2; pass++)
  for (let wi = 0; wi < plan.workers.length; wi++) {
    const w = plan.workers[wi];
    const r = ctx.roleIndex.get(w.roleId)!;
    {
      if (wi === wiFixed) continue;
      const s = plan.shifts[wi][d];
      if (!s) continue;
      applyShift(ctx, cov, r, d, s, -1);
      const pre = gainPrefix(ctx, cov, r, d);
      const cur = shiftValue(ctx, pre, w, d, s);
      const c = bestShift(ctx, pre, w, d, opts, { before: s.otBefore, after: s.otAfter }, null, s.work);
      if (c && c.value < cur - 1e-6) plan.shifts[wi][d] = c.shift;
      applyShift(ctx, cov, r, d, plan.shifts[wi][d]!, 1);
    }
  }
}

/** Constrói a escala base (sem horas extras e sem contratações). */
export function constructPlan(ctx: Ctx, opts: SolveOpts): Plan {
  const workers = buildWorkers(ctx);
  const rigid = (w: WorkerDef) => Number(w.fixedStart != null || !!w.fixedDays);
  const idx = workers.map((_, i) => i);
  // Algumas ordens de montagem diferentes; fica a de menor custo depois da busca local.
  const orders = [
    [...idx].sort((a, b) => rigid(workers[b]) - rigid(workers[a])),
    [...idx].reverse().sort((a, b) => rigid(workers[b]) - rigid(workers[a])),
    [...idx].sort((a, b) => workers[a].dailyMin - workers[b].dailyMin),
  ];
  let best: { plan: Plan; obj: number } | null = null;
  const seen = new Set<string>();
  for (const order of orders) {
    const key = order.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    let plan: Plan = { workers: workers.map((w) => ({ ...w })), shifts: workers.map(() => Array(7).fill(null)), trims: ctx.trims.map((t) => ({ ...t })) };
    let cov = emptyCov(ctx);
    for (const i of order) placeWorker(ctx, plan, cov, i, opts);
    improve(ctx, plan, cov, opts);
    ({ plan, cov } = kick(ctx, plan, cov, opts));
    const obj = objective(ctx, plan, cov);
    if (!best || obj < best.obj - 1e-6) best = { plan, obj };
  }
  return best!.plan;
}

export function solve(ctx: Ctx, opts: SolveOpts, start?: Plan): Plan {
  let plan = start ? rebase(ctx, start) : constructPlan(ctx, opts);
  let cov = coverageOf(ctx, plan);
  if (start) improve(ctx, plan, cov, opts);
  if (opts.overtime) {
    addOvertime(ctx, plan, cov);
    improve(ctx, plan, cov, opts, null, 2);
    addOvertime(ctx, plan, cov);
  }
  if (opts.hires.length) {
    let res = hireLoop(ctx, plan, cov, opts);
    if (res.plan.workers.some(isFreeHire)) res = trimHires(ctx, res.plan, res.cov, opts);
    plan = res.plan;
    cov = res.cov;
  }
  if (opts.overtime) reduceOvertime(ctx, plan, cov);
  if (start) {
    ({ plan, cov } = kick(ctx, plan, cov, opts, 60));
    if (opts.overtime) reduceOvertime(ctx, plan, cov);
  }
  return plan;
}

/** Ajusta uma escala existente ao contexto (por exemplo, depois de mudar o horário de funcionamento). */
function rebase(ctx: Ctx, p: Plan): Plan {
  const plan = clonePlan(p);
  plan.trims = ctx.trims.map((t) => ({ ...t }));
  plan.workers.forEach((w, wi) => {
    for (let d = 0; d < 7; d++) {
      if (plan.shifts[wi][d] && !ctx.windows[d]) plan.shifts[wi][d] = null;
    }
    void w;
  });
  return plan;
}

/* ------------------------------------------------------------------ */
/* Avaliação                                                           */
/* ------------------------------------------------------------------ */

export interface HourCell {
  demand: number;
  staff: number;
  short: number;
}

export interface Evaluation {
  metrics: Metrics;
  cov: Int16Array[];
  /** [dia][hora] médias por intervalo. */
  hours: HourCell[][];
  /** Falta por intervalo (pessoas). */
  short: Float32Array;
}

function nightMinutes(s: Shift): number {
  let n = 0;
  for (const [a, b] of segments(s)) {
    n += Math.max(0, Math.min(b, LEGAL.nightEnd) - Math.max(a, 0));
    n += Math.max(0, Math.min(b, 1440) - Math.max(a, LEGAL.nightStart));
  }
  return n;
}

export function evaluate(ctx: Ctx, plan: Plan): Evaluation {
  const cov = coverageOf(ctx, plan);
  const lunchCov = new Int16Array(NS);
  plan.workers.forEach((_, wi) =>
    plan.shifts[wi].forEach((s, d) => {
      if (!s || !s.lunch) return;
      for (let m = s.lunchStart; m < s.lunchStart + s.lunch; m += SLOT) lunchCov[d * SPD + m / SLOT]++;
    }),
  );

  const short = new Float32Array(NS);
  let demandSlots = 0;
  let shortSlots = 0;
  let surplusSlots = 0;
  let idleSlots = 0;
  let lunchConflict = 0;
  let cross = 0;
  for (let i = 0; i < NS; i++) {
    let excl = 0;
    let def = 0;
    let sur = 0;
    let covSum = 0;
    for (let r = 0; r < ctx.R; r++) {
      const dm = ctx.demand[r][i];
      const c = cov[r][i];
      covSum += c;
      demandSlots += dm;
      if (c < dm) {
        if (ctx.pooled[r]) def += dm - c;
        else excl += dm - c;
      } else if (c > dm) {
        if (ctx.pooled[r]) sur += c - dm;
        else if (ctx.dAll[i] > 0) surplusSlots += c - dm;
      }
    }
    const usedCross = Math.min(def, sur);
    cross += usedCross;
    const sh = excl + def - usedCross;
    short[i] = sh;
    shortSlots += sh;
    if (ctx.dAll[i] > 0) surplusSlots += sur - usedCross;
    else idleSlots += covSum;
    if (sh > 0 && lunchCov[i] > 0) lunchConflict += Math.min(sh, lunchCov[i]);
  }

  let otMin = 0;
  let otCost = 0;
  let nightMin = 0;
  let nightCost = 0;
  let paidMin = 0;
  const otWorkers = new Set<number>();
  plan.workers.forEach((w, wi) =>
    plan.shifts[wi].forEach((s, d) => {
      if (!s) return;
      const ot = s.otBefore + s.otAfter;
      paidMin += s.work + ot;
      if (ot) {
        otMin += ot;
        otWorkers.add(wi);
        otCost += (ot / SLOT) * otSlotCost(ctx, w, d);
      }
      const nm = nightMinutes(s);
      nightMin += nm;
      nightCost += (nm / 60) * w.hourly * ((60 / LEGAL.nightHourMinutes) * (1 + LEGAL.nightPremium) - 1) * (1 + ctx.fin.charges) * WPM;
    }),
  );

  const hours: HourCell[][] = Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 24 }, (_, h) => {
      let dm = 0;
      let st = 0;
      let sh = 0;
      const per = 60 / SLOT;
      for (let k = 0; k < per; k++) {
        const i = d * SPD + h * per + k;
        dm += ctx.dAll[i];
        // Funções exclusivas sem necessidade naquele horário (ex.: gerente) não contam como sobra.
        for (let r = 0; r < ctx.R; r++) if (ctx.demand[r][i] > 0 || ctx.pooled[r]) st += cov[r][i];
        sh += short[i];
      }
      return { demand: dm / per, staff: st / per, short: sh / per };
    }),
  );

  const hiresFull = plan.workers.filter((w) => w.kind === 'hireFull').length;
  const hiresPart = plan.workers.filter((w) => w.kind === 'hirePart').length;
  const toH = (slots: number) => (slots * SLOT) / 60;
  const trimmedMinutesWeek = plan.trims.reduce((a, t, d) => a + (ctx.input.operation.days[d].open ? t.open + t.close : 0), 0);

  return {
    cov,
    hours,
    short,
    metrics: {
      coverage: demandSlots ? 1 - shortSlots / demandSlots : 1,
      demandHoursWeek: toH(demandSlots),
      shortageHoursWeek: toH(shortSlots),
      overtimeHoursWeek: otMin / 60,
      otWorkers: otWorkers.size,
      hiresFull,
      hiresPart,
      hireCost: plan.workers.reduce((a, w) => a + w.monthlyCost, 0),
      otCost,
      nightCost,
      nightHoursWeek: nightMin / 60,
      idleHoursWeek: toH(idleSlots),
      surplusHoursWeek: toH(surplusSlots),
      lunchConflictHoursWeek: toH(lunchConflict),
      crossCoverHoursWeek: toH(cross),
      paidHoursWeek: paidMin / 60,
      trimmedMinutesWeek,
      lostRevenue: null,
      lostMargin: null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Estratégias                                                         */
/* ------------------------------------------------------------------ */

export const STRATEGY_ORDER: StrategyId[] = ['reorg', 'overtime', 'partTime', 'fullTime', 'hours', 'hybrid'];

/**
 * Faturamento estimado de um dia da semana, a partir do faturamento mensal:
 * mês ÷ semanas do mês dá a semana, repartida entre os dias abertos conforme o movimento de cada um.
 */
export function dayRevenue(ctx: Ctx, d: number): number | null {
  const monthly = ctx.input.finance.monthlyRevenue;
  if (monthly == null) return null;
  const week = monthly / WPM;
  const total = ctx.dayDemandTotal.reduce((a, b) => a + b, 0);
  if (total > 0) return (week * ctx.dayDemandTotal[d]) / total;
  const open = ctx.input.operation.days.filter((x) => x.open).length;
  return open && ctx.input.operation.days[d].open ? week / open : 0;
}

/** Receita perdida por semana quando o horário é encurtado. */
export function lostRevenueWeek(input: SimInput, trims: Trim[], base: Ctx): number | null {
  const f = input.finance;
  let total = 0;
  for (let d = 0; d < 7; d++) {
    const day = input.operation.days[d];
    if (!day.open) continue;
    const t = trims[d];
    if (!t.open && !t.close) continue;
    const share = (from: number, to: number) => {
      let part = 0;
      for (let m = from; m < to; m += SLOT) part += base.dAll[d * SPD + m / SLOT];
      return base.dayDemandTotal[d] ? part / base.dayDemandTotal[d] : 0;
    };
    if (t.close) {
      if (f.lastHourSales != null) total += (f.lastHourSales / 60) * t.close;
      else if (f.monthlyRevenue != null) total += dayRevenue(base, d)! * share(day.end - t.close, day.end);
      else return null;
    }
    if (t.open) {
      if (f.firstHourSales != null) total += (f.firstHourSales / 60) * t.open;
      else if (f.monthlyRevenue != null) total += dayRevenue(base, d)! * share(day.start, day.start + t.open);
      else return null;
    }
  }
  return total;
}

function edgeShortage(ev: Evaluation, input: SimInput, d: number, trims: Trim[]): { open: boolean; close: boolean } {
  const span = openSpan(input, d, trims);
  if (!span) return { open: false, close: false };
  const sum = (a: number, b: number) => {
    let s = 0;
    for (let m = a; m < b; m += SLOT) s += ev.short[d * SPD + m / SLOT];
    return s;
  };
  return { open: sum(span.start, span.start + 30) > 0, close: sum(span.end - 30, span.end) > 0 };
}

export interface RunOptions {
  onProgress?: (done: number, total: number, label: string) => void;
}

export function strategyOpts(input: SimInput): Record<StrategyId, { opts: SolveOpts; allowed: boolean }> {
  const p = input.prefs;
  const base = { reorganize: p.reorganize, changeLunch: p.changeLunch, rotate: p.rotateDaysOff, overtime: false, hires: [] as HireKind[] };
  const hybridHires: HireKind[] = [...(p.hirePart ? (['part20', 'part30'] as HireKind[]) : []), ...(p.hireFull ? (['full'] as HireKind[]) : [])];
  const hybridAllowed = p.overtime || hybridHires.length > 0;
  return {
    reorg: { opts: base, allowed: true },
    overtime: { opts: { ...base, overtime: true }, allowed: p.overtime },
    partTime: { opts: { ...base, hires: ['part20', 'part30'] }, allowed: p.hirePart },
    fullTime: { opts: { ...base, hires: ['full'] }, allowed: p.hireFull },
    hours: { opts: base, allowed: p.changeHours },
    hybrid: hybridAllowed
      ? { opts: { ...base, overtime: p.overtime, hires: hybridHires }, allowed: true }
      : { opts: { ...base, overtime: true, hires: ['part20', 'part30', 'full'] }, allowed: false },
  };
}

function finish(
  ctxBase: Ctx,
  ctx: Ctx,
  strategy: StrategyId,
  allowed: boolean,
  plan: Plan,
): StrategyResult {
  const ev = evaluate(ctx, plan);
  const m = ev.metrics;
  if (strategy === 'hours') {
    const rev = lostRevenueWeek(ctx.input, plan.trims, ctxBase);
    m.lostRevenue = rev != null ? rev * WPM : null;
    m.lostMargin = rev != null && ctx.fin.margin != null ? rev * ctx.fin.margin * WPM : null;
  }
  const trimmed = m.trimmedMinutesWeek > 0;
  const unknownLoss = trimmed && m.lostMargin == null;
  const impact = unknownLoss ? null : m.otCost + m.hireCost + (trimmed ? m.lostMargin ?? 0 : 0);
  const penalty = m.shortageHoursWeek * WPM * ASSUMPTIONS.shortagePenaltyPerHour;
  const score = (impact ?? 1e9) + penalty;
  return { strategy, journey: ctx.J.hours, allowed, plan, metrics: m, impact, score };
}

/** Recalcula custos e cobertura de uma escala (por exemplo, depois que o usuário editou um horário). */
export function scorePlan(input: SimInput, J: JourneyDef, strategy: StrategyId, allowed: boolean, plan: Plan): StrategyResult {
  const base = buildContext(input, J);
  const ctx = plan.trims.some((t) => t.open || t.close) ? buildContext(input, J, plan.trims) : base;
  return finish(base, ctx, strategy, allowed, plan);
}

export function runJourney(input: SimInput, J: JourneyDef): JourneyResult {
  const ctx = buildContext(input, J);
  const so = strategyOpts(input);

  const reorgPlan = solve(ctx, so.reorg.opts);
  const results: StrategyResult[] = [];
  const push = (id: StrategyId, c: Ctx, plan: Plan) => results.push(finish(ctx, c, id, so[id].allowed, plan));

  push('reorg', ctx, reorgPlan);
  push('overtime', ctx, solve(ctx, so.overtime.opts, reorgPlan));
  push('partTime', ctx, solve(ctx, so.partTime.opts, reorgPlan));
  push('fullTime', ctx, solve(ctx, so.fullTime.opts, reorgPlan));

  // Alteração de funcionamento: encurta as pontas do dia onde falta gente.
  let trims = noTrims();
  let hoursCtx = ctx;
  let hoursPlan = reorgPlan;
  for (let round = 0; round < 4; round++) {
    const ev = evaluate(hoursCtx, hoursPlan);
    let changed = false;
    const next = trims.map((t) => ({ ...t }));
    for (let d = 0; d < 7; d++) {
      const e = edgeShortage(ev, input, d, trims);
      if (e.close && next[d].close < 120) {
        next[d].close += 30;
        changed = true;
      }
      if (e.open && next[d].open < 120) {
        next[d].open += 30;
        changed = true;
      }
    }
    if (!changed) break;
    trims = next;
    hoursCtx = buildContext(input, J, trims);
    hoursPlan = solve(hoursCtx, so.hours.opts, hoursPlan);
  }
  push('hours', hoursCtx, hoursPlan);

  // Toda estratégia também pode simplesmente reorganizar. Se alguma achou uma reorganização
  // melhor sem usar a própria ferramenta, ela passa a valer como "Reorganização"; e nenhuma
  // estratégia fica pior que a reorganização.
  const usesNoTool = (r: StrategyResult) =>
    r.metrics.overtimeHoursWeek === 0 && r.metrics.trimmedMinutesWeek === 0 && !r.plan.workers.some((w) => (w.kind === 'hireFull' || w.kind === 'hirePart') && !w.forced);
  let bestBase = results[0];
  for (const r of results) if (usesNoTool(r) && r.score < bestBase.score - 1) bestBase = r;
  if (bestBase !== results[0]) results[0] = { ...bestBase, strategy: 'reorg', allowed: true };
  for (let k = 1; k < results.length; k++) {
    if (results[k].impact != null && results[k].score > results[0].score + 1) results[k] = { ...results[0], strategy: results[k].strategy, allowed: results[k].allowed };
  }

  // Híbrida: combina as ferramentas permitidas e nunca fica pior que as estratégias simples equivalentes.
  const hy = so.hybrid.opts;
  const hybridPlan = solve(ctx, hy, results[0].plan);
  let hybrid = finish(ctx, ctx, 'hybrid', so.hybrid.allowed, hybridPlan);
  for (const r of results) {
    const subset =
      r.strategy === 'reorg' ||
      (r.strategy === 'overtime' && hy.overtime) ||
      (r.strategy === 'partTime' && hy.hires.includes('part20')) ||
      (r.strategy === 'fullTime' && hy.hires.includes('full'));
    if (subset && r.score < hybrid.score - 1) hybrid = { ...r, strategy: 'hybrid', allowed: so.hybrid.allowed };
  }
  results.push(hybrid);

  return { hours: J.hours, strategies: results, recommended: pickRecommended(results) };
}

export function pickRecommended(results: StrategyResult[]): StrategyId {
  const allowed = results.filter((r) => r.allowed);
  let best = allowed[0];
  for (const r of allowed) if (r.score < best.score - 1) best = r;
  // Se a híbrida empata com uma estratégia simples, prefira a simples.
  if (best.strategy === 'hybrid') {
    const same = allowed.find((r) => r.strategy !== 'hybrid' && Math.abs(r.score - best.score) <= 1);
    if (same) best = same;
  }
  return best.strategy;
}

export function simulate(input: SimInput, opt: RunOptions = {}): SimulationResult {
  const journeys: JourneyResult[] = [];
  JOURNEYS.forEach((J, k) => {
    opt.onProgress?.(k, JOURNEYS.length, `Testando a jornada de ${J.hours} horas`);
    journeys.push(runJourney(input, J));
  });
  opt.onProgress?.(JOURNEYS.length, JOURNEYS.length, 'Pronto');
  return { journeys, createdAt: new Date().toISOString() };
}
