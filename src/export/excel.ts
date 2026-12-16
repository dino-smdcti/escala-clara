import ExcelJS from 'exceljs';
import { adequacyPlan, assess, blockLabel, criticalBlocks, evaluateResult, recOf, recommendation, STRATEGIES } from '../domain/diagnosis';
import { resolveFinance, shiftBegin, shiftEnd, STRATEGY_ORDER } from '../domain/engine';
import { ACTION_LABEL, dayIndexOf, SCOPE_LABEL, shortDate, COMP_RULE_HINT, COMP_RULE_LABEL } from '../domain/calendar';
import { CREDIT } from '../domain/credit';
import { DAY_LONG, DAY_SHORT, duration, hhmm } from '../domain/format';
import type { MonthlyResult, MonthSchedule } from '../domain/monthly';
import { SEGMENTS } from '../domain/presets';
import { journeyByHours, LEGAL } from '../domain/rules';
import type { Shift, SimInput, SimulationResult, StrategyResult, WorkerDef } from '../domain/types';
import { download } from './file';

/* ---------------- Identidade visual ---------------- */

const C = {
  ink: 'FF0E2A47',
  ink2: 'FF33495E',
  ink3: 'FF5B6F82',
  muted: 'FF8AA0B2',
  petrol: 'FF0F6E6E',
  petrolSoft: 'FFE2F0EE',
  petrolLine: 'FFB9DCD6',
  mist: 'FFF4F7F8',
  zebra: 'FFF8FAFB',
  line: 'FFDBE4E8',
  warn: 'FFA8690F',
  warnSoft: 'FFFBF1DF',
  white: 'FFFFFFFF',
};

const MONEY = '"R$" #,##0;-"R$" #,##0;"R$" 0';
const MONEY2 = '"R$" #,##0.00;-"R$" #,##0.00;"R$" 0.00';
/** Duração guardada como fração de dia (padrão do Excel): 7h36. */
const DURATION = '[h]"h"mm';
const PCT1 = '0.0%';
const HOURS = '0.0" h"';
const PEOPLE = '0.0';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Sheet = ExcelJS.Worksheet;
type Rich = ExcelJS.RichText;

const solid = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const edge = (argb = C.line, style: ExcelJS.BorderStyle = 'thin'): Partial<ExcelJS.Border> => ({ style, color: { argb } });

function newBook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Escala Clara';
  wb.company = CREDIT;
  wb.created = new Date();
  return wb;
}

/** Fixa a fonte em todas as células e baixa o arquivo. */
async function save(wb: ExcelJS.Workbook, name: string) {
  const base: Partial<ExcelJS.Font> = { name: 'Calibri', size: 10, color: { argb: C.ink } };
  wb.eachSheet((ws) =>
    ws.eachRow({ includeEmpty: false }, (row) =>
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.font = { ...base, ...(cell.font ?? {}), name: 'Calibri' };
        const v = cell.value as { richText?: Rich[] } | null;
        if (v && typeof v === 'object' && Array.isArray(v.richText)) {
          cell.value = { richText: v.richText.map((r) => ({ ...r, font: { ...base, ...(r.font ?? {}), name: 'Calibri' } })) };
        }
      }),
    ),
  );
  download(name, await wb.xlsx.writeBuffer(), XLSX);
}

function newSheet(wb: ExcelJS.Workbook, name: string, landscape = true, tab = C.petrol): Sheet {
  return wb.addWorksheet(name.slice(0, 31), {
    properties: { tabColor: { argb: tab } },
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: landscape ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.25 },
    },
    headerFooter: { oddFooter: `&L&7&K5B6F82Escala Clara. ${CREDIT}&R&7&K5B6F82Página &P de &N` },
  });
}

/** Título e subtítulo no topo da aba. Devolve a próxima linha livre. */
function banner(ws: Sheet, title: string, subtitle: string, span: number): number {
  const t = ws.getCell(1, 1);
  t.value = title;
  t.font = { size: 16, bold: true, color: { argb: C.ink } };
  t.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 30;
  if (span > 1) ws.mergeCells(1, 1, 1, span);
  const s = ws.getCell(2, 1);
  s.value = subtitle;
  s.font = { size: 10, color: { argb: C.ink3 } };
  s.alignment = { vertical: 'top', wrapText: true };
  if (span > 1) ws.mergeCells(2, 1, 2, span);
  ws.getRow(2).height = subtitle.length > 140 ? 30 : 18;
  for (let c = 1; c <= span; c++) ws.getCell(2, c).border = { bottom: edge(C.petrol, 'medium') };
  return 4;
}

/** Título de um bloco dentro da aba. */
function section(ws: Sheet, row: number, text: string, span: number): number {
  const c = ws.getCell(row, 1);
  c.value = text;
  c.font = { size: 12, bold: true, color: { argb: C.petrol } };
  ws.getRow(row).height = 22;
  for (let k = 1; k <= span; k++) ws.getCell(row, k).border = { bottom: edge(C.petrolLine) };
  return row + 1;
}

type Align = 'left' | 'right' | 'center';

function header(ws: Sheet, row: number, labels: string[], align: Align[] = [], fills: (string | undefined)[] = []) {
  const r = ws.getRow(row);
  labels.forEach((label, i) => {
    const c = r.getCell(i + 1);
    const a = align[i] ?? 'left';
    const f = fills[i] ?? C.ink;
    c.value = label;
    c.font = { bold: true, size: 10, color: { argb: C.white } };
    c.fill = solid(f);
    c.alignment = { vertical: 'middle', horizontal: a, wrapText: true, indent: a === 'left' ? 1 : 0 };
    c.border = { left: edge(f), right: edge(f) };
  });
  r.height = 32;
}

