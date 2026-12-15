import { useCallback, useState } from 'react';
import { Landing } from './components/Landing';
import { Results } from './components/results/Results';
import { Logo } from './components/ui';
import { CREDIT_ORG, CREDIT_ORG_NAME, CREDIT_PLACE, CREDIT_YEAR } from './domain/credit';
import { Wizard, type Update } from './components/Wizard';
import { exampleInput, presetFor } from './domain/presets';
import { defaultCalendar, type CalendarSettings } from './domain/calendar';
import type { SimInput, SimulationResult } from './domain/types';
import { clearLocal, loadLocal, saveLocal } from './export/file';
import { runSimulation } from './runSimulation';

type View = 'landing' | 'wizard' | 'loading' | 'results';

export default function App() {
  const [view, setView] = useState<View>('landing');
  const [input, setInput] = useState<SimInput>(() => presetFor('loja'));
  const [step, setStep] = useState(0);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [progress, setProgress] = useState({ fraction: 0, label: '' });
  const [error, setError] = useState<string | null>(null);
  const [saved] = useState<SimInput | null>(() => loadLocal());
  const [remember, setRemember] = useState(() => saved !== null);
  const [calendar, setCalendar] = useState<CalendarSettings>(() => saved?.calendar ?? defaultCalendar());

  const changeCalendar = (c: CalendarSettings) => {
    setCalendar(c);
    if (remember) saveLocal({ ...input, calendar: c });
  };

  const update: Update = useCallback((fn) => {
    setInput((prev) => {
      const draft = structuredClone(prev);
      fn(draft);
      return draft;
    });
  }, []);

  const go = (v: View) => {
    setView(v);
    window.scrollTo({ top: 0 });
  };

  const calculate = async (data: SimInput, keep = remember) => {
    setError(null);
    setProgress({ fraction: 0, label: 'Preparando a simulação' });
    go('loading');
    if (keep) saveLocal({ ...data, calendar });
    else clearLocal();
    try {
      const res = await runSimulation(data, (fraction, label) => setProgress({ fraction, label }));
      setResult(res);
      go('results');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível calcular a simulação.');
      go('wizard');
    }
  };

  return (
    <>
      <header className="topbar screen-only">
        <div className="topbar-inner">
          <button className="brand" onClick={() => go('landing')} aria-label="Escala Clara, página inicial">
            <Logo />
            Escala Clara
          </button>
          <span className="spacer" />
          {view === 'results' && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setInput(presetFor('loja'));
                setStep(0);
                go('wizard');
              }}
            >
              Nova simulação
            </button>
          )}
        </div>
      </header>

      {view === 'landing' && (
        <Landing
          saved={saved}
          onStart={() => {
            setStep(0);
            go('wizard');
          }}
          onExample={() => {
            const ex = exampleInput();
            setInput(ex);
            setStep(0);
            calculate(ex, false);
          }}
          onResume={(data) => {
            setInput(data);
            setCalendar(data.calendar ?? defaultCalendar());
            setStep(0);
            calculate(data);
          }}
        />
      )}

      {view === 'wizard' && (
        <>
          {error && (
            <div className="page">
              <p className="toast-error" role="alert">
                {error}
              </p>
            </div>
          )}
          <Wizard
            input={input}
            update={update}
            step={step}
            setStep={setStep}
            onFinish={() => calculate(input)}
            onExit={() => go('landing')}
            remember={remember}
            setRemember={setRemember}
          />
        </>
      )}

      {view === 'loading' && (
        <main className="page loading" aria-live="polite">
          <div>
            <h2>Testando as combinações de escala</h2>
            <p className="muted">3 jornadas, 6 estratégias e centenas de horários de entrada, almoço e folga.</p>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(8, progress.fraction * 100)}%` }} />
            </div>
            <p className="muted small">{progress.label}</p>
          </div>
        </main>
      )}

      {view === 'results' && result && (
        <Results
          key={result.createdAt}
          input={input}
          result={result}
          calendar={calendar}
          onCalendarChange={changeCalendar}
          onEdit={() => {
            setStep(1);
            go('wizard');
          }}
        />
      )}

      <footer className="site-footer screen-only">
        <div className="site-footer-inner">
          <span className="site-footer-brand">
            <Logo />
            Escala Clara
          </span>
          <p>
            Desenvolvido pela <strong>{CREDIT_ORG}</strong>, {CREDIT_ORG_NAME}
            <span className="site-footer-place">
              {CREDIT_PLACE}, {CREDIT_YEAR}
            </span>
          </p>
        </div>
      </footer>
    </>
  );
}
