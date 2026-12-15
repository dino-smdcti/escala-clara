/**
 * Calendário: datas, feriados nacionais (calculados aqui, sem internet) e feriados que o
 * usuário informa (estaduais e municipais).
 *
 * Feriados nacionais: Lei 662/1949 (1/1, 21/4, 1/5, 7/9, 15/11, 25/12), Lei 6.802/1980 (12/10),
 * Lei 10.607/2002 (2/11) e Lei 14.759/2023 (20/11). A Sexta-feira Santa é feriado religioso
 * declarado pelos municípios (Lei 9.093/1995), adotado em praticamente todo o país.
 * Carnaval e Corpus Christi são ponto facultativo: só viram feriado por lei estadual ou municipal.
 */

export type HolidayAction = 'ignore' | 'closed' | 'openFolga' | 'openDouble';

export type HolidayScope = 'nacional' | 'facultativo' | 'estadual' | 'municipal';

export interface CustomHoliday {
  id: string;
  name: string;
  /** AAAA-MM-DD. Com `yearly`, só o dia e o mês valem. */
  date: string;
  yearly: boolean;
  scope: 'estadual' | 'municipal';
}

export interface HolidayChoice {
  action: HolidayAction;
  /** Horário de funcionamento no feriado, em minutos (quando abre). */
  start?: number;
  end?: number;
}

export interface CalendarSettings {
  /** Quantos meses gerar, a partir do mês atual. */
  months: number;
  custom: CustomHoliday[];
  /** Decisão por data (AAAA-MM-DD). Sem decisão, vale o padrão do tipo de feriado. */
  choices: Record<string, HolidayChoice>;
  /** Quando cai a folga de quem trabalha num feriado "Abre e dá folga". Sem valor: DEFAULT_COMP_RULE. */
  compRule?: CompRule;
}

/**
 * Quando pode cair a folga de quem trabalha no feriado:
 * - week: qualquer dia da mesma semana, antes ou depois do feriado;
 * - weekAfter: depois do feriado, na mesma semana (sem dia livre, paga em dobro);
 * - days7: até 7 dias depois do feriado (pode cair na semana seguinte);
 * - monthEnd: depois do feriado, até o fim do mês dele.
 */
export type CompRule = 'week' | 'weekAfter' | 'days7' | 'monthEnd';

export const COMP_RULES: CompRule[] = ['week', 'weekAfter', 'days7', 'monthEnd'];

/** Regra usada quando o usuário não escolheu outra: folga depois do feriado, em até 7 dias. */
export const DEFAULT_COMP_RULE: CompRule = 'days7';

export const COMP_RULE_LABEL: Record<CompRule, string> = {
  week: 'Na mesma semana',
  weekAfter: 'Depois, na mesma semana',
  days7: 'Até 7 dias depois',
  monthEnd: 'Até o fim do mês',
};

export const COMP_RULE_HINT: Record<CompRule, string> = {
  week: 'A folga cai em qualquer dia da semana do feriado, antes ou depois dele.',
  weekAfter: 'A folga vem depois do feriado, até o domingo daquela semana. Se não couber, o feriado é pago em dobro.',
  days7: 'A folga vem depois do feriado, em até 7 dias, e pode cair na semana seguinte. Se não couber, o feriado é pago em dobro.',
  monthEnd: 'A folga vem depois do feriado, até o último dia do mês dele. Se não couber, o feriado é pago em dobro.',
};

/** Último dia em que a folga do feriado pode cair, pela regra escolhida. */
export function compDeadline(rule: CompRule, holiday: string): string {
  if (rule === 'days7') return addDays(holiday, 7);
  if (rule === 'monthEnd') {
    const [y, m] = holiday.split('-').map(Number);
    return `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth(y, m)).padStart(2, '0')}`;
  }
  // Mesma semana: até o domingo.
  return addDays(holiday, 6 - dayIndexOf(holiday));
}

export interface Holiday {
  date: string;
  name: string;
  scope: HolidayScope;
}

export const MAX_MONTHS = 6;

export function defaultCalendar(): CalendarSettings {
  return { months: 3, custom: [], choices: {} };
}

/* ---------------- Datas ---------------- */

const DAY_MS = 86400000;