/** Linhas de dados: borda fina, faixas alternadas e alinhamento vertical. */
function body(ws: Sheet, from: number, to: number, cols: number, zebra = true) {
  for (let r = from; r <= to; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= cols; c++) {
      const cell = row.getCell(c);
      cell.border = { ...cell.border, bottom: edge() };
      if (zebra && (r - from) % 2 === 1 && !cell.fill) cell.fill = solid(C.zebra);
      cell.alignment = { vertical: 'middle', wrapText: true, ...cell.alignment };
      if (!cell.font || cell.font.size == null) cell.font = { size: 10, color: { argb: C.ink }, ...(cell.font ?? {}) };
    }
  }
}

function highlight(row: ExcelJS.Row, cols: number) {
  for (let c = 1; c <= cols; c++) {
    const cell = row.getCell(c);
    cell.fill = solid(C.petrolSoft);
    cell.font = { ...(cell.font ?? {}), size: 10, bold: true, color: { argb: C.ink } };
  }
  row.getCell(1).border = { ...row.getCell(1).border, left: edge(C.petrol, 'thick') };
}

function note(ws: Sheet, row: number, text: string, span: number, height = 0): number {
  const c = ws.getCell(row, 1);
  c.value = text;
  c.font = { size: 9, color: { argb: C.ink3 } };
  c.alignment = { wrapText: true, vertical: 'top' };
  if (span > 1) ws.mergeCells(row, 1, row, span);
  if (height) ws.getRow(row).height = height;
  return row + 1;
}

/** Linha de crédito no fim de cada aba. */
function credit(ws: Sheet, row: number, span: number) {
  const c = ws.getCell(row + 1, 1);
  c.value = `Desenvolvido pela ${CREDIT}`;
  c.font = { size: 8, color: { argb: C.muted } };
  if (span > 1) ws.mergeCells(row + 1, 1, row + 1, span);
}

function fmtCells(row: ExcelJS.Row, cols: number[], numFmt: string, align: 'right' | 'center' = 'right') {
  for (const c of cols) {
    const cell = row.getCell(c);
    cell.numFmt = numFmt;
    cell.alignment = { vertical: 'middle', horizontal: align };
  }
}

function widths(ws: Sheet, w: number[]) {
  w.forEach((width, i) => (ws.getColumn(i + 1).width = width));
}

/** Altura aproximada para texto com quebra de linha (o Excel não ajusta células mescladas sozinho). */
function fitHeight(text: string, charsPerLine: number, lineHeight = 14): number {
  const lines = text.split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / charsPerLine)), 0);
  return Math.max(18, lines * lineHeight + 6);
}

const impactValue = (v: number | null) => v ?? 'Depende das vendas';

function kindLabel(w: WorkerDef): string {
  if (w.kind === 'owner') return 'Proprietário(a)';
  if (w.kind === 'hireFull') return `Contratar, integral ${w.weeklyMin / 60}h`;
  if (w.kind === 'hirePart') return `Contratar, parcial ${w.weeklyMin / 60}h`;
  return `${w.weeklyMin / 60}h por semana`;
}

const isHire = (w: { kind: string }) => w.kind === 'hireFull' || w.kind === 'hirePart';
const cap = (s: string) => s.replace(/^./, (x) => x.toUpperCase());
const round1 = (v: number) => Math.round(v * 10) / 10;

function stamp(input: SimInput, createdAt?: string | number): string {
  const seg = SEGMENTS.find((s) => s.id === input.segment)?.label ?? 'Empresa';
  const staff = input.roles.reduce((a, r) => a + r.count, 0);
  const when = new Date(createdAt ?? Date.now()).toLocaleDateString('pt-BR');
  return `${seg}, ${staff} funcionários. Gerado em ${when}.`;
}

/* ---------------- Escala da semana ---------------- */

function shiftRich(s: Shift): Rich[] {
  const parts: Rich[] = [{ text: `${hhmm(shiftBegin(s))}–${hhmm(shiftEnd(s))}`, font: { bold: true, size: 10, color: { argb: C.ink } } }];
  if (s.lunch) {
    const kind = s.lunch > LEGAL.shortBreak ? 'almoço' : 'pausa';
    parts.push({ text: `\n${kind} ${hhmm(s.lunchStart)}–${hhmm(s.lunchStart + s.lunch)}`, font: { size: 8, color: { argb: C.ink3 } } });
  }
  const ot = s.otBefore + s.otAfter;
  if (ot) parts.push({ text: `\n+${duration(ot / 60)} extra`, font: { size: 8, bold: true, color: { argb: C.warn } } });
  return parts;
}

