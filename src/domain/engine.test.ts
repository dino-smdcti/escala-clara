import { describe, expect, it } from 'vitest';
import { crossTrainAdvice, crossTrainInput, gapSentence, recOf, roleGaps } from './diagnosis';
import { buildContext, dayRevenue, evaluate, outsideMinutes, runJourney, segments, simulate, solve } from './engine';
import { exampleInput, presetFor, SEGMENTS } from './presets';
import { normalize } from '../export/file';
import { ASSUMPTIONS, JOURNEYS, journeyByHours, journeyInForce, LEGAL } from './rules';
import type { SimInput } from './types';

describe('regras de jornada', () => {
  it('distribui as jornadas em 5 dias', () => {
    expect(JOURNEYS.map((j) => j.dailyMin)).toEqual([528, 504, 480]);
    expect(JOURNEYS.map((j) => j.divisor)).toEqual([220, 210, 200]);
  });

  it('identifica a jornada em vigor pela data', () => {
    expect(journeyInForce(new Date(2026, 11, 15)).hours).toBe(44);
    expect(journeyInForce(new Date(2026, 11, 16)).hours).toBe(42);
    expect(journeyInForce(new Date(2027, 11, 15)).hours).toBe(42);
    expect(journeyInForce(new Date(2027, 11, 16)).hours).toBe(40);
  });
});

describe('demanda', () => {
  it('monta a necessidade por intervalo a partir do mínimo e dos picos', () => {
    const input = exampleInput();
    const ctx = buildContext(input, journeyByHours(42));
    const at = (role: string, d: number, min: number) => ctx.demand[ctx.roleIndex.get(role)!][d * 480 + min / 3];
    expect(at('atendente', 0, 9 * 60)).toBe(2);
    expect(at('atendente', 0, 11 * 60)).toBe(4);
    expect(at('atendente', 0, 15 * 60)).toBe(3);
    expect(at('atendente', 5, 15 * 60)).toBe(0); // sábado fecha às 14h
    expect(at('atendente', 6, 11 * 60)).toBe(0); // domingo fechado
    expect(at('caixa', 0, 11 * 60)).toBe(2);
  });
});

describe('motor', () => {
  it('gera turnos legais para o exemplo', { timeout: 30000 }, () => {
    const input = exampleInput();
    const res = simulate(input);
    expect(res.journeys).toHaveLength(3);
    for (const j of res.journeys) {
      expect(j.strategies).toHaveLength(6);
      for (const s of j.strategies) {
        s.plan.workers.forEach((w, wi) => {
          const shifts = s.plan.shifts[wi].filter(Boolean);
          if (w.kind !== 'owner') expect(shifts.length).toBeLessThanOrEqual(6);
          if (w.kind !== 'owner') expect(shifts.reduce((a, x) => a + x!.work, 0)).toBe(w.weeklyMin);
          for (const sh of shifts) {
            const ot = sh!.otBefore + sh!.otAfter;
            expect(ot).toBeLessThanOrEqual(LEGAL.maxOvertimeDay);
            if (w.kind !== 'owner') expect(sh!.work + ot).toBeLessThanOrEqual(LEGAL.maxDailyTotal);
            for (const [a, b] of segments(sh!)) {
              expect(a).toBeGreaterThanOrEqual(0);
              expect(b).toBeLessThanOrEqual(1440);
            }
          }
        });
      }
    }
  });

  it('horas extras e contratações nunca pioram a cobertura da reorganização', () => {
    const res = simulate(exampleInput());
    for (const j of res.journeys) {
      const by = Object.fromEntries(j.strategies.map((s) => [s.strategy, s]));
      expect(by.overtime.metrics.coverage).toBeGreaterThanOrEqual(by.reorg.metrics.coverage - 1e-9);
      expect(by.hybrid.score).toBeLessThanOrEqual(by.reorg.score + 1);
      expect(by.reorg.impact).toBeCloseTo(0, 0);
    }
  });

  it('roda todos os segmentos em tempo razoável', () => {
    for (const seg of SEGMENTS) {
      const t0 = performance.now();
      const res = simulate(presetFor(seg.id));
      const ms = performance.now() - t0;
      const j42 = res.journeys[1];
      const rec = j42.strategies.find((s) => s.strategy === j42.recommended)!;
      console.log(
        `${seg.id.padEnd(13)} ${ms.toFixed(0).padStart(5)} ms  42h -> ${rec.strategy.padEnd(9)} cobertura ${(rec.metrics.coverage * 100).toFixed(1)}%  impacto ${rec.impact?.toFixed(0)}  HE ${rec.metrics.overtimeHoursWeek.toFixed(1)}h  contrat ${rec.metrics.hiresFull}+${rec.metrics.hiresPart}`,
      );
      expect(ms).toBeLessThan(20000);
    }
  }, 60000);

  it('avaliar uma escala editada recalcula a cobertura', () => {
    const input = exampleInput();
    const ctx = buildContext(input, journeyByHours(42));
    const plan = solve(ctx, { reorganize: true, changeLunch: true, rotate: true, overtime: false, hires: [] });
    const before = evaluate(ctx, plan).metrics.coverage;
    plan.shifts[0] = plan.shifts[0].map(() => null);
    const after = evaluate(ctx, plan).metrics.coverage;
    expect(after).toBeLessThan(before);
  });
});

