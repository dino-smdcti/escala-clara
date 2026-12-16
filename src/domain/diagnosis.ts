/**
 * Transforma os números do motor em diagnóstico em português simples.
 */
import { buildContext, coverageOf, dayRevenue, evaluate, openSpan, SLOT, SPD, type Ctx, type Evaluation } from './engine';
import { clock, countOf, DAY_LONG, DAY_SHORT, duration, hhmm, money, pct, plural } from './format';
import { ASSUMPTIONS, journeyByHours, LEGAL, type JourneyDef } from './rules';
import type { JourneyResult, Plan, SimInput, StrategyId, StrategyResult } from './types';

export const STRATEGIES: Record<StrategyId, { name: string; desc: string }> = {
  reorg: { name: 'Reorganização', desc: 'Redistribuir a equipe existente' },
  overtime: { name: 'Horas extras', desc: 'Cobrir períodos específicos' },
  partTime: { name: 'Contratação parcial', desc: 'Contratar para os horários de maior necessidade' },
  fullTime: { name: 'Contratação integral', desc: 'Ampliar o quadro de funcionários' },
  hours: { name: 'Alteração de funcionamento', desc: 'Abrir mais tarde ou fechar mais cedo' },
  hybrid: { name: 'Estratégia híbrida', desc: 'Combinar diferentes soluções' },
};

export type Tone = 'good' | 'warn' | 'bad' | 'off';

export const isFull = (r: StrategyResult) => r.metrics.coverage >= ASSUMPTIONS.fullCoverage;

export function recOf(j: JourneyResult): StrategyResult {
  return j.strategies.find((s) => s.strategy === j.recommended)!;
}

/* ---------------- Avaliação de cada alternativa ---------------- */

export function assess(r: StrategyResult, j: JourneyResult, budget: number | null): { tone: Tone; label: string } {
  const rec = recOf(j);
  const over = budget != null && r.impact != null && r.impact > budget ? ', acima do orçamento' : '';
  if (r.strategy === j.recommended) return { tone: 'good', label: `Recomendada${over}` };
  if (!r.allowed) return { tone: 'off', label: 'Fora das suas preferências' };
  if (r.strategy === 'hours' && r.metrics.trimmedMinutesWeek === 0) {
    return isFull(r) ? { tone: 'warn', label: 'Não precisa mudar o horário' } : { tone: 'bad', label: `Não resolve: cobertura de ${pct(r.metrics.coverage)}` };
  }
  if (!isFull(r)) return { tone: 'bad', label: `Cobertura insuficiente (${pct(r.metrics.coverage)})` };
  if (r.strategy === 'hours') {
    if (r.impact == null) return { tone: 'warn', label: 'Depende das vendas nesse horário' };
    return { tone: 'warn', label: `Perda de margem${over}` };
  }
  const m = r.metrics;
  const toolUnused =
    (r.strategy === 'overtime' && m.overtimeHoursWeek === 0) ||
    ((r.strategy === 'partTime' || r.strategy === 'fullTime') && m.hiresFull + m.hiresPart === 0) ||
    (r.strategy === 'hybrid' && m.overtimeHoursWeek === 0 && m.hiresFull + m.hiresPart === 0);
  if (toolUnused && Math.abs(r.score - rec.score) <= 1) return { tone: 'good', label: 'Não é necessária' };
  if (Math.abs(r.score - rec.score) <= 1) return { tone: 'good', label: 'Mesmo resultado da recomendada' };
  if (r.impact != null && rec.impact != null && Math.abs(r.impact - rec.impact) < 1) return { tone: 'warn', label: 'Mesmo custo, com pequenas lacunas' };
  if (r.impact != null && rec.impact != null) return { tone: 'warn', label: `Mais cara (+${money(r.impact - rec.impact)}/mês)${over}` };
  return { tone: 'warn', label: `Mais cara${over}` };
}

/* ---------------- Texto da recomendação ---------------- */

