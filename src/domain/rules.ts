/**
 * Regras trabalhistas e premissas usadas pelo simulador.
 * Tudo que depende de lei fica neste arquivo para facilitar a revisão jurídica.
 *
 * Jornadas conforme a Emenda Constitucional 141/2026 e o Decreto 13.173/2026,
 * com transição sem redução salarial. As datas e valores devem ser validados
 * por um especialista antes de uso em produção.
 */

export interface JourneyDef {
  hours: number;
  divisor: number;
  /** Minutos normais por dia numa distribuição em 5 dias. */
  dailyMin: number;
  label: string;
  period: string;
  /** Primeiro dia em que esta é a jornada máxima (ISO), ou null se já vigorava. */
  from: string | null;
  /** Último dia de vigência (ISO), ou null se não há data final. */
  until: string | null;
}

export const JOURNEYS: JourneyDef[] = [
  { hours: 44, divisor: 220, dailyMin: 528, label: '44 horas', period: 'Até 15/12/2026', from: null, until: '2026-12-15' },
  { hours: 42, divisor: 210, dailyMin: 504, label: '42 horas', period: 'Desde 16/12/2026', from: '2026-12-16', until: '2027-12-15' },
  { hours: 40, divisor: 200, dailyMin: 480, label: '40 horas', period: 'Desde 16/12/2027', from: '2027-12-16', until: null },
];

export function journeyByHours(h: number): JourneyDef {
  return JOURNEYS.find((j) => j.hours === h) ?? JOURNEYS[0];
}

/** Jornada máxima em vigor numa data (padrão: hoje). */
export function journeyInForce(date = new Date()): JourneyDef {
  const iso = toIso(date);
  return JOURNEYS.find((j) => (!j.from || iso >= j.from) && (!j.until || iso <= j.until)) ?? JOURNEYS[JOURNEYS.length - 1];
}

/** Próxima jornada a entrar em vigor depois da data, se houver. */
export function nextJourney(date = new Date()): JourneyDef | null {
  const iso = toIso(date);
  return JOURNEYS.find((j) => j.from !== null && j.from > iso) ?? null;
}

function toIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const LEGAL = {
  /** Art. 59 CLT: até 2 horas extras por dia. */
  maxOvertimeDay: 120,
  /** Art. 59, §2º CLT: jornada diária total limitada a 10 horas. */
  maxDailyTotal: 600,
  /** Acima de 8h normais por dia é preciso acordo de compensação. */
  normalDailyLimit: 480,
  /** Art. 73 CLT: trabalho noturno urbano das 22h às 5h. */
  nightStart: 22 * 60,
  nightEnd: 5 * 60,
  nightPremium: 0.2,
  nightHourMinutes: 52.5,
  /** Art. 66 CLT: 11 horas entre jornadas. */
  interjornada: 11 * 60,
  /** Art. 71 CLT: intervalo de 1h a 2h acima de 6h de trabalho; 15 min entre 4h e 6h. */
  lunchMin: 60,
  lunchMax: 120,
  shortBreak: 15,
  /** Art. 7º, XVI CF: adicional mínimo de 50%. Domingos e feriados não compensados: 100%. */
  minOvertimePremium: 0.5,
  sundayOvertimePremium: 1,
  /** Art. 58-A CLT: tempo parcial até 30h semanais sem extras. */
  partTimeOptions: [20, 30],
} as const;

export const ASSUMPTIONS = {
  weeksPerMonth: 52 / 12,
  /** Reflexo estimado das horas extras habituais no descanso semanal remunerado. */
  dsrFactor: 1 / 6,
  chargesByRegime: { simples: 0.33, presumido: 0.68, unknown: 0.4 },
  benefitsUnknown: 300,
  /** Custo usado para comparar alternativas que deixam horários descobertos (R$ por pessoa-hora). */
  shortagePenaltyPerHour: 600,
  /** Cobertura a partir da qual consideramos a demanda atendida. */
  fullCoverage: 0.995,
} as const;
