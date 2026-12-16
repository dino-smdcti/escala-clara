import type { CalendarSettings } from './calendar';

/** Dia da semana: 0 = segunda ... 6 = domingo. */
export type DayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type SegmentId =
  | 'supermercado'
  | 'restaurante'
  | 'padaria'
  | 'loja'
  | 'farmacia'
  | 'escritorio'
  | 'servicos'
  | 'outro';

/** Horário de um dia, em minutos desde 00:00. `end` pode ser 1440 (24:00). */
export interface DayHours {
  open: boolean;
  start: number;
  end: number;
}

export interface Window {
  enabled: boolean;
  minutes: number;
  people: number;
  roleId: string;
}

export interface Operation {
  days: DayHours[]; // 7 posições, segunda a domingo
  /** A empresa fecha em algum momento do dia (almoço ou entre dois períodos). */
  midClose: { enabled: boolean; start: number; end: number };
  prepBefore: Window;
  closeAfter: Window;
  overnight: boolean;
}

export interface Role {
  id: string;
  name: string;
  count: number;
  salary: number;
  /** Jornada semanal atual em horas. */
  hours: number;
  /** Não pode cobrir nem ser coberta por outras funções (ex.: farmacêutico, gerente). */
  exclusive: boolean;
  /** Horário fixo de entrada, em minutos, ou null. */
  fixedStart: number | null;
}

export interface Team {
  sameSchedule: boolean;
  canCover: boolean;
  owner: {
    works: boolean;
    roleId: string;
    hoursPerDay: number;
    days: boolean[]; // 7
  };
}

export type LunchMode = 'together' | 'staggered' | 'groups' | 'auto';

export interface Lunch {
  minutes: number;
  mode: LunchMode;
  /** Horário do almoço quando todos almoçam juntos (ou da primeira turma). */
  start: number;
  /** Quando a empresa fecha entre dois períodos, usar esse fechamento como intervalo (turno dividido). */
  splitAtClose: boolean;
}

export type PeakDays = 'all' | 'weekdays' | 'saturday' | 'sunday';

export interface Peak {
  id: string;
  start: number;
  end: number;
  days: PeakDays;
  counts: Record<string, number>;
}

export interface Demand {
  base: Record<string, number>;
  peaks: Peak[];
}

export interface Preferences {
  reorganize: boolean;
  changeLunch: boolean;
  rotateDaysOff: boolean;
  overtime: boolean;
  hireFull: boolean;
  hirePart: boolean;
  changeHours: boolean;
}

export type ChargesRegime = 'simples' | 'presumido' | 'custom' | 'unknown';

export interface Finance {
  chargesRegime: ChargesRegime;
  chargesPct: number | null;
  benefits: number | null;
  overtimePct: number | null;
  /** Faturamento médio por mês. O do dia sai daqui, dividido pelos dias abertos conforme o movimento. */
  monthlyRevenue: number | null;
  firstHourSales: number | null;
  lastHourSales: number | null;
  marginPct: number | null;
  budget: number | null;
}

export interface SimInput {
  version: 1;
  segment: SegmentId;
  operation: Operation;
  roles: Role[];
  team: Team;
  lunch: Lunch;
  demand: Demand;
  prefs: Preferences;
  finance: Finance;
  /** Contratações impostas por uma simulação rápida ("E se eu contratar mais uma pessoa?"). */
  forcedHires?: { roleId: string; kind: 'full' | 'part20' | 'part30' }[];
  /** Feriados e período da escala mês a mês (guardados junto com a simulação). */
  calendar?: CalendarSettings;
}

/* ---------- Resultado ---------- */

export type StrategyId = 'reorg' | 'overtime' | 'partTime' | 'fullTime' | 'hours' | 'hybrid';

export type WorkerKind = 'existing' | 'owner' | 'hireFull' | 'hirePart';

export interface WorkerDef {
  id: string;
  name: string;
  roleId: string;
  kind: WorkerKind;
  weeklyMin: number;
  dailyMin: number;
  days: number;
  /** Valor da hora normal (salário / divisor). */
  hourly: number;
  /** Custo mensal adicional (só para contratações). */
  monthlyCost: number;
  canOT: boolean;
  fixedStart: number | null;
  fixedDays: boolean[] | null;
  /** Limite de dias de trabalho nesta semana (ex.: semana com feriado, que não repõe o dia). */
  maxDays?: number;
  /** Índice dentro da função, usado para dividir almoço em turmas. */
  seq: number;
  /** Contratação imposta por uma simulação rápida. */
  forced?: boolean;
}

export interface Shift {
  start: number;
  work: number;
  lunch: number;
  lunchStart: number;
  otBefore: number;
  otAfter: number;
}

export interface Trim {
  open: number;
  close: number;
}

export interface Plan {
  workers: WorkerDef[];
  shifts: (Shift | null)[][]; // [worker][day]
  trims: Trim[]; // 7
}

export interface Metrics {
  coverage: number; // 0..1
  demandHoursWeek: number;
  shortageHoursWeek: number;
  overtimeHoursWeek: number;
  otWorkers: number;
  hiresFull: number;
  hiresPart: number;
  hireCost: number;
  otCost: number;
  nightCost: number;
  nightHoursWeek: number;
  idleHoursWeek: number;
  surplusHoursWeek: number;
  lunchConflictHoursWeek: number;
  crossCoverHoursWeek: number;
  paidHoursWeek: number;
  trimmedMinutesWeek: number;
  lostRevenue: number | null;
  lostMargin: number | null;
}

export interface StrategyResult {
  strategy: StrategyId;
  journey: number;
  allowed: boolean;
  plan: Plan;
  metrics: Metrics;
  /** Custo mensal adicional estimado (null quando depende de dado que o usuário não informou). */
  impact: number | null;
  /** Custo usado para comparar: impacto + penalidade pelas horas descobertas. */
  score: number;
}

export interface JourneyResult {
  hours: number;
  strategies: StrategyResult[];
  recommended: StrategyId;
}

export interface SimulationResult {
  journeys: JourneyResult[];
  createdAt: string;
}
