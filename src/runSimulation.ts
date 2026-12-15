import type { MonthlyRequest, MonthlyResult } from './domain/monthly';
import type { SimInput, SimulationResult } from './domain/types';

let seq = 0;

function runInWorker<T>(message: object, onProgress?: (fraction: number, label: string) => void): Promise<T> {
  const id = ++seq;
  const worker = new Worker(new URL('./worker/solver.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.id !== id) return;
      if (msg.type === 'progress') onProgress?.(msg.done / msg.total, msg.label);
      else if (msg.type === 'done') {
        worker.terminate();
        resolve(msg.result as T);
      } else if (msg.type === 'error') {
        worker.terminate();
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'Falha ao calcular a simulação.'));
    };
    worker.postMessage({ id, ...message });
  });
}

/** Roda a simulação num Web Worker para não travar a tela. Nada sai do navegador. */
export function runSimulation(input: SimInput, onProgress?: (fraction: number, label: string) => void): Promise<SimulationResult> {
  return runInWorker<SimulationResult>({ kind: 'simulate', input }, onProgress);
}

/** Monta a escala mês a mês, também fora da tela principal. */
export function runMonthly(request: MonthlyRequest, onProgress?: (fraction: number, label: string) => void): Promise<MonthlyResult> {
  return runInWorker<MonthlyResult>({ kind: 'monthly', request }, onProgress);
}
