import type { DayHours, Peak, Role, SegmentId, SimInput } from './types';

const h = (hh: number, mm = 0) => hh * 60 + mm;

export interface SegmentInfo {
  id: SegmentId;
  label: string;
  icon: string;
  hint: string;
}

export const SEGMENTS: SegmentInfo[] = [
  { id: 'supermercado', label: 'Supermercado', icon: '🛒', hint: 'Caixas, reposição e picos no fim do dia' },
  { id: 'restaurante', label: 'Restaurante', icon: '🍽️', hint: 'Almoço, jantar e preparo da cozinha' },
  { id: 'padaria', label: 'Padaria', icon: '🥖', hint: 'Produção antes de abrir as portas' },
  { id: 'loja', label: 'Loja', icon: '👕', hint: 'Vendas no balcão e movimento à tarde' },
  { id: 'farmacia', label: 'Farmácia', icon: '💊', hint: 'Farmacêutico presente o tempo todo' },
  { id: 'escritorio', label: 'Escritório', icon: '🏢', hint: 'Atendimento em horário comercial' },
  { id: 'servicos', label: 'Serviços', icon: '🔧', hint: 'Oficinas, salões, clínicas e afins' },
  { id: 'outro', label: 'Outro', icon: '➕', hint: 'Montamos uma base para você ajustar' },
];

const week = (wk: [number, number] | null, sat: [number, number] | null, sun: [number, number] | null): DayHours[] =>
  Array.from({ length: 7 }, (_, d) => {
    const v = d <= 4 ? wk : d === 5 ? sat : sun;
    return v ? { open: true, start: v[0], end: v[1] } : { open: false, start: h(8), end: h(18) };
  });

const role = (id: string, name: string, count: number, salary: number, extra: Partial<Role> = {}): Role => ({
  id,
  name,
  count,
  salary,
  hours: 44,
  exclusive: false,
  fixedStart: null,
  ...extra,
});

let peakSeq = 0;
const peak = (start: number, end: number, counts: Record<string, number>, days: Peak['days'] = 'all'): Peak => ({
  id: `p${++peakSeq}`,
  start,
  end,
  days,
  counts,
});

function base(segment: SegmentId): SimInput {
  return {
    version: 1,
    segment,
    operation: {
      days: week([h(8), h(18)], [h(8), h(12)], null),
      midClose: { enabled: false, start: h(12), end: h(13) },
      prepBefore: { enabled: false, minutes: 30, people: 1, roleId: '' },
      closeAfter: { enabled: false, minutes: 30, people: 1, roleId: '' },
      overnight: false,
    },
    roles: [],
    team: {
      sameSchedule: false,
      canCover: false,
      owner: { works: false, roleId: '', hoursPerDay: 8, days: [true, true, true, true, true, false, false] },
    },
    lunch: { minutes: 60, mode: 'auto', start: h(12), splitAtClose: false },
    demand: { base: {}, peaks: [] },
    prefs: {
      reorganize: true,
      changeLunch: true,
      rotateDaysOff: true,
      overtime: true,
      hireFull: true,
      hirePart: true,
      changeHours: true,
    },
    finance: {
      chargesRegime: 'unknown',
      chargesPct: null,
      benefits: null,
      overtimePct: null,
      monthlyRevenue: null,
      firstHourSales: null,
      lastHourSales: null,
      marginPct: null,
      budget: null,
    },
  };
}

