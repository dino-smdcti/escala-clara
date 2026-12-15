import { describe, expect, it } from 'vitest';
import { defaultCalendar, easter, holidaysBetween, nationalHolidays, periodOf, type CalendarSettings } from './calendar';
import { simulate } from './engine';
import { generateMonthly, rotatePlan, sundayLimit, type MonthlyResult } from './monthly';
import { exampleInput, presetFor } from './presets';
import type { SimInput, SimulationResult } from './types';

describe('calendário', () => {
  it('calcula a Páscoa e os feriados que dependem dela', () => {
    expect(easter(2026)).toBe('2026-04-05');
    expect(easter(2027)).toBe('2027-03-28');
    const h = nationalHolidays(2027);
    const byName = (n: string) => h.find((x) => x.name.startsWith(n))!;
    expect(byName('Sexta-feira Santa').date).toBe('2027-03-26');
    expect(byName('Carnaval (terça').date).toBe('2027-02-09');
    expect(byName('Corpus Christi').date).toBe('2027-05-27');
    expect(byName('Dia Nacional de Zumbi').date).toBe('2027-11-20');
  });

  it('junta feriados do usuário, anuais ou de um ano só', () => {
    const list = holidaysBetween('2027-01-01', '2028-12-31', [
      { id: 'a', name: 'Aniversário da cidade', date: '2027-01-25', yearly: true, scope: 'municipal' },
      { id: 'b', name: 'Feriado único', date: '2027-07-09', yearly: false, scope: 'estadual' },
    ]);
    expect(list.filter((h) => h.name === 'Aniversário da cidade').map((h) => h.date)).toEqual(['2027-01-25', '2028-01-25']);
    expect(list.filter((h) => h.name === 'Feriado único').map((h) => h.date)).toEqual(['2027-07-09']);
  });

  it('o período começa hoje e vai até o fim do último mês', () => {
    const p = periodOf('2026-12-14', 3);
    expect(p.from).toBe('2026-12-14');
    expect(p.to).toBe('2027-02-28');
    expect(p.list.map((m) => m.month)).toEqual([12, 1, 2]);
  });
});

function run(input: SimInput, calendar: CalendarSettings, today = '2026-12-01'): { res: MonthlyResult; sim: SimulationResult } {
  const sim = simulate(input);
  const plans = Object.fromEntries(
    sim.journeys.map((j) => [j.hours, { plan: j.strategies.find((s) => s.strategy === j.recommended)!.plan, strategy: j.recommended }]),
  );
  return { res: generateMonthly({ input, calendar, today, plans }), sim };
}