export function isoOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function msOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(iso: string, n: number): string {
  return isoOf(msOf(iso) + n * DAY_MS);
}

/** Dia da semana no padrão do simulador: 0 = segunda ... 6 = domingo. */
export function dayIndexOf(iso: string): number {
  return (new Date(msOf(iso)).getUTCDay() + 6) % 7;
}

/** Segunda-feira da semana da data. */
export function mondayOf(iso: string): string {
  return addDays(iso, -dayIndexOf(iso));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Converte AAAA-MM-DD em Date local (meio-dia, para não cair no dia anterior por fuso). */
export function localDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export const MONTH_NAMES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

export function monthLabel(year: number, month: number): string {
  const n = MONTH_NAMES[month - 1];
  return `${n[0].toUpperCase()}${n.slice(1)} de ${year}`;
}

export function shortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

/* ---------------- Feriados ---------------- */

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function nationalHolidays(year: number): Holiday[] {
  const fixed = (md: string, name: string): Holiday => ({ date: `${year}-${md}`, name, scope: 'nacional' });
  const e = easter(year);
  return [
    fixed('01-01', 'Confraternização Universal'),
    { date: addDays(e, -48), name: 'Carnaval (segunda-feira)', scope: 'facultativo' },
    { date: addDays(e, -47), name: 'Carnaval (terça-feira)', scope: 'facultativo' },
    { date: addDays(e, -2), name: 'Sexta-feira Santa', scope: 'nacional' },
    fixed('04-21', 'Tiradentes'),
    fixed('05-01', 'Dia do Trabalho'),
    { date: addDays(e, 60), name: 'Corpus Christi', scope: 'facultativo' },
    fixed('09-07', 'Independência do Brasil'),
    fixed('10-12', 'Nossa Senhora Aparecida'),
    fixed('11-02', 'Finados'),
    fixed('11-15', 'Proclamação da República'),
    fixed('11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
    fixed('12-25', 'Natal'),
  ];
}

/** Todos os feriados entre duas datas (inclusive), nacionais e os informados pelo usuário. */
export function holidaysBetween(from: string, to: string, custom: CustomHoliday[]): Holiday[] {
  const y0 = Number(from.slice(0, 4));
  const y1 = Number(to.slice(0, 4));
  const out = new Map<string, Holiday>();
  for (let y = y0; y <= y1; y++) {
    for (const h of nationalHolidays(y)) if (h.date >= from && h.date <= to) out.set(h.date, h);
    for (const c of custom) {
      const date = c.yearly ? `${y}${c.date.slice(4)}` : c.date;
      if (date < from || date > to || (!c.yearly && Number(c.date.slice(0, 4)) !== y)) continue;
      // Um feriado do usuário na mesma data de um nacional prevalece (ele sabe o que vale na cidade).
      out.set(date, { date, name: c.name || 'Feriado', scope: c.scope });
    }
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function defaultAction(scope: HolidayScope): HolidayAction {
  return scope === 'facultativo' ? 'ignore' : 'closed';
}

export function choiceFor(settings: CalendarSettings, h: Holiday): HolidayChoice {
  return settings.choices[h.date] ?? { action: defaultAction(h.scope) };
}

export const ACTION_LABEL: Record<HolidayAction, string> = {
  ignore: 'Não é feriado aqui',
  closed: 'Fechado',
  openFolga: 'Aberto, com folga em outro dia',
  openDouble: 'Aberto, pagando em dobro',
};

export const SCOPE_LABEL: Record<HolidayScope, string> = {
  nacional: 'Nacional',
  facultativo: 'Ponto facultativo',
  estadual: 'Estadual',
  municipal: 'Municipal',
};

/** Primeiro e último dia do período: de hoje até o fim do último mês (o mês atual entra só a partir de hoje). */
export function periodOf(today: string, months: number): { from: string; to: string; list: { year: number; month: number }[] } {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  const list: { year: number; month: number }[] = [];
  for (let k = 0; k < Math.max(1, Math.min(MAX_MONTHS, months)); k++) {
    list.push({ year, month });
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  const last = list[list.length - 1];
  const from = today;
  const to = `${last.year}-${String(last.month).padStart(2, '0')}-${String(daysInMonth(last.year, last.month)).padStart(2, '0')}`;
  return { from, to, list };
}
