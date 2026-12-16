import { COMP_RULES, defaultCalendar, MAX_MONTHS, type CalendarSettings, type CompRule } from '../domain/calendar';
import { presetFor } from '../domain/presets';
import { ASSUMPTIONS } from '../domain/rules';
import type { Finance, SimInput } from '../domain/types';

const STORAGE_KEY = 'escala-clara:respostas';

export function download(name: string, data: BlobPart, type: string) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Baixa um arquivo para continuar a simulação depois, em qualquer navegador. */
export function saveSimulationFile(input: SimInput) {
  const payload = { app: 'escala-clara', savedAt: new Date().toISOString(), input };
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  download(`escala-clara-${day}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

/** Lê um arquivo salvo. Campos que faltarem são completados com os valores do segmento. */
export async function readSimulationFile(file: File): Promise<SimInput> {
  const text = await file.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Este arquivo não é uma simulação do Escala Clara.');
  }
  const input = (data as { input?: SimInput })?.input;
  if (!input || input.version !== 1 || !Array.isArray(input.roles) || !input.operation?.days || input.operation.days.length !== 7) {
    throw new Error('Este arquivo não é uma simulação do Escala Clara.');
  }
  return normalize(input);
}

export function normalize(input: SimInput): SimInput {
  const base = presetFor(input.segment ?? 'outro');
  return {
    ...base,
    ...input,
    operation: { ...base.operation, ...input.operation },
    team: { ...base.team, ...input.team, owner: { ...base.team.owner, ...input.team?.owner } },
    lunch: { ...base.lunch, ...input.lunch },
    demand: { base: input.demand?.base ?? {}, peaks: input.demand?.peaks ?? [] },
    prefs: { ...base.prefs, ...input.prefs },
    finance: normalizeFinance(base.finance, input),
    forcedHires: undefined,
    calendar: normalizeCalendar(input.calendar),
  };
}

export function saveLocal(input: SimInput) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(input));
  } catch {
    /* armazenamento indisponível: segue sem guardar */
  }
}

export function loadLocal(): SimInput | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function clearLocal() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nada a fazer */
  }
}

/** Confere os feriados e o período lidos de um arquivo ou do navegador. */
/** Respostas antigas guardavam o faturamento por dia: vira o do mês (dia × dias abertos × semanas do mês). */
function normalizeFinance(base: Finance, input: SimInput): Finance {
  const { dailyRevenue, ...rest } = (input.finance ?? {}) as Partial<Finance> & { dailyRevenue?: number | null };
  const out: Finance = { ...base, ...rest };
  if (out.monthlyRevenue == null && typeof dailyRevenue === 'number') {
    const open = input.operation.days.filter((d) => d.open).length;
    out.monthlyRevenue = Math.round(dailyRevenue * open * ASSUMPTIONS.weeksPerMonth);
  }
  return out;
}

function normalizeCalendar(c: unknown): CalendarSettings {
  const base = defaultCalendar();
  if (!c || typeof c !== 'object') return base;
  const raw = c as Partial<CalendarSettings>;
  const iso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const actions = ['ignore', 'closed', 'openFolga', 'openDouble'];
  const custom = Array.isArray(raw.custom)
    ? raw.custom
        .filter((h) => h && iso(h.date))
        .map((h) => ({
          id: String(h.id ?? Math.random().toString(36).slice(2, 9)),
          name: String(h.name ?? 'Feriado').slice(0, 80),
          date: h.date,
          yearly: !!h.yearly,
          scope: h.scope === 'estadual' ? ('estadual' as const) : ('municipal' as const),
        }))
    : [];
  const choices: CalendarSettings['choices'] = {};
  if (raw.choices && typeof raw.choices === 'object') {
    for (const [date, ch] of Object.entries(raw.choices)) {
      if (!iso(date) || !ch || !actions.includes(ch.action)) continue;
      const time = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1440 ? v : undefined);
      choices[date] = { action: ch.action, start: time(ch.start), end: time(ch.end) };
    }
  }
  const months = Math.max(1, Math.min(MAX_MONTHS, Number(raw.months) || base.months));
  const compRule = COMP_RULES.includes(raw.compRule as CompRule) ? (raw.compRule as CompRule) : undefined;
  return { months, custom, choices, ...(compRule ? { compRule } : {}) };
}