function scheduleSheet(wb: ExcelJS.Workbook, input: SimInput, r: StrategyResult, hours: number, createdAt?: string | number) {
  const ws = newSheet(wb, 'Escala da semana');
  const { ctx } = evaluateResult(input, r);
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => ctx.windows[d] !== null || r.plan.shifts.some((row) => row[d]));
  const cols = 3 + days.length;
  let row = banner(
    ws,
    `Escala da semana: ${STRATEGIES[r.strategy].name}, jornada de ${hours}h`,
    `${stamp(input, createdAt)} Entrada e saída de cada pessoa; abaixo do horário, o intervalo e as horas extras.`,
    cols,
  );
  header(
    ws,
    row,
    ['Funcionário', 'Vínculo', ...days.map((d) => (ctx.windows[d] ? `${DAY_SHORT[d]}\n${hhmm(ctx.windows[d]!.ws)}–${hhmm(ctx.windows[d]!.we)}` : `${DAY_SHORT[d]}\nfechado`)), 'Horas na semana'],
    ['left', 'left', ...days.map((): Align => 'center'), 'right'],
  );
  const head = row;
  ws.getRow(head).height = 36;
  row++;
  const first = row;
  r.plan.workers.forEach((w, wi) => {
    const shifts = r.plan.shifts[wi];
    const total = shifts.reduce((a, s) => a + (s ? s.work + s.otBefore + s.otAfter : 0), 0);
    const line = ws.getRow(row);
    line.getCell(1).value = w.name;
    line.getCell(1).font = { bold: true, size: 10, color: { argb: C.ink } };
    line.getCell(2).value = kindLabel(w);
    line.getCell(2).font = { size: 9, color: { argb: isHire(w) ? C.warn : C.ink3 }, bold: isHire(w) };
    let lines = 1;
    days.forEach((d, k) => {
      const cell = line.getCell(3 + k);
      const s = shifts[d];
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      if (s) {
        const rich = shiftRich(s);
        lines = Math.max(lines, rich.length);
        cell.value = { richText: rich };
        cell.font = { size: 10 };
      } else {
        cell.value = 'Folga';
        cell.font = { size: 9, color: { argb: C.muted } };
        cell.fill = solid(C.mist);
      }
      cell.border = { left: edge(), right: edge() };
    });
    const tot = line.getCell(cols);
    tot.value = round1(total / 60);
    tot.font = { bold: true, size: 10, color: { argb: C.ink } };
    fmtCells(line, [cols], HOURS);
    line.height = lines * 13 + 10;
    if (isHire(w)) line.getCell(1).border = { left: edge(C.warn, 'thick') };
    row++;
  });
  body(ws, first, row - 1, cols, false);

  const foot = ws.getRow(row);
  foot.getCell(1).value = 'Pessoas trabalhando';
  days.forEach((d, k) => {
    const c = foot.getCell(3 + k);
    c.value = r.plan.shifts.filter((s) => s[d]).length;
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  for (let c = 1; c <= cols; c++) {
    const cell = foot.getCell(c);
    cell.font = { bold: true, size: 10, color: { argb: C.ink } };
    cell.border = { top: edge(C.ink, 'medium') };
    cell.fill = solid(C.mist);
  }
  foot.height = 22;
  row += 2;
  row = note(ws, row, 'Folga: dia de descanso. Borda laranja: contratação sugerida. Em laranja abaixo do horário: horas extras do dia.', cols, 18);
  credit(ws, row, cols);

  widths(ws, [26, 22, ...days.map(() => 16), 13]);
  ws.views = [{ showGridLines: false, state: 'frozen', xSplit: 1, ySplit: head }];
  ws.pageSetup.printTitlesRow = `${head}:${head}`;
}

/* ---------------- Planilha completa ---------------- */

export async function exportWorkbook(
  input: SimInput,
  result: SimulationResult,
  opts: { hours: number; strategy: StrategyResult; only: 'all' | 'schedule' },
) {
  const wb = newBook();

  if (opts.only === 'schedule') {
    scheduleSheet(wb, input, opts.strategy, opts.hours, result.createdAt);
    await save(wb, `escala-semana-${opts.hours}h.xlsx`);
    return;
  }

  const fin = resolveFinance(input.finance);
  const journeys = result.journeys;

  /* Resumo */
  {
    const ws = newSheet(wb, 'Resumo', false, C.ink);
    const span = 1 + journeys.length;
    let row = banner(ws, 'Diagnóstico da jornada de trabalho', `${stamp(input, result.createdAt)} Valores estimados: confirme com seu contador e com a convenção coletiva.`, span);
    row = section(ws, row, 'Indicadores por jornada', span);
    header(
      ws,
      row,
      ['Indicador', ...journeys.map((j) => `${j.hours}h\n${journeyByHours(j.hours).period}`)],
      ['left', ...journeys.map((): Align => 'right')],
      [undefined, ...journeys.map((j) => (j.hours === opts.hours ? C.petrol : undefined))],
    );
    ws.getRow(row).height = 36;
    row++;
    const first = row;
    const recs = journeys.map(recOf);
    const lines: [string, (k: number) => ExcelJS.CellValue, string?][] = [
      ['Melhor alternativa', (k) => STRATEGIES[recs[k].strategy].name],
      ['Cobertura do atendimento', (k) => recs[k].metrics.coverage, PCT1],
      ['Horas extras por semana', (k) => recs[k].metrics.overtimeHoursWeek, HOURS],
      ['Novas contratações', (k) => recs[k].metrics.hiresFull + recs[k].metrics.hiresPart, '0'],
      ['Aumento mensal estimado', (k) => impactValue(recs[k].impact), MONEY],
      ['Aumento em 12 meses', (k) => (recs[k].impact == null ? 'Depende das vendas' : recs[k].impact! * 12), MONEY],
    ];
    for (const [label, get, fmt] of lines) {
      const r = ws.getRow(row);
      r.getCell(1).value = label;
      journeys.forEach((_, k) => {
        const c = r.getCell(2 + k);
        c.value = get(k);
        c.alignment = { horizontal: 'right', vertical: 'middle' };
        if (fmt) c.numFmt = fmt;
        c.font = { size: label.startsWith('Aumento mensal') ? 11 : 10, bold: label.startsWith('Aumento mensal'), color: { argb: C.ink } };
      });
      r.height = 20;
      row++;
    }
    body(ws, first, row - 1, span);
    row++;

    row = section(ws, row, 'O que fazer em cada jornada', span);
    for (const j of journeys) {
      const v = recommendation(input, j);
      const r = ws.getRow(row);
      r.getCell(1).value = `${j.hours}h, ${journeyByHours(j.hours).period.toLowerCase()}`;
      r.getCell(1).font = { bold: true, size: 10, color: { argb: C.petrol } };
      r.getCell(1).alignment = { vertical: 'top', indent: 1 };
      const text = [v.title, ...v.actions.map((a) => `•  ${a}`), ...(v.closing ? [v.closing] : [])].join('\n');
      const rich: Rich[] = [
        { text: v.title, font: { bold: true, size: 10, color: { argb: C.ink } } },
        { text: v.actions.map((a) => `\n•  ${a}`).join(''), font: { size: 10, color: { argb: C.ink } } },
      ];
      if (v.closing) rich.push({ text: `\n${v.closing}`, font: { size: 9, color: { argb: C.ink3 } } });
      r.getCell(2).value = { richText: rich };
      r.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      ws.mergeCells(row, 2, row, span);
      r.height = fitHeight(text, 24 * journeys.length);
      for (let c = 1; c <= span; c++) {
        r.getCell(c).border = { bottom: edge() };
        if (j.hours === opts.hours) r.getCell(c).fill = solid(C.petrolSoft);
      }
      row++;
    }
    credit(ws, row, span);
    widths(ws, [30, ...journeys.map(() => 26)]);
  }

  /* Comparativo */
  {
    const ws = newSheet(wb, 'Comparativo');
    const labels = [
      'Jornada',
      'Alternativa',
      'Permitida por você',
      'Cobertura',
      'Horas descobertas por semana',
      'Horas extras por semana',
      'Custo das horas extras por mês',
      'Contratações integrais',
      'Contratações parciais',
      'Custo das contratações por mês',
      'Horas a menos de funcionamento por semana',
      'Margem perdida por mês',
      'Impacto mensal',
      'Impacto em 12 meses',
      'Avaliação',
    ];
    const cols = labels.length;
    let row = banner(
      ws,
      'Comparativo financeiro: 3 jornadas e 6 alternativas',
      `${stamp(input, result.createdAt)} Linhas em verde: a alternativa recomendada em cada jornada. Impacto comparado com a folha de pagamento atual.`,
      cols,
    );
    header(ws, row, labels, ['center', 'left', 'center', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'left']);
    ws.getRow(row).height = 46;
    const head = row;
    row++;
    const first = row;
    for (const j of journeys) {
      STRATEGY_ORDER.forEach((id, k) => {
        const r = j.strategies.find((s) => s.strategy === id)!;
        const m = r.metrics;
        const line = ws.getRow(row);
        line.values = [
          `${j.hours}h`,
          STRATEGIES[id].name,
          r.allowed ? 'Sim' : 'Não',
          m.coverage,
          m.shortageHoursWeek,
          m.overtimeHoursWeek,
          m.otCost,
          m.hiresFull,
          m.hiresPart,
          m.hireCost,
          m.trimmedMinutesWeek / 60,
          m.lostMargin ?? (m.trimmedMinutesWeek ? 'Não informado' : 0),
          impactValue(r.impact),
          r.impact == null ? 'Depende das vendas' : r.impact * 12,
          assess(r, j, fin.budget).label,
        ];
        line.height = 20;
        fmtCells(line, [4], PCT1);
        fmtCells(line, [5, 6, 11], HOURS);
        fmtCells(line, [7, 10, 12, 13, 14], MONEY);
        fmtCells(line, [8, 9], '0');
        fmtCells(line, [1, 3], '@', 'center');
        line.getCell(3).font = { size: 10, color: { argb: r.allowed ? C.ink : C.muted } };
        line.getCell(13).font = { bold: true, size: 10, color: { argb: C.ink } };
        if (id === j.recommended) highlight(line, cols);
        if (k === 0) for (let c = 1; c <= cols; c++) line.getCell(c).border = { ...line.getCell(c).border, top: edge(C.ink, 'medium') };
        row++;
      });
    }
    body(ws, first, row - 1, cols, false);
    credit(ws, row, cols);
    widths(ws, [9, 26, 11, 11, 13, 12, 14, 12, 12, 14, 15, 14, 14, 15, 34]);
    ws.autoFilter = { from: { row: head, column: 1 }, to: { row: row - 1, column: cols } };
    ws.views = [{ showGridLines: false, state: 'frozen', xSplit: 2, ySplit: head }];
    ws.pageSetup.printTitlesRow = `${head}:${head}`;
  }

  /* Escala da semana */
  scheduleSheet(wb, input, opts.strategy, opts.hours, result.createdAt);

  /* Horários críticos */
  {
    const ws = newSheet(wb, 'Horários críticos', false);
    const j = journeys.find((x) => x.hours === opts.hours)!;
    const reorg = j.strategies.find((s) => s.strategy === 'reorg')!;
    const before = evaluateResult(input, reorg).ev;
    const after = evaluateResult(input, opts.strategy).ev;
    const name = STRATEGIES[opts.strategy.strategy].name;
    const cols = 5;
    let row = banner(ws, `Horários críticos na jornada de ${opts.hours}h`, `${stamp(input, result.createdAt)} Alternativa analisada: ${name}.`, cols);

    row = section(ws, row, 'Onde falta e onde sobra gente', cols);
    header(ws, row, ['Situação', 'Dia e horário', 'Pessoas (no máximo)'], ['left', 'left', 'right']);
    row++;
    const first = row;
    const blocks: [string, ReturnType<typeof criticalBlocks>, string][] = [
      ['Falta gente, só reorganizando', criticalBlocks(before, 'short'), C.warn],
      [`Ainda falta, com ${name.toLowerCase()}`, criticalBlocks(after, 'short'), C.warn],
      [`Sobra gente, com ${name.toLowerCase()}`, criticalBlocks(after, 'surplus'), C.petrol],
    ];
    for (const [label, list, color] of blocks) {
      if (!list.length) {
        const line = ws.getRow(row);
        line.values = [label, 'Nenhum horário', ''];
        line.getCell(2).font = { size: 10, color: { argb: C.ink3 } };
        row++;
        continue;
      }
      for (const b of list) {
        const line = ws.getRow(row);
        line.values = [label, blockLabel(b), round1(b.amount)];
        fmtCells(line, [3], PEOPLE);
        line.getCell(3).font = { bold: true, size: 10, color: { argb: color } };
        row++;
      }
    }
    body(ws, first, row - 1, 3);
    mergeColumn(ws, first, row - 1, 1);
    row++;

    row = section(ws, row, `Hora a hora, com ${name.toLowerCase()} (média de pessoas)`, cols);
    header(ws, row, ['Dia', 'Hora', 'Necessárias', 'Na escala', 'Diferença'], ['left', 'left', 'right', 'right', 'right']);
    const head = row;
    row++;
    const start = row;
    after.hours.forEach((day, d) =>
      day.forEach((c, h) => {
        if (c.demand <= 0 && c.staff <= 0) return;
        const diff = round1(c.staff - c.demand);
        const line = ws.getRow(row);
        line.values = [cap(DAY_LONG[d]), `${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00`, round1(c.demand), round1(c.staff), diff];
        fmtCells(line, [3, 4], PEOPLE);
        fmtCells(line, [5], '+0.0;-0.0;0');
        const cell = line.getCell(5);
        if (diff <= -0.5) {
          cell.fill = solid(C.warnSoft);
          cell.font = { bold: true, size: 10, color: { argb: C.warn } };
        } else if (diff >= 1) {
          cell.fill = solid(C.petrolSoft);
          cell.font = { size: 10, color: { argb: C.petrol } };
        }
        row++;
      }),
    );
    body(ws, start, row - 1, cols);
    ws.autoFilter = { from: { row: head, column: 1 }, to: { row: row - 1, column: cols } };
    row++;
    row = note(ws, row, 'Diferença negativa (laranja): falta gente nessa hora. Positiva (verde): sobra pelo menos uma pessoa.', cols, 18);
    credit(ws, row, cols);
    widths(ws, [34, 24, 18, 12, 12]);
  }

  /* Plano de adequação */
  {
    const ws = newSheet(wb, 'Plano de adequação', false);
    const cols = 4;
    let row = banner(ws, 'Plano de adequação', `${stamp(input, result.createdAt)} O que fazer em cada etapa da redução da jornada.`, cols);
    header(ws, row, ['Quando', 'Jornada', 'O que fazer', 'Impacto mensal'], ['left', 'center', 'left', 'right']);
    const head = row;
    row++;
    const first = row;
    for (const p of adequacyPlan(input, journeys)) {
      const line = ws.getRow(row);
      line.getCell(1).value = p.period;
      line.getCell(1).font = { bold: true, size: 10, color: { argb: C.ink } };
      line.getCell(2).value = `${p.journey}h`;
      line.getCell(3).value = {
        richText: [
          { text: p.title, font: { bold: true, size: 10, color: { argb: C.ink } } },
          { text: p.actions.map((a) => `\n•  ${a}`).join(''), font: { size: 10, color: { argb: C.ink } } },
        ],
      };
      line.getCell(4).value = impactValue(p.impact);
      line.getCell(4).numFmt = MONEY;
      line.getCell(4).font = { bold: true, size: 10, color: { argb: C.ink } };
      line.height = fitHeight([p.title, ...p.actions.map((a) => `•  ${a}`)].join('\n'), 80);
      for (let c = 1; c <= cols; c++) line.getCell(c).alignment = { vertical: 'top', wrapText: true, horizontal: c === 4 ? 'right' : c === 2 ? 'center' : 'left', indent: c === 1 ? 1 : 0 };
      if (p.journey === opts.hours) line.getCell(1).border = { left: edge(C.petrol, 'thick') };
      row++;
    }
    body(ws, first, row - 1, cols, false);
    credit(ws, row, cols);
    widths(ws, [20, 10, 84, 18]);
    ws.views = [{ showGridLines: false, state: 'frozen', ySplit: head }];
  }

  /* Premissas */
  {
    const ws = newSheet(wb, 'Premissas', false, C.ink3);
    const cols = 5;
    let row = banner(ws, 'Premissas e dados informados', stamp(input, result.createdAt), cols);
    row = section(ws, row, 'Premissas do cálculo', cols);
    const facts: [string, ExcelJS.CellValue, string?][] = [
      ['Encargos sobre o salário', fin.charges, '0%'],
      ['Encargos estimados pelo simulador', fin.chargesAssumed ? 'Sim, não foram informados' : 'Não, informados por você'],
      ['Benefícios por nova contratação', fin.benefits, MONEY],
      ['Adicional de horas extras', fin.otPct, '0%'],
      ['Adicional aos domingos', 1, '0%'],
      ['Reflexo das extras no DSR', 1 / 6, '0.0%'],
      ['Margem de contribuição', fin.margin ?? 'Não informada', '0%'],
      ['Faturamento médio por mês', fin.monthlyRevenue ?? 'Não informado', MONEY],
      ['Vendas na primeira hora', fin.firstHourSales ?? 'Não informado', MONEY],
      ['Vendas na última hora', fin.lastHourSales ?? 'Não informado', MONEY],
      ['Orçamento mensal disponível', fin.budget ?? 'Não informado', MONEY],
      ['Semanas por mês', 52 / 12, '0.00'],
    ];
    const first = row;
    for (const [k, v, fmt] of facts) {
      const line = ws.getRow(row);
      line.getCell(1).value = k;
      line.getCell(2).value = v;
      if (fmt && typeof v === 'number') line.getCell(2).numFmt = fmt;
      line.getCell(2).alignment = { horizontal: 'right', vertical: 'middle' };
      line.getCell(2).font = { bold: typeof v === 'number', size: 10, color: { argb: typeof v === 'number' ? C.ink : C.ink3 } };
      ws.mergeCells(row, 2, row, 3);
      line.height = 19;
      row++;
    }
    body(ws, first, row - 1, 3);
    row++;
    row = section(ws, row, 'Equipe informada', cols);
    header(ws, row, ['Função', 'Pessoas', 'Salário', 'Jornada atual', 'Só faz esta função'], ['left', 'right', 'right', 'right', 'center']);
    row++;
    const start = row;
    input.roles.forEach((r) => {
      const line = ws.getRow(row);
      line.values = [r.name, r.count, r.salary, `${r.hours}h`, r.exclusive ? 'Sim' : 'Não'];
      fmtCells(line, [2], '0');
      fmtCells(line, [3], MONEY);
      fmtCells(line, [4], '@');
      fmtCells(line, [5], '@', 'center');
      row++;
    });
    body(ws, start, row - 1, cols);
    row++;
    row = note(
      ws,
      row,
      'Salários mantidos na redução da jornada. Valor da hora pelo divisor 220, 210 ou 200. Os encargos são uma média: o cálculo não é exato e serve apenas como demonstração. Confirme os valores com o seu contador e com a convenção coletiva da sua categoria.',
      cols,
      30,
    );
    credit(ws, row, cols);
    widths(ws, [36, 14, 16, 14, 18]);
  }

  await save(wb, `escala-clara-comparativo.xlsx`);
}

/** Mescla células iguais e vizinhas de uma coluna (rótulos repetidos). */
function mergeColumn(ws: Sheet, from: number, to: number, col: number) {
  let s = from;
  for (let r = from + 1; r <= to + 1; r++) {
    if (r <= to && ws.getCell(r, col).value === ws.getCell(s, col).value) continue;
    if (r - 1 > s) {
      ws.mergeCells(s, col, r - 1, col);
      ws.getCell(s, col).alignment = { vertical: 'middle', wrapText: true };
    }
    s = r;
  }
}

/* ---------------- Escala mês a mês ---------------- */

const DOW_LETTER = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];