function hireList(plan: Plan): string[] {
  const groups = new Map<string, number>();
  for (const w of plan.workers) {
    if (w.kind !== 'hireFull' && w.kind !== 'hirePart') continue;
    const base = w.name.replace(/ \d+ \(.*\)$/, '');
    const what = w.kind === 'hireFull' ? 'em jornada integral' : `em jornada parcial de ${w.weeklyMin / 60}h`;
    const key = `${base}|${what}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups.entries()].map(([k, n]) => {
    const [role, what] = k.split('|');
    return `${countOf(n, role)} ${what}`;
  });
}

function trimList(input: SimInput, plan: Plan): string[] {
  const out: string[] = [];
  plan.trims.forEach((t, d) => {
    if (!input.operation.days[d].open) return;
    if (t.open) out.push(`abrir ${clock(t.open)} mais tarde na ${DAY_LONG[d]} (às ${hhmm(input.operation.days[d].start + t.open)})`);
    if (t.close) out.push(`fechar ${clock(t.close)} mais cedo na ${DAY_LONG[d]} (às ${hhmm(input.operation.days[d].end - t.close)})`);
  });
  return compressDays(out);
}

/** Junta "fechar 30 min mais cedo na segunda" + "... na terça" em uma frase. */
function compressDays(items: string[]): string[] {
  const map = new Map<string, string[]>();
  for (const it of items) {
    const m = it.match(/^(.*) na (\S+) \((.*)\)$/);
    if (!m) continue;
    const key = `${m[1]}|${m[3]}`;
    map.set(key, [...(map.get(key) ?? []), m[2]]);
  }
  return [...map.entries()].map(([k, days]) => {
    const [what, when] = k.split('|');
    const list = days.length > 1 ? `${days.slice(0, -1).join(', ')} e ${days[days.length - 1]}` : days[0];
    return `${what} (${when}) em: ${list}`;
  });
}

function joinPt(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

export interface Recommendation {
  tone: Tone;
  title: string;
  actions: string[];
  closing: string;
}

export function recommendation(input: SimInput, j: JourneyResult): Recommendation {
  const rec = recOf(j);
  const m = rec.metrics;
  const full = isFull(rec);
  const hires = m.hiresFull + m.hiresPart;
  const plan = rec.plan;

  let tone: Tone = 'good';
  let title: string;
  if (full && hires === 0 && m.trimmedMinutesWeek === 0) title = 'Você consegue manter sua empresa funcionando com a equipe atual.';
  else if (full && hires > 0) {
    tone = 'warn';
    title = hires === 1 ? 'Para atender todos os horários, sua empresa vai precisar de mais uma pessoa.' : `Para atender todos os horários, sua empresa vai precisar de ${hires} pessoas a mais.`;
  } else if (full) {
    tone = 'warn';
    title = 'Você consegue manter a equipe atual se ajustar o horário de funcionamento.';
  } else {
    tone = 'bad';
    title = `Com as mudanças que você aceita, ${duration(m.shortageHoursWeek)} por semana continuam sem gente suficiente.`;
  }

  const actions: string[] = [];
  const existing = plan.workers.map((w, wi) => ({ w, wi })).filter(({ w }) => w.kind === 'existing');
  const starts = new Set<number>();
  const offPatterns = new Set<string>();
  const lunches = new Set<number>();
  for (const { wi } of existing) {
    const row = plan.shifts[wi];
    offPatterns.add(row.map((s) => (s ? 1 : 0)).join(''));
    for (const s of row) {
      if (!s) continue;
      starts.add(s.start);
      if (s.lunch === input.lunch.minutes && s.lunch > LEGAL.shortBreak) lunches.add(s.lunchStart);
    }
  }
  if (input.prefs.reorganize && starts.size > 1) {
    const sorted = [...starts].sort((a, b) => a - b);
    actions.push(`Escalonar os horários de entrada, de ${hhmm(sorted[0])} a ${hhmm(sorted[sorted.length - 1])}, para ter mais gente nos picos.`);
  }
  if (input.prefs.rotateDaysOff && offPatterns.size > 1) actions.push('Revezar as folgas para que cada dia tenha a equipe de que precisa.');
  if (lunches.size > 1) {
    const sorted = [...lunches].sort((a, b) => a - b);
    actions.push(`Dividir o almoço em ${lunches.size} horários, entre ${hhmm(sorted[0])} e ${hhmm(sorted[sorted.length - 1])}, para ninguém sair ao mesmo tempo no movimento.`);
  }
  if (m.overtimeHoursWeek > 0) {
    actions.push(`Usar ${duration(m.overtimeHoursWeek)} de horas extras por semana, divididas entre ${plural(m.otWorkers, 'funcionário', 'funcionários')}.`);
  }
  const hl = hireList(plan);
  if (hl.length) actions.push(`Contratar ${joinPt(hl)}.`);
  const tl = trimList(input, plan);
  if (tl.length) actions.push(`${capitalize(joinPt(tl))}.`);
  if (!actions.length) actions.push('Manter a organização atual: os horários que você informou já cobrem a necessidade.');

  // Comparação com a alternativa mais próxima.
  let closing = '';
  const others = j.strategies.filter((s) => s.allowed && s.strategy !== rec.strategy && isFull(s) && s.impact != null && Math.abs(s.score - rec.score) > 1);
  const hireAlt = others.filter((s) => s.strategy === 'fullTime' || s.strategy === 'partTime').sort((a, b) => a.impact! - b.impact!)[0];
  const keepsHours = m.trimmedMinutesWeek === 0;
  if (full && rec.impact != null && hireAlt && hires === 0) {
    closing = `${keepsHours ? 'Essa alternativa mantém seu horário de funcionamento e custa' : 'Essa alternativa custa'} ${money(hireAlt.impact! - rec.impact)} a menos por mês do que uma nova contratação.`;
  } else if (full && rec.impact != null && others.length) {
    const next = others.sort((a, b) => a.impact! - b.impact!)[0];
    if (next.impact! > rec.impact) closing = `É a opção mais econômica entre as que cobrem toda a demanda: ${money(next.impact! - rec.impact)} a menos por mês que a segunda melhor (${STRATEGIES[next.strategy].name.toLowerCase()}).`;
  } else if (!full) {
    closing = 'Para cobrir tudo, considere permitir horas extras, contratações ou mudança no horário de funcionamento.';
  }
  if (full && rec.impact === 0 && !closing) closing = 'Essa alternativa não aumenta a folha de pagamento.';
  return { tone, title, actions, closing };
}

function capitalize(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/* ---------------- Horários críticos ---------------- */

export interface Block {
  day: number;
  from: number;
  to: number;
  amount: number;
}

/** Agrupa horas seguidas com falta (ou sobra) de gente. */
export function criticalBlocks(ev: Evaluation, kind: 'short' | 'surplus'): Block[] {
  const blocks: Block[] = [];
  for (let d = 0; d < 7; d++) {
    let cur: Block | null = null;
    for (let h = 0; h < 24; h++) {
      const c = ev.hours[d][h];
      const v = kind === 'short' ? c.short : c.demand > 0 ? c.staff - c.demand : 0;
      const hit = kind === 'short' ? v >= 0.2 : v >= 1;
      if (hit) {
        if (cur && cur.to === h) {
          cur.to = h + 1;
          cur.amount = Math.max(cur.amount, v);
        } else {
          cur = { day: d, from: h, to: h + 1, amount: v };
          blocks.push(cur);
        }
      } else cur = null;
    }
  }
  return blocks.sort((a, b) => b.amount * (b.to - b.from) - a.amount * (a.to - a.from));
}

export function blockLabel(b: Block): string {
  return `${DAY_SHORT[b.day]}, ${b.from}h às ${b.to}h`;
}

/* ---------------- Falta concentrada numa função ---------------- */

export interface RoleGap {
  roleId: string;
  name: string;
  /** Horas por semana em que a função precisa de gente (pessoa × hora). */
  demandHours: number;
  /** Horas por semana que as pessoas dessa função trabalham. */
  teamHours: number;
  shortHours: number;
  /** Funções com gente livre nos horários em que esta falta. */
  donors: string[];
  /** Quanto da falta poderia ser coberto por essa gente livre. */
  coverableHours: number;
  /** O usuário marcou que só quem é da função faz esse trabalho. */
  exclusive: boolean;
}

/**
 * Funções que ninguém mais cobre (resposta "não" a cobrir outras funções, ou função marcada
 * como exclusiva) e que ficam descobertas. Mostra também se há gente de outras funções livre
 * nesses horários: é o caso em que treinar alguém resolve sem contratar.
 */
export function roleGaps(ctx: Ctx, plan: Plan): RoleGap[] {
  const cov = coverageOf(ctx, plan);
  const toHours = (slots: number) => (slots * SLOT) / 60;
  const out: RoleGap[] = [];
  for (let r = 0; r < ctx.R; r++) {
    if (ctx.pooled[r]) continue;
    const role = ctx.roles[r];
    let demand = 0;
    let short = 0;
    let coverable = 0;
    const donorSlots = new Map<number, number>();
    for (let i = 0; i < cov[r].length; i++) {
      const dm = ctx.demand[r][i];
      demand += dm;
      const deficit = dm - cov[r][i];
      if (deficit <= 0) continue;
      short += deficit;
      let free = 0;
      for (let r2 = 0; r2 < ctx.R; r2++) {
        if (r2 === r || ctx.roles[r2].exclusive) continue;
        const spare = cov[r2][i] - ctx.demand[r2][i];
        if (spare > 0) {
          free += spare;
          donorSlots.set(r2, (donorSlots.get(r2) ?? 0) + Math.min(spare, deficit));
        }
      }
      coverable += Math.min(deficit, free);
    }
    if (toHours(short) < 0.25) continue;
    const teamMin = plan.workers.reduce((a, w) => (w.roleId === role.id && w.kind !== 'hireFull' && w.kind !== 'hirePart' ? a + w.weeklyMin : a), 0);
    out.push({
      roleId: role.id,
      name: role.name,
      demandHours: toHours(demand),
      teamHours: teamMin / 60,
      shortHours: toHours(short),
      donors: [...donorSlots.entries()]
        .filter(([, s]) => toHours(s) >= 0.5)
        .sort((a, b) => b[1] - a[1])
        .map(([r2]) => ctx.roles[r2].name),
      coverableHours: toHours(coverable),
      exclusive: role.exclusive,
    });
  }
  return out.sort((a, b) => b.shortHours - a.shortHours);
}

/** "vendedores", "vendedores e atendentes" — para frases sobre quem pode ser treinado. */
export function peopleOf(names: string[]): string {
  const p = names.map((n) => countOf(2, n).replace(/^2 /, ''));
  return p.length <= 1 ? (p[0] ?? '') : `${p.slice(0, -1).join(', ')} e ${p[p.length - 1]}`;
}

/** Explica por que uma função fica descoberta, em vez de falar em "gente suficiente" no total. */
export function gapSentence(g: RoleGap): string {
  const role = g.name.toLowerCase();
  const team = g.teamHours > 0 ? `quem é ${role} trabalha ${duration(g.teamHours)}` : `ninguém da equipe é ${role}`;
  let s = `A função ${role} precisa de ${duration(g.demandHours)} de trabalho por semana, e ${team}. `;
  if (g.donors.length && g.coverableHours >= 0.5) {
    const why = g.exclusive ? `você marcou que só quem é ${role} faz esse trabalho` : 'pela sua resposta ninguém cobre outra função';
    s += `Nesses horários há ${peopleOf(g.donors)} com tempo livre, mas ${why}.`;
  } else {
    s += 'Nesses horários não há gente de outras funções com tempo livre para ajudar.';
  }
  return s;
}

export interface CrossTip {
  title: string;
  text: string;
  savings: number | null;
}

/**
 * Compara a recomendação atual com a mesma simulação em que outras funções cobrem as descobertas.
 * Só devolve uma dica se ela cobrir melhor ou sair mais barata.
 */
export function crossTrainAdvice(gaps: RoleGap[], hours: number, before: StrategyResult, after: StrategyResult): CrossTip | null {
  const donors = [...new Set(gaps.flatMap((g) => g.donors))];
  if (!donors.length) return null;
  const betterCoverage = after.metrics.coverage > before.metrics.coverage + 0.005;
  const savings = before.impact != null && after.impact != null ? before.impact - after.impact : null;
  const cheaper = savings != null && savings >= 20 && (isFull(after) || !isFull(before));
  if (!betterCoverage && !cheaper) return null;

  const roles = joinPt(gaps.map((g) => g.name.toLowerCase()));
  const cost =
    after.impact == null ? 'um custo que depende das vendas' : after.impact < 20 ? 'nenhum custo adicional' : `custo adicional de ${money(after.impact)} por mês`;
  let text = `Com isso, a jornada de ${hours}h fica com ${pct(after.metrics.coverage)} de cobertura e ${cost}`;
  if (cheaper && savings != null) text += `: ${money(savings)} a menos por mês do que a recomendação acima (${STRATEGIES[before.strategy].name.toLowerCase()})`;
  else if (betterCoverage) text += `, contra ${pct(before.metrics.coverage)} na recomendação acima`;
  text += '.';
  const exclusive = gaps.filter((g) => g.exclusive);
  if (exclusive.length) text += ` Você marcou que só quem é ${joinPt(exclusive.map((g) => g.name.toLowerCase()))} faz esse trabalho: confira se isso pode mudar.`;
  text += ' Antes, veja na convenção coletiva se acumular funções dá direito a algum adicional.';
  return { title: `Mais barato: treinar ${peopleOf(donors)} para também fazer o trabalho de ${roles}.`, text, savings };
}

/** Entrada da simulação em que outras funções podem cobrir as que ficaram descobertas. */
export function crossTrainInput(input: SimInput, gaps: RoleGap[]): SimInput {
  const d: SimInput = structuredClone(input);
  d.team.canCover = true;
  const ids = new Set(gaps.map((g) => g.roleId));
  d.roles.forEach((r) => {
    if (ids.has(r.id)) r.exclusive = false;
  });
  return d;
}

/* ---------------- Ausência inesperada ---------------- */

export interface Absence {
  worker: string;
  day: number;
  before: number;
  after: number;
  hoursShort: number;
}

export function absenceImpact(ctx: Ctx, plan: Plan): Absence | null {
  const cov = coverageOf(ctx, plan);
  const dayCoverage = (d: number, rSkip: number, s: { segs: [number, number][] } | null) => {
    let dem = 0;
    let short = 0;
    for (let k = 0; k < SPD; k++) {
      const i = d * SPD + k;
      const m = k * SLOT;
      const minus = s && s.segs.some(([a, b]) => m >= a && m < b) ? 1 : 0;
      let excl = 0;
      let def = 0;
      let sur = 0;
      for (let r = 0; r < ctx.R; r++) {
        const dm = ctx.demand[r][i];
        const c = cov[r][i] - (r === rSkip ? minus : 0);
        dem += dm;
        if (c < dm) {
          if (ctx.pooled[r]) def += dm - c;
          else excl += dm - c;
        } else if (ctx.pooled[r]) sur += c - dm;
      }
      short += excl + Math.max(0, def - sur);
    }
    return { cov: dem ? 1 - short / dem : 1, short: (short * SLOT) / 60 };
  };
  let worst: Absence | null = null;
  plan.workers.forEach((w, wi) => {
    if (w.kind === 'owner') return;
    const r = ctx.roleIndex.get(w.roleId)!;
    plan.shifts[wi].forEach((s, d) => {
      if (!s) return;
      const before = dayCoverage(d, -1, null);
      const segs: [number, number][] = s.lunch
        ? [
            [s.start - s.otBefore, s.lunchStart],
            [s.lunchStart + s.lunch, s.start + s.work + s.lunch + s.otAfter],
          ]
        : [[s.start - s.otBefore, s.start + s.work + s.otAfter]];
      const after = dayCoverage(d, r, { segs });
      const drop = after.short - before.short;
      if (!worst || drop > worst.hoursShort) worst = { worker: w.name, day: d, before: before.cov, after: after.cov, hoursShort: drop };
    });
  });
  return worst;
}

/* ---------------- Rentabilidade por horário ---------------- */

export interface HourProfit {
  kind: 'first' | 'last';
  from: number;
  to: number;
  days: number[];
  people: number;
  laborCost: number;
  sales: number | null;
  salesEstimated: boolean;
  margin: number | null;
  contribution: number | null;
  result: number | null;
  monthly: number | null;
  daysPerMonth: number;
  breakEvenSales: number | null;
}

export function hourProfit(input: SimInput, ctx: Ctx): HourProfit[] {
  const fin = ctx.fin;
  const out: HourProfit[] = [];
  const spans = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ d, span: openSpan(input, d, ctx.trims) })).filter((x) => x.span);
  if (!spans.length) return out;

  const mode = (vals: number[]) => {
    const count = new Map<number, number>();
    vals.forEach((v) => count.set(v, (count.get(v) ?? 0) + 1));
    return [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  };

  for (const kind of ['last', 'first'] as const) {
    const edge = mode(spans.map((x) => (kind === 'last' ? x.span!.end : x.span!.start)));
    const days = spans.filter((x) => (kind === 'last' ? x.span!.end : x.span!.start) === edge).map((x) => x.d);
    const from = kind === 'last' ? edge - 60 : edge;
    const to = from + 60;

    let laborCost = 0;
    let peopleSum = 0;
    for (const d of days) {
      for (let m = from; m < to; m += SLOT) {
        for (let r = 0; r < ctx.R; r++) {
          const dm = ctx.demand[r][d * SPD + m / SLOT];
          if (!dm) continue;
          const hourly = ctx.roles[r].salary / ctx.J.divisor;
          laborCost += (dm * hourly * (1 + fin.charges) * SLOT) / 60;
          peopleSum += (dm * SLOT) / 60;
        }
      }
    }
    laborCost /= days.length;
    const people = peopleSum / days.length;

    let sales: number | null = kind === 'last' ? fin.lastHourSales : fin.firstHourSales;
    let salesEstimated = false;
    if (sales == null && fin.monthlyRevenue != null) {
      // Faturamento do dia (estimado do mensal) × parte do movimento do dia que cai nessa hora.
      let total = 0;
      for (const d of days) {
        let part = 0;
        for (let m = from; m < to; m += SLOT) part += ctx.dAll[d * SPD + m / SLOT];
        total += ctx.dayDemandTotal[d] ? (dayRevenue(ctx, d)! * part) / ctx.dayDemandTotal[d] : 0;
      }
      sales = total / days.length;
      salesEstimated = true;
    }
    const contribution = sales != null && fin.margin != null ? sales * fin.margin : null;
    const result = contribution != null ? contribution - laborCost : null;
    const daysPerMonth = days.length * ASSUMPTIONS.weeksPerMonth;
    out.push({
      kind,
      from,
      to,
      days,
      people,
      laborCost,
      sales,
      salesEstimated,
      margin: fin.margin,
      contribution,
      result,
      monthly: result != null ? result * daysPerMonth : null,
      daysPerMonth,
      breakEvenSales: fin.margin ? laborCost / fin.margin : null,
    });
  }
  return out;
}

/* ---------------- Alertas legais ---------------- */

export interface Alert {
  level: 'warn' | 'info';
  text: string;
}

export function legalAlerts(input: SimInput, _J: JourneyDef, r: StrategyResult, ev: Evaluation): Alert[] {
  const alerts: Alert[] = [];
  const plan = r.plan;
  const shifts = plan.workers.flatMap((w, wi) => plan.shifts[wi].map((s, d) => ({ w, s, d }))).filter((x) => x.s && x.w.kind !== 'owner');
  const longest = shifts.reduce((m, x) => Math.max(m, x.s!.work), 0);
  if (longest > LEGAL.normalDailyLimit) {
    alerts.push({
      level: 'warn',
      text: `Há dias com até ${clock(longest)} de trabalho, acima de 8 horas normais (as horas são compensadas em outros dias da semana): é preciso acordo de compensação de jornada, individual por escrito ou coletivo (art. 59, §2º, da CLT).`,
    });
  }
  const shortDays = plan.workers.some((w, wi) => w.kind !== 'owner' && plan.shifts[wi].filter(Boolean).length === 6);
  if (shortDays) {
    alerts.push({
      level: 'info',
      text: 'Parte da equipe trabalha 6 dias, com um turno mais curto no dia de expediente menor (como o sábado). Em todos os casos há pelo menos 1 descanso semanal (art. 67 da CLT).',
    });
  }
  if (input.lunch.minutes < LEGAL.lunchMin && shifts.some((x) => x.s!.lunch > 0 && x.s!.lunch < LEGAL.lunchMin && x.s!.lunch > LEGAL.shortBreak)) {
    alerts.push({ level: 'warn', text: 'Intervalo de almoço menor que 1 hora só é permitido com convenção ou acordo coletivo (art. 611-A, III, da CLT), com no mínimo 30 minutos.' });
  }
  if (shifts.some((x) => x.s!.lunch > LEGAL.lunchMax)) {
    alerts.push({ level: 'warn', text: 'Intervalo maior que 2 horas (turno dividido) exige acordo escrito ou convenção coletiva (art. 71 da CLT).' });
  }
  if (r.metrics.overtimeHoursWeek > 0) {
    alerts.push({
      level: 'info',
      text: 'Horas extras: no máximo 2 por dia e jornada total de até 10 horas. O adicional é de pelo menos 50% (100% aos domingos e feriados) e as extras habituais refletem no DSR, nas férias e no 13º.',
    });
  }
  if (shifts.some((x) => x.d === 6)) {
    alerts.push({
      level: 'info',
      text: 'Há trabalho aos domingos. No comércio, a folga precisa cair num domingo pelo menos uma vez a cada três semanas (Lei 10.101/2000, art. 6º). Confira também a convenção coletiva.',
    });
  }
  if (r.metrics.nightHoursWeek > 0) {
    alerts.push({
      level: 'info',
      text: `Há ${duration(r.metrics.nightHoursWeek)} por semana entre 22h e 5h: adicional noturno de 20% e hora noturna de 52min30s (art. 73 da CLT). Custo estimado: ${money(r.metrics.nightCost)} por mês.`,
    });
  }
  if (r.metrics.hiresPart > 0) {
    alerts.push({ level: 'info', text: 'Contratação em regime de tempo parcial (art. 58-A da CLT): até 30 horas semanais, sem horas extras, com salário proporcional ao de quem faz a mesma função em tempo integral.' });
  }
  // Interjornada de 11 horas.
  const bad = plan.workers.some((w, wi) => {
    if (w.kind === 'owner') return false;
    for (let d = 0; d < 7; d++) {
      const a = plan.shifts[wi][d];
      const b = plan.shifts[wi][(d + 1) % 7];
      if (!a || !b) continue;
      const end = a.start + a.work + a.lunch + a.otAfter;
      const next = 1440 + b.start - b.otBefore;
      if (next - end < LEGAL.interjornada) return true;
    }
    return false;
  });
  if (bad) alerts.push({ level: 'warn', text: 'Algum funcionário fica menos de 11 horas entre um dia e outro (art. 66 da CLT). Ajuste os horários marcados na escala.' });
  if (input.operation.overnight) {
    alerts.push({ level: 'info', text: 'Funcionamento de madrugada: o simulador considera cada dia até 24h. Turnos que atravessam a meia-noite precisam ser conferidos manualmente.' });
  }
  void ev;
  return alerts;
}

/* ---------------- Plano de adequação ---------------- */

export interface PlanStep {
  period: string;
  journey: number;
  title: string;
  actions: string[];
  impact: number | null;
}

export function adequacyPlan(input: SimInput, journeys: JourneyResult[]): PlanStep[] {
  return journeys.map((j) => {
    const J = journeyByHours(j.hours);
    const r = recommendation(input, j);
    return { period: J.period, journey: j.hours, title: r.title, actions: r.actions, impact: recOf(j).impact };
  });
}

/* ---------------- Utilitário ---------------- */

export function evaluateResult(input: SimInput, r: StrategyResult): { ctx: Ctx; ev: Evaluation } {
  const J = journeyByHours(r.journey);
  const ctx = buildContext(input, J, r.plan.trims);
  return { ctx, ev: evaluate(ctx, r.plan) };
}
