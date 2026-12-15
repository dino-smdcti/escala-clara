/// <reference lib="webworker" />
import { simulate } from '../domain/engine';
import { generateMonthly, type MonthlyRequest } from '../domain/monthly';
import type { SimInput } from '../domain/types';

type Msg = { id: number; kind?: 'simulate'; input: SimInput } | { id: number; kind: 'monthly'; request: MonthlyRequest };

self.onmessage = (e: MessageEvent<Msg>) => {
  const msg = e.data;
  const { id } = msg;
  try {
    if (msg.kind === 'monthly') {
      const result = generateMonthly(msg.request, (done, total) => self.postMessage({ id, type: 'progress', done, total, label: 'Montando as semanas com feriado' }));
      self.postMessage({ id, type: 'done', result });
      return;
    }
    const result = simulate(msg.input, {
      onProgress: (done, total, label) => self.postMessage({ id, type: 'progress', done, total, label }),
    });
    self.postMessage({ id, type: 'done', result });
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