/** Uma aba por mês: linhas são pessoas, colunas são dias; mais uma aba com os feriados e avisos. */
export async function exportMonthlyWorkbook(input: SimInput, res: MonthlyResult) {
  const wb = newBook();
  for (const m of res.months) monthSheet(wb, input, res, m);
  holidaySheet(wb, input, res);
  await save(wb, `escala-mensal-${res.from.slice(0, 7)}.xlsx`);
}

function monthSheet(wb: ExcelJS.Workbook, input: SimInput, res: MonthlyResult, m: MonthSchedule) {
  const ws = newSheet(wb, m.label.replace(' de ', ' '));
  const nd = m.days.length;
  const cols = 1 + nd + 3;
  const journeys = [...new Set(m.journeys)].map((h) => `${h}h`).join(' e ');
  let row = banner(
    ws,
    `Escala de ${m.label.toLowerCase()}${m.partialFrom ? `, a partir de ${shortDate(m.partialFrom)}` : ''}`,
    `${stamp(input)} Jornada de ${journeys}. Em cada dia, a entrada em cima e a saída embaixo.`,
    cols,
  );

  // Indicadores do mês, em blocos
  const kpis: [string, number, string][] = [
    ['Cobertura do atendimento', m.coverage, PCT1],
    ['Horas extras', m.otCost, MONEY],
    ['Feriados pagos em dobro', m.holidayCost, MONEY],
    ['Contratações', m.hireCost, MONEY],
  ];
  const blockW = Math.max(4, Math.floor(nd / 4));
  ws.getCell(row, 1).value = 'Custos e cobertura do mês';
  ws.getCell(row, 1).font = { size: 9, bold: true, color: { argb: C.petrol } };
  kpis.forEach(([label, value, fmt], k) => {
    const c0 = 2 + k * blockW;
    const c1 = c0 + blockW - 2;
    const l = ws.getCell(row, c0);
    l.value = label;
    l.font = { size: 9, color: { argb: C.ink3 } };
    const v = ws.getCell(row + 1, c0);
    v.value = value;
    v.numFmt = fmt;
    v.font = { size: 14, bold: true, color: { argb: C.ink } };
    v.alignment = { horizontal: 'left' };
    ws.mergeCells(row, c0, row, c1);
    ws.mergeCells(row + 1, c0, row + 1, c1);
    for (let c = c0; c <= c1; c++) ws.getCell(row, c).border = { top: edge(C.petrol, 'medium') };
  });
  ws.getRow(row + 1).height = 22;
  row += 3;

  header(
    ws,
    row,
    ['Funcionário', ...m.days.map((d) => `${Number(d.date.slice(8))}\n${DOW_LETTER[d.dow]}`), 'Horas no mês', 'Domingos', 'Horas em feriado'],
    ['left', ...m.days.map((): Align => 'center'), 'right', 'center', 'right'],
    [undefined, ...m.days.map((d) => (d.holiday ? C.warn : d.dow === 6 ? C.ink2 : C.ink))],
  );
  const head = row;
  ws.getRow(head).height = 34;
  m.days.forEach((d, k) => {
    if (d.holiday) ws.getCell(head, k + 2).note = d.holiday.name;
  });
  row++;

  res.rows.forEach((r, ri) => {
    if (m.cells[ri].every((c) => c.st === 'absent')) return;
    const t = m.totals[ri];
    const line = ws.getRow(row);
    line.getCell(1).value = r.name;
    line.getCell(1).font = { bold: true, size: 10, color: { argb: C.ink } };
    line.getCell(1).alignment = { vertical: 'middle' };
    m.cells[ri].forEach((c, k) => {
      const d = m.days[k];
      const cell = line.getCell(k + 2);
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      let font: Partial<ExcelJS.Font> = { size: 8, color: { argb: C.ink } };
      let bg: string | null = d.holiday ? C.warnSoft : d.dow === 6 ? C.mist : null;
      if (c.st === 'work' && c.s) {
        cell.value = `${hhmm(shiftBegin(c.s))}\n${hhmm(shiftEnd(c.s))}`;
        if (c.hw) font = { size: 8, bold: true, color: { argb: C.warn } };
      } else if (c.st === 'off' && c.comp) {
        cell.value = 'Folga\nferiado';
        cell.note = `Folga compensatória do feriado de ${shortDate(c.comp)}`;
        font = { size: 7, bold: true, color: { argb: C.warn } };
        bg = C.warnSoft;
      } else if (c.st === 'off') {
        cell.value = 'Folga';
        font = { size: 7, color: { argb: C.muted } };
        bg = bg ?? C.zebra;
      } else if (c.st === 'holiday') {
        cell.value = 'Feriado';
        font = { size: 7, color: { argb: C.warn } };
      } else if (c.st === 'closed') {
        cell.value = '–';
        font = { size: 8, color: { argb: C.muted } };
      } else {
        cell.value = '';
        bg = C.mist;
      }
      cell.font = font;
      if (bg) cell.fill = solid(bg);
      cell.border = { left: d.dow === 0 ? edge(C.ink2, 'medium') : edge(), right: edge(), bottom: edge() };
    });
    const hours = line.getCell(nd + 2);
    hours.value = round1(t.workMin / 60);
    hours.numFmt = HOURS;
    hours.font = { bold: true, size: 10, color: { argb: C.ink } };
    line.getCell(nd + 3).value = t.sundays;
    line.getCell(nd + 3).font = { size: 10, color: { argb: C.ink } };
    line.getCell(nd + 3).alignment = { horizontal: 'center', vertical: 'middle' };
    const hol = line.getCell(nd + 4);
    hol.value = round1(t.holidayMin / 60);
    hol.numFmt = HOURS;
    hol.font = { bold: t.holidayMin > 0, size: 10, color: { argb: t.holidayMin > 0 ? C.warn : C.ink } };
    for (const c of [nd + 2, nd + 4]) line.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' };
    for (const c of [1, nd + 2, nd + 3, nd + 4]) line.getCell(c).border = { ...line.getCell(c).border, bottom: edge() };
    if (isHire(r)) line.getCell(1).border = { left: edge(C.warn, 'thick'), bottom: edge() };
    line.height = 28;
    row++;
  });

  // Pessoas trabalhando por dia
  const foot = ws.getRow(row);
  foot.getCell(1).value = 'Pessoas trabalhando';
  m.days.forEach((_, k) => {
    const c = foot.getCell(k + 2);
    c.value = m.cells.reduce((a, rowCells) => a + (rowCells[k].st === 'work' ? 1 : 0), 0);
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  for (let c = 1; c <= cols; c++) {
    const cell = foot.getCell(c);
    cell.font = { bold: true, size: 9, color: { argb: C.ink } };
    cell.fill = solid(C.mist);
    cell.border = { top: edge(C.ink, 'medium') };
  }
  foot.height = 20;
  row += 2;

  row = note(
    ws,
    row,
    `Folga: descanso da semana. Feriado: descanso remunerado. –: empresa fechada. Horário em laranja: trabalha no feriado.${m.cells.some((r) => r.some((c) => c.comp)) ? ' Folga feriado: folga que compensa o feriado trabalhado na mesma semana.' : ''} Colunas em cinza: domingos. Borda laranja no nome: contratação sugerida.`,
    cols,
    28,
  );
  const holidays = m.days.filter((d) => d.holiday);
  if (holidays.length) {
    row = note(ws, row, `Feriados do mês: ${holidays.map((d) => `${shortDate(d.date)} ${d.holiday!.name} (${ACTION_LABEL[d.holiday!.action].toLowerCase()})`).join('; ')}.`, cols, 28);
  }
  if (m.holidayPay.length) {
    row = note(ws, row, 'Quem trabalha em cada feriado pago em dobro, com as horas e o valor de cada pessoa, está na aba Feriados e avisos.', cols, 18);
  }
  credit(ws, row, cols);

  widths(ws, [24, ...m.days.map(() => 6.3), 12, 10, 12]);
  ws.views = [{ showGridLines: false, state: 'frozen', xSplit: 1, ySplit: head }];
  ws.pageSetup.printTitlesRow = `${head}:${head}`;
  ws.pageSetup.margins = { left: 0.25, right: 0.25, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.25 };
}

function holidaySheet(wb: ExcelJS.Workbook, input: SimInput, res: MonthlyResult) {
  const ws = newSheet(wb, 'Feriados e avisos', false, C.warn);
  const cols = 6;
  let row = banner(
    ws,
    `Feriados de ${shortDate(res.from)}/${res.from.slice(0, 4)} a ${shortDate(res.to)}/${res.to.slice(0, 4)}`,
    'O que a empresa faz em cada feriado do período e os avisos da escala.',
    cols,
  );
  header(ws, row, ['Data', 'Dia', 'Feriado', 'Abrangência', 'O que a empresa faz', 'Horário'], ['left', 'left', 'left', 'left', 'left', 'center']);
  const head = row;
  row++;
  const first = row;
  for (const h of res.holidays) {
    const d = dayIndexOf(h.date);
    const opens = h.action === 'openFolga' || h.action === 'openDouble';
    const day = input.operation.days[d];
    const line = ws.getRow(row);
    line.values = [
      `${shortDate(h.date)}/${h.date.slice(0, 4)}`,
      DAY_LONG[d],
      h.name,
      SCOPE_LABEL[h.scope],
      day.open ? ACTION_LABEL[h.action] : 'Já fecha nesse dia',
      opens && day.open ? `${hhmm(h.start ?? day.start)}–${hhmm(h.end ?? day.end)}` : '',
    ];
    line.getCell(1).font = { bold: true, size: 10, color: { argb: C.ink } };
    line.getCell(5).font = { size: 10, bold: opens, color: { argb: opens ? C.warn : C.ink } };
    line.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' };
    line.height = 20;
    row++;
  }
  if (!res.holidays.length) {
    ws.getCell(row, 1).value = 'Nenhum feriado no período.';
    row++;
  }
  body(ws, first, row - 1, cols);
  row++;
  if (res.holidays.some((h) => h.action === 'openFolga')) {
    row = note(ws, row, `Folga de quem trabalha em feriado aberto com folga: ${COMP_RULE_LABEL[res.compRule].toLowerCase()}. ${COMP_RULE_HINT[res.compRule]}`, cols, 30);
    row++;
  }

  // Feriados pagos em dobro: quem trabalha, quantas horas e quanto custa a mais.
  const pays = res.months.flatMap((m) => m.holidayPay);
  if (pays.length) {
    row = section(ws, row, 'Feriados pagos em dobro', cols);
    row = note(
      ws,
      row,
      `Sem folga compensatória dentro do prazo, o dia trabalhado no feriado é pago em dobro (Lei 605/1949, art. 9º): o salário do mês já cobre a primeira vez, e esta conta é a segunda. Hora com encargos = salário por hora × (1 + ${Math.round(pays[0].charges * 100)}% de encargos). Horas extras feitas no feriado entram em Horas extras, com adicional de 100%.`,
      cols,
      44,
    );
    header(ws, row, ['Data', 'Turno', 'Pessoa', 'Horas no feriado', 'Hora com encargos', 'Pago a mais'], ['left', 'center', 'left', 'right', 'right', 'right']);
    row++;
    for (const h of pays) {
      const from = row;
      for (const p of h.people) {
        const line = ws.getRow(row);
        line.getCell(1).value = `${shortDate(h.date)}/${h.date.slice(0, 4)}`;
        line.getCell(2).value = `${hhmm(p.begin)}–${hhmm(p.end)}`;
        line.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
        line.getCell(3).value = p.name;
        line.getCell(4).value = p.minutes / 1440;
        line.getCell(5).value = p.hourCost;
        line.getCell(6).value = { formula: `D${row}*24*E${row}`, result: p.cost };
        fmtCells(line, [4], DURATION);
        fmtCells(line, [5], MONEY2);
        fmtCells(line, [6], MONEY);
        line.height = 18;
        row++;
      }
      body(ws, from, row - 1, cols);
      const tot = ws.getRow(row);
      tot.getCell(1).value = `${shortDate(h.date)}/${h.date.slice(0, 4)}`;
      tot.getCell(3).value = `Total: ${h.name}, ${h.people.length} ${h.people.length === 1 ? 'pessoa' : 'pessoas'}`;
      tot.getCell(4).value = h.people.length
        ? { formula: `SUM(D${from}:D${row - 1})`, result: h.people.reduce((a, p) => a + p.minutes, 0) / 1440 }
        : 0;
      tot.getCell(6).value = h.people.length ? { formula: `SUM(F${from}:F${row - 1})`, result: h.total } : 0;
      fmtCells(tot, [4], DURATION);
      fmtCells(tot, [6], MONEY);
      highlight(tot, cols);
      for (let c = 1; c <= cols; c++) tot.getCell(c).border = { ...tot.getCell(c).border, bottom: edge(C.ink, 'medium') };
      tot.height = 20;
      row++;
    }
    row++;
  }

  if (res.alerts.length) {
    row = section(ws, row, 'Avisos da escala', cols);
    for (const a of res.alerts) {
      const c = ws.getCell(row, 1);
      c.value = a;
      c.font = { size: 10, color: { argb: C.ink } };
      c.fill = solid(C.warnSoft);
      c.alignment = { wrapText: true, vertical: 'middle', indent: 1 };
      c.border = { left: edge(C.warn, 'thick') };
      ws.mergeCells(row, 1, row, cols);
      ws.getRow(row).height = fitHeight(a, 110);
      row++;
    }
  }
  credit(ws, row, cols);
  widths(ws, [14, 16, 40, 16, 34, 14]);
  ws.views = [{ showGridLines: false, state: 'frozen', ySplit: head }];
}
