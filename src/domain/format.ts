export const DAY_SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
export const DAY_LONG = ['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'];

/** 510 -> "08:30"; 1440 -> "24:00". */
export function hhmm(min: number): string {
  const m = Math.max(0, Math.round(min));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 510 -> "8h30"; 540 -> "9h". */
export function clock(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`;
}

/** Duração em horas -> "5h", "5h30", "0h45". */
export function duration(hours: number): string {
  const totalMin = Math.round(hours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0 && m === 0) return '0h';
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

/** Duração em minutos -> "1h", "30 min", "1h30". */
export function minutesLabel(min: number): string {
  if (min < 60) return `${min} min`;
  return clock(min);
}

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const brl2 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function money(v: number): string {
  return brl.format(Math.round(v)).replace(/ /g, ' ');
}

export function moneyCents(v: number): string {
  return brl2.format(v).replace(/ /g, ' ');
}

export function pct(v: number, digits = 0): string {
  return `${(v * 100).toFixed(digits).replace('.', ',')}%`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function pluralWord(w: string): string {
  const l = w.toLowerCase();
  if (l.endsWith('ão')) return w.slice(0, -2) + 'ões';
  if (l.endsWith('m')) return w.slice(0, -1) + 'ns';
  if (l.endsWith('r') || l.endsWith('z')) return w + 'es';
  if (l.endsWith('l')) return w.slice(0, -1) + 'is';
  if (l.endsWith('s') || l.endsWith('x')) return w;
  return w + 's';
}

/** "1 garçom", "4 garçons", "2 auxiliares de cozinha" (pluraliza só a primeira palavra). */
export function countOf(n: number, name: string): string {
  const lower = name.toLowerCase();
  if (n === 1) return `1 ${lower}`;
  const [first, ...rest] = lower.split(' ');
  return [n, pluralWord(first), ...rest].join(' ');
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 9);
}