describe('escala mês a mês', () => {
  const { res } = run(exampleInput(), { ...defaultCalendar(), months: 2 });
  const dec = res.months[0];
  const idx = (date: string) => dec.days.findIndex((d) => d.date === date);

  it('troca de jornada na semana da mudança', () => {
    expect(dec.days[idx('2026-12-11')].journey).toBe(44);
    expect(dec.days[idx('2026-12-14')].journey).toBe(42);
  });

  it('fecha no Natal e tira um dia de trabalho de cada funcionário naquela semana', () => {
    const xmas = idx('2026-12-25');
    expect(dec.days[xmas].holiday?.name).toBe('Natal');
    expect(dec.days[xmas].open).toBe(false);
    res.rows.forEach((row, ri) => {
      if (row.kind === 'owner') return;
      expect(dec.cells[ri][xmas].st).toBe('holiday');
      // Semana de 21 a 27/12: o dia do Natal sai da semana, sem ser reposto em outro dia.
      const week = dec.cells[ri].slice(idx('2026-12-21'), idx('2026-12-27') + 1);
      const before = dec.cells[ri].slice(idx('2026-12-14'), idx('2026-12-20') + 1);
      const mins = (cs: typeof week) => cs.reduce((a, c) => a + (c.st === 'work' && c.s ? c.s.work : 0), 0);
      expect(mins(week)).toBeLessThan(mins(before));
      expect(week.filter((c) => c.st === 'work').length).toBeLessThanOrEqual(5);
    });
  });

  it('gira as folgas entre semanas', () => {
    const atend = res.rows.findIndex((r) => r.roleId === 'atendente');
    const offDays = new Set<number>();
    for (let k = 0; k < 4; k++) {
      const start = idx('2026-12-01') + 6 + 7 * k; // a partir de 07/12 (segunda)
      const week = dec.cells[atend].slice(start, start + 7);
      offDays.add(week.findIndex((c) => c.st !== 'work'));
    }
    expect(offDays.size).toBeGreaterThan(1);
  });

  it('cobra o feriado aberto pago em dobro', () => {
    const input = exampleInput();
    const { res: open } = run(input, { months: 1, custom: [], choices: { '2026-12-25': { action: 'openDouble' } } });
    const m = open.months[0];
    const xmas = m.days.findIndex((d) => d.date === '2026-12-25');
    expect(m.days[xmas].open).toBe(true);
    expect(m.cells.some((row) => row[xmas].st === 'work' && row[xmas].hw)).toBe(true);
    expect(m.holidayCost).toBeGreaterThan(0);
    // O detalhe por pessoa fecha com o total do card.
    expect(m.holidayPay.map((h) => h.date)).toEqual(['2026-12-25']);
    const pay = m.holidayPay[0];
    expect(pay.people.length).toBe(m.cells.filter((row, ri) => row[xmas].st === 'work' && open.rows[ri].kind !== 'owner').length);
    expect(pay.people.reduce((a, p) => a + p.cost, 0)).toBeCloseTo(m.holidayCost, 6);
    expect(pay.total).toBeCloseTo(m.holidayCost, 6);
  });

  it('marca a folga que compensa o feriado trabalhado, na mesma semana', () => {
    const input = exampleInput();
    const { res } = run(input, { months: 1, custom: [], choices: { '2026-12-25': { action: 'openFolga' } }, compRule: 'week' });
    const m = res.months[0];
    const xmas = m.days.findIndex((d) => d.date === '2026-12-25');
    const week = m.days.map((_, k) => k).filter((k) => m.days[k].date >= '2026-12-21' && m.days[k].date <= '2026-12-27');
    let marked = 0;
    res.rows.forEach((row, ri) => {
      const c = m.cells[ri][xmas];
      if (row.kind === 'owner' || c.st !== 'work') return;
      // Quem trabalha no feriado tem a folga dele marcada na mesma semana, e o feriado aponta para ela.
      const comp = week.filter((k) => m.cells[ri][k].comp === '2026-12-25');
      expect(comp.length).toBe(1);
      expect(m.cells[ri][comp[0]].st).toBe('off');
      expect(c.compOn).toBe(m.days[comp[0]].date);
      marked++;
    });
    expect(marked).toBeGreaterThan(0);
    // Ninguém tem folga do feriado fora daquela semana.
    m.cells.forEach((r) => r.forEach((c, k) => c.comp && expect(week).toContain(k)));
  });

  describe('regra da folga de quem trabalha no feriado', () => {
    const input = exampleInput();
    const sim = simulate(input);
    const plans = Object.fromEntries(
      sim.journeys.map((j) => [j.hours, { plan: j.strategies.find((s) => s.strategy === j.recommended)!.plan, strategy: j.recommended }]),
    );
    const gen = (date: string, compRule: CalendarSettings['compRule'], custom: CalendarSettings['custom'] = []) =>
      generateMonthly({ input, today: '2026-12-16', plans, calendar: { months: 2, custom, choices: { [date]: { action: 'openFolga' } }, compRule } });
    // Todas as células do período, em ordem de data.
    const cellsOf = (res: MonthlyResult, ri: number) => res.months.flatMap((m) => m.days.map((d, k) => ({ date: d.date, c: m.cells[ri][k] })));
    const check = (res: MonthlyResult, holiday: string, last: string) => {
      let workers = 0;
      res.rows.forEach((row, ri) => {
        const all = cellsOf(res, ri);
        const h = all.find((x) => x.date === holiday)!.c;
        if (row.kind === 'owner' || h.st !== 'work') return;
        workers++;
        const comps = all.filter((x) => x.c.comp === holiday);
        if (h.noComp) {
          expect(comps).toEqual([]);
          return;
        }
        expect(comps.length).toBe(1);
        expect(comps[0].date > holiday).toBe(true);
        expect(comps[0].date <= last).toBe(true);
        expect(comps[0].c.st).toBe('off');
        expect(h.compOn).toBe(comps[0].date);
      });
      expect(workers).toBeGreaterThan(0);
    };

    it('depois, na mesma semana: a folga vem depois do feriado, até o domingo', () => {
      check(gen('2026-12-25', 'weekAfter'), '2026-12-25', '2026-12-27');
    });

    it('sem escolha, vale até 7 dias depois do feriado', () => {
      check(gen('2026-12-25', undefined), '2026-12-25', '2027-01-01');
    });

    it('até 7 dias depois: a folga pode cair na semana seguinte', () => {
      const res = gen('2026-12-25', 'days7');
      check(res, '2026-12-25', '2027-01-01');
      expect(res.rows.some((_, ri) => cellsOf(res, ri).some((x) => x.c.comp && x.date > '2026-12-27'))).toBe(true);
    });

    it('sem dia depois do feriado na semana, o feriado é pago em dobro', () => {
      const sat = [{ id: 's', name: 'Feriado de sábado', date: '2027-01-09', yearly: false, scope: 'municipal' as const }];
      const res = gen('2027-01-09', 'weekAfter', sat);
      check(res, '2027-01-09', '2027-01-10');
      const jan = res.months[1];
      const pay = jan.holidayPay.find((h) => h.date === '2027-01-09')!;
      expect(pay.noComp).toBe(true);
      expect(pay.people.length).toBeGreaterThan(0);
      expect(jan.holidayCost).toBeCloseTo(pay.total, 6);
      // Com 7 dias de prazo, a mesma folga vai para a semana seguinte e não há dobro.
      const res7 = gen('2027-01-09', 'days7', sat);
      check(res7, '2027-01-09', '2027-01-16');
      expect(res7.months[1].holidayCost).toBe(0);
    });
  });

  it('respeita o domingo de folga no comércio', () => {
    const input = presetFor('supermercado');
    expect(sundayLimit('supermercado')).toBe(2);
    const t = Date.now();
    const { res: sm } = run(input, { months: 3, custom: [], choices: {} });
    expect(Date.now() - t).toBeLessThan(40000);
    const unresolved = sm.alerts.some((a) => a.includes('domingos seguidos'));
    if (!unresolved) {
      sm.rows.forEach((row, ri) => {
        if (row.kind === 'owner') return;
        let run = 0;
        for (const m of sm.months)
          m.days.forEach((d, di) => {
            if (d.dow !== 6) return;
            run = m.cells[ri][di].st === 'work' ? run + 1 : 0;
            expect(run).toBeLessThanOrEqual(2);
          });
      });
    }
  });

  it('o mês atual começa no dia de hoje', () => {
    const { res: fromToday } = run(exampleInput(), { months: 2, custom: [], choices: {} }, '2026-12-15');
    const first = fromToday.months[0];
    expect(first.days[0].date).toBe('2026-12-15');
    expect(first.partialFrom).toBe('2026-12-15');
    expect(first.days.every((d) => d.journey === 42)).toBe(true);
    expect(fromToday.months[1].days[0].date).toBe('2027-01-01');
    expect(fromToday.months[1].partialFrom).toBeNull();
    expect(fromToday.from).toBe('2026-12-15');
  });

  it('a rotação mantém a cobertura da semana', () => {
    const sim = simulate(exampleInput());
    const plan = sim.journeys[1].strategies[0].plan;
    const r = rotatePlan(plan, 3);
    const count = (p: typeof plan) => p.shifts.flat().filter(Boolean).length;
    expect(count(r)).toBe(count(plan));
  });
}, 120000);