describe('falta concentrada numa função', () => {
  // Loja em que os vendedores não cobrem o caixa: só uma caixa para 58h de caixa aberto.
  const input = presetFor('loja');
  input.team.canCover = false;
  const J = journeyByHours(42);
  const jr = runJourney(input, J);
  const byId = (id: string) => jr.strategies.find((s) => s.strategy === id)!;

  it('aponta a função descoberta e quem poderia cobri-la', () => {
    const reorg = byId('reorg');
    const gaps = roleGaps(buildContext(input, J, reorg.plan.trims), reorg.plan);
    expect(gaps.map((g) => g.roleId)).toEqual(['caixa']);
    expect(gaps[0].demandHours).toBeCloseTo(58, 0);
    expect(gaps[0].teamHours).toBeCloseTo(42, 0);
    expect(gaps[0].donors).toContain('Vendedor');
    expect(gapSentence(gaps[0])).toContain('pela sua resposta ninguém cobre outra função');
  });

  it('não para em contratações mais caras do que precisa', () => {
    const part = byId('partTime');
    expect(part.metrics.coverage).toBeGreaterThan(0.995);
    // Antes: duas caixas de 30h (R$ 4.400). Duas de 20h já cobrem.
    expect(part.impact!).toBeLessThan(4400);
  });

  it('treinar os vendedores no caixa dispensa a contratação', () => {
    const reorg = byId('reorg');
    const gaps = roleGaps(buildContext(input, J, reorg.plan.trims), reorg.plan);
    const trained = runJourney(crossTrainInput(input, gaps), J);
    const rec = trained.strategies.find((s) => s.strategy === trained.recommended)!;
    expect(rec.metrics.coverage).toBeGreaterThan(0.995);
    const tip = crossTrainAdvice(gaps, 42, recOf(jr), rec);
    expect(tip?.title).toContain('treinar vendedores');
    expect(tip!.savings!).toBeGreaterThan(1000);
  });
}, 120000);

describe('dias de expediente curto', () => {
  it('encaixa o sábado curto da loja no horário e compensa nos outros dias', { timeout: 30000 }, () => {
    const input = exampleInput();
    const res = simulate(input);
    for (const j of res.journeys) {
      const rec = j.strategies.find((s) => s.strategy === j.recommended)!;
      const ctx = buildContext(input, journeyByHours(j.hours), rec.plan.trims);
      rec.plan.workers.forEach((_, wi) => {
        rec.plan.shifts[wi].forEach((s, d) => {
          if (!s) return;
          // Até 10 minutos de diferença por arredondamento da jornada.
          expect(outsideMinutes(ctx, d, s)).toBeLessThanOrEqual(10);
          expect(s.work + s.otBefore + s.otAfter).toBeLessThanOrEqual(LEGAL.maxDailyTotal);
        });
      });
    }
  });

  it('com almoço de 2h, o sábado de 8h ganha turno de até 6h e as horas vão para a semana', { timeout: 30000 }, () => {
    const input = presetFor('loja');
    input.operation.days = input.operation.days.map((d, i) =>
      i < 5 ? { open: true, start: 540, end: 1140 } : i === 5 ? { open: true, start: 540, end: 1020 } : { ...d, open: false },
    );
    input.operation.prepBefore.enabled = false;
    input.operation.closeAfter.enabled = false;
    input.operation.midClose.enabled = false;
    input.lunch = { ...input.lunch, minutes: 120, mode: 'auto' };
    input.roles = [
      { ...input.roles[0], id: 'vendedor', name: 'Vendedor', count: 4, hours: 44, exclusive: false, fixedStart: null },
      { ...input.roles[0], id: 'caixa', name: 'Caixa', count: 1, hours: 44, exclusive: false, fixedStart: null },
      { ...input.roles[0], id: 'gerente', name: 'Gerente', count: 1, hours: 44, exclusive: false, fixedStart: null },
    ];
    input.demand = { base: { vendedor: 1, caixa: 1, gerente: 0 }, peaks: [] };
    input.team.owner.works = false;
    const res = simulate(input);
    for (const j of res.journeys) {
      for (const st of j.strategies) {
        const ctx = buildContext(input, journeyByHours(j.hours), st.plan.trims);
        st.plan.workers.forEach((w, wi) => {
          const row = st.plan.shifts[wi];
          row.forEach((s, d) => s && expect(outsideMinutes(ctx, d, s)).toBe(0));
          if (w.kind === 'existing') expect(row.reduce((a, s) => a + (s ? s.work : 0), 0)).toBe(w.weeklyMin);
        });
      }
    }
  });
});

describe('faturamento mensal', () => {
  it('reparte o mês entre os dias abertos conforme o movimento', () => {
    const input = exampleInput();
    const ctx = buildContext(input, journeyByHours(42)!);
    const days = Array.from({ length: 7 }, (_, d) => dayRevenue(ctx, d)!);
    const week = input.finance.monthlyRevenue! / ASSUMPTIONS.weeksPerMonth;
    expect(days.reduce((a, b) => a + b, 0)).toBeCloseTo(week, 6);
    expect(days[6]).toBe(0); // domingo fechado
    expect(days[5]).toBeLessThan(days[0]); // sábado abre só de manhã
  });

  it('converte o faturamento por dia de respostas antigas', () => {
    const input = exampleInput();
    const old = { ...input, finance: { ...input.finance, monthlyRevenue: undefined, dailyRevenue: 1000 } } as unknown as SimInput;
    expect(normalize(old).finance.monthlyRevenue).toBe(Math.round(1000 * 6 * ASSUMPTIONS.weeksPerMonth));
  });
});