export function presetFor(segment: SegmentId): SimInput {
  const s = base(segment);
  switch (segment) {
    case 'supermercado':
      s.operation.days = week([h(7), h(21)], [h(7), h(21)], [h(8), h(13)]);
      s.roles = [
        role('caixa', 'Operador de caixa', 5, 1900),
        role('repositor', 'Repositor', 3, 1800),
        role('acougue', 'Açougueiro', 2, 2600, { exclusive: true }),
        role('gerente', 'Gerente', 1, 4200, { exclusive: true }),
      ];
      s.demand.base = { caixa: 1, repositor: 1, acougue: 0, gerente: 0 };
      s.demand.peaks = [
        peak(h(10), h(13), { caixa: 2 }),
        peak(h(17), h(20), { caixa: 3, repositor: 1 }),
        peak(h(7), h(10), { repositor: 2 }, 'weekdays'),
        peak(h(8), h(19), { acougue: 1 }, 'weekdays'),
        peak(h(8), h(19), { acougue: 1 }, 'saturday'),
      ];
      s.operation.prepBefore = { enabled: true, minutes: 30, people: 1, roleId: 'repositor' };
      s.team.canCover = true;
      break;
    case 'restaurante':
      s.operation.days = week([h(11), h(23)], [h(11), h(23)], [h(11), h(16)]);
      s.operation.days[0] = { open: false, start: h(11), end: h(23) };
      s.operation.midClose = { enabled: true, start: h(15), end: h(18) };
      s.roles = [
        role('garcom', 'Garçom', 4, 1900),
        role('cozinheiro', 'Cozinheiro', 3, 2500, { exclusive: true }),
        role('auxiliar', 'Auxiliar de cozinha', 2, 1750),
      ];
      s.demand.base = { garcom: 1, cozinheiro: 1, auxiliar: 1 };
      s.demand.peaks = [peak(h(12), h(14), { garcom: 3, cozinheiro: 2 }), peak(h(19), h(22), { garcom: 3, cozinheiro: 2 })];
      s.operation.prepBefore = { enabled: true, minutes: 60, people: 1, roleId: 'cozinheiro' };
      s.operation.closeAfter = { enabled: true, minutes: 30, people: 1, roleId: 'auxiliar' };
      s.lunch = { minutes: 60, mode: 'auto', start: h(15), splitAtClose: true };
      break;
    case 'padaria':
      s.operation.days = week([h(6), h(20)], [h(6), h(20)], [h(6), h(13)]);
      s.roles = [
        role('padeiro', 'Padeiro', 2, 2400, { exclusive: true }),
        role('atendente', 'Atendente', 4, 1800),
        role('caixa', 'Caixa', 2, 1900),
      ];
      s.demand.base = { padeiro: 0, atendente: 1, caixa: 1 };
      s.demand.peaks = [
        peak(h(6), h(10), { padeiro: 1, atendente: 2 }),
        peak(h(16), h(19), { atendente: 2, padeiro: 1 }, 'weekdays'),
      ];
      s.operation.prepBefore = { enabled: true, minutes: 60, people: 1, roleId: 'padeiro' };
      s.team.canCover = true;
      break;
    case 'loja':
      s.operation.days = week([h(9), h(19)], [h(9), h(17)], null);
      s.roles = [role('vendedor', 'Vendedor', 4, 2000), role('caixa', 'Caixa', 1, 1900), role('gerente', 'Gerente', 1, 3500)];
      s.demand.base = { vendedor: 1, caixa: 1, gerente: 0 };
      s.demand.peaks = [peak(h(11), h(14), { vendedor: 2 }), peak(h(15), h(18), { vendedor: 3 }), peak(h(10), h(16), { vendedor: 3 }, 'saturday')];
      s.team.canCover = true;
      break;
    case 'farmacia':
      s.operation.days = week([h(7), h(22)], [h(7), h(22)], [h(8), h(20)]);
      s.roles = [
        role('farmaceutico', 'Farmacêutico', 3, 4800, { exclusive: true }),
        role('balconista', 'Balconista', 4, 1900),
        role('caixa', 'Caixa', 3, 1900),
      ];
      s.demand.base = { farmaceutico: 1, balconista: 1, caixa: 1 };
      s.demand.peaks = [peak(h(9), h(12), { balconista: 2 }), peak(h(17), h(20), { balconista: 2, caixa: 1 })];
      s.team.canCover = true;
      break;
    case 'escritorio':
      s.operation.days = week([h(8), h(18)], null, null);
      s.roles = [role('atendimento', 'Atendente', 3, 2200), role('administrativo', 'Assistente administrativo', 2, 2800)];
      s.demand.base = { atendimento: 1, administrativo: 1 };
      s.demand.peaks = [peak(h(9), h(12), { atendimento: 2 }), peak(h(14), h(17), { atendimento: 2 })];
      s.lunch = { minutes: 60, mode: 'together', start: h(12), splitAtClose: false };
      break;
    case 'servicos':
      s.operation.days = week([h(8), h(18)], [h(8), h(12)], null);
      s.roles = [role('tecnico', 'Técnico', 4, 2500), role('recepcao', 'Recepcionista', 1, 1900)];
      s.demand.base = { tecnico: 2, recepcao: 1 };
      s.demand.peaks = [peak(h(9), h(12), { tecnico: 3 }, 'weekdays'), peak(h(14), h(17), { tecnico: 3 }, 'weekdays')];
      break;
    case 'outro':
    default:
      s.operation.days = week([h(8), h(18)], [h(8), h(12)], null);
      s.roles = [role('funcionario', 'Funcionário', 3, 2000)];
      s.demand.base = { funcionario: 2 };
      break;
  }
  const first = s.roles[0]?.id ?? '';
  if (!s.operation.prepBefore.roleId) s.operation.prepBefore.roleId = first;
  if (!s.operation.closeAfter.roleId) s.operation.closeAfter.roleId = first;
  s.team.owner.roleId = s.roles.find((r) => r.id === 'gerente')?.id ?? first;
  return s;
}

/** O exemplo pronto da página inicial: uma loja de bairro com atendentes, caixas e um gerente. */
export function exampleInput(): SimInput {
  const s = base('loja');
  s.operation.days = week([h(8), h(18)], [h(8), h(14)], null);
  s.roles = [
    role('atendente', 'Atendente', 4, 2000),
    role('caixa', 'Caixa', 2, 2200),
    role('gerente', 'Gerente', 1, 3500, { exclusive: true }),
  ];
  s.demand.base = { atendente: 2, caixa: 1, gerente: 0 };
  s.demand.peaks = [peak(h(10), h(12), { atendente: 4, caixa: 2 }), peak(h(14), h(17), { atendente: 3, caixa: 2 }, 'weekdays')];
  s.lunch = { minutes: 60, mode: 'together', start: h(12), splitAtClose: false };
  s.team.canCover = true;
  s.team.owner = { works: true, roleId: 'atendente', hoursPerDay: 6, days: [true, true, true, true, true, true, false] };
  s.finance = {
    ...s.finance,
    chargesRegime: 'simples',
    benefits: 350,
    overtimePct: 50,
    monthlyRevenue: 140000,
    lastHourSales: 380,
    firstHourSales: 250,
    marginPct: 35,
  };
  s.operation.prepBefore = { enabled: false, minutes: 30, people: 1, roleId: 'atendente' };
  s.operation.closeAfter = { enabled: false, minutes: 30, people: 1, roleId: 'caixa' };
  return s;
}
