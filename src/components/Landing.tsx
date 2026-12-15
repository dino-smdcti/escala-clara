import { useMemo, useRef, useState } from 'react';
import { buildContext, evaluate } from '../domain/engine';
import { clock } from '../domain/format';
import { exampleInput } from '../domain/presets';
import { JOURNEYS, journeyInForce, nextJourney } from '../domain/rules';
import type { SimInput } from '../domain/types';
import { readSimulationFile } from '../export/file';
import { Ribbon } from './Ribbon';

export function Landing({
  onStart,
  onExample,
  onResume,
  saved,
}: {
  onStart: () => void;
  onExample: () => void;
  onResume: (input: SimInput) => void;
  saved: SimInput | null;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const now = journeyInForce();
  const next = nextJourney();

  const demand = useMemo(() => {
    const input = exampleInput();
    const ctx = buildContext(input, JOURNEYS[1]);
    return evaluate(ctx, { workers: [], shifts: [], trims: ctx.trims }).hours;
  }, []);

  const daysToNext = next?.from ? Math.ceil((new Date(`${next.from}T00:00:00`).getTime() - Date.now()) / 86400000) : null;
  const nextDate = next?.from ? next.from.split('-').reverse().join('/') : null;

  // Números do próprio exemplo, para o quadro não ser só ilustração.
  const facts = useMemo(() => {
    const cells = demand.flat().filter((c) => c.demand > 0);
    return {
      peak: Math.max(...cells.map((c) => c.demand)),
      low: Math.min(...cells.map((c) => c.demand)),
      open: cells.length,
    };
  }, [demand]);

  return (
    <main className="page landing">
      <section className="hero">
        <HeroBackground />
        <div className="hero-copy">
          {next && nextDate && daysToNext != null && (
            <p className="hero-notice">
              <span className="pulse" aria-hidden="true" />
              Jornada de {next.hours}h {daysToNext <= 1 ? 'a partir de amanhã' : `em ${daysToNext} dias`}, {nextDate}
            </p>
          )}
          <h1>Sua equipe dá conta da nova jornada de trabalho?</h1>
          <p className="lead">
            Descubra como organizar seus funcionários, quanto sua empresa poderá gastar e qual alternativa faz mais sentido para o seu negócio.
          </p>
          <div className="hero-actions">
            <button className="btn btn-primary btn-big" onClick={onStart}>
              Começar simulação
            </button>
            <button className="btn btn-secondary btn-big" onClick={onExample}>
              Ver um exemplo pronto
            </button>
          </div>
          <ul className="hero-trust">
            <li>
              <TrustIcon kind="user" />
              Sem cadastro, login ou CNPJ
            </li>
            <li>
              <TrustIcon kind="id" />
              Sem nome de funcionários
            </li>
            <li>
              <TrustIcon kind="lock" />
              Cálculos feitos no seu navegador
            </li>
          </ul>
          <p className="hero-resume">
            {saved && (
              <>
                <button className="link-btn" onClick={() => onResume(saved)}>
                  Continuar a simulação guardada
                </button>
                <span aria-hidden="true">ou</span>
              </>
            )}
            <button className="link-btn" onClick={() => fileRef.current?.click()}>
              {saved ? 'abrir um arquivo salvo' : 'Abrir um arquivo salvo'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              tabIndex={-1}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  setError(null);
                  onResume(await readSimulationFile(f));
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Não foi possível abrir o arquivo.');
                }
              }}
            />
          </p>
          {error && <p className="toast-error">{error}</p>}
        </div>

        <figure className="hero-panel" aria-label="Exemplo de necessidade de pessoas ao longo da semana">
          <div className="hero-panel-head">
            <div>
              <strong>Quantas pessoas uma loja precisa, hora a hora</strong>
              <span className="muted small">Loja aberta de segunda a sábado</span>
            </div>
            <span className="tag">Exemplo</span>
          </div>
          <Ribbon hours={demand} mode="demand" animate label="Mapa da semana: mais gente das 10h às 12h e das 14h às 17h" />
          <dl className="hero-facts">
            <div>
              <dt>No pico</dt>
              <dd>{facts.peak} pessoas</dd>
            </div>
            <div>
              <dt>No mínimo</dt>
              <dd>{facts.low} pessoas</dd>
            </div>
            <div>
              <dt>Aberta na semana</dt>
              <dd>{facts.open} horas</dd>
            </div>
          </dl>
          <figcaption className="muted small">
            Você conta quando precisa de mais gente. O simulador monta os horários, os almoços e as folgas que cobrem esse desenho pelo menor custo.
          </figcaption>
        </figure>
      </section>

      <section className="landing-block" aria-labelledby="jornadas">
        <div className="landing-head">
          <h2 id="jornadas">O calendário da redução</h2>
          <p className="muted">A carga semanal cai em duas etapas, sem redução de salário. O simulador calcula as três.</p>
        </div>
        <ol className="journey-line">
          {JOURNEYS.map((j) => {
            const isNow = j.hours === now.hours;
            const isNext = !!next && j.hours === next.hours;
            return (
              <li key={j.hours} className={`journey-step${isNow ? ' is-now' : ''}${isNext ? ' is-next' : ''}`}>
                <span className="when">
                  <span className="journey-dot" aria-hidden="true" />
                  {j.period}
                </span>
                <span className="hours">{j.hours}h</span>
                <span className="daily">{clock(j.dailyMin)} por dia</span>
                <span className="divisor">5 dias por semana, divisor {j.divisor}</span>
                {isNow && <span className="tag">Em vigor hoje</span>}
                {isNext && daysToNext != null && <span className="tag tag-next">{daysToNext <= 1 ? 'Começa amanhã' : `Começa em ${daysToNext} dias`}</span>}
              </li>
            );
          })}
        </ol>
      </section>

      <section className="landing-block" aria-labelledby="como">
        <div className="landing-head">
          <h2 id="como">Como funciona</h2>
          <p className="muted">Três etapas, com as informações que você já tem em mãos.</p>
        </div>
        <ol className="steps-how">
          <li>
            <h3>Conte como sua empresa funciona</h3>
            <p className="muted">Horários, funções, salários e como é o almoço. Uma pergunta por vez, com exemplos.</p>
          </li>
          <li>
            <h3>Diga quando precisa de mais gente</h3>
            <p className="muted">Comece pelo mínimo do dia e acrescente só os horários de pico.</p>
          </li>
          <li>
            <h3>Receba a escala e os custos</h3>
            <p className="muted">Comparamos 6 estratégias nas jornadas de 44h, 42h e 40h e mostramos a mais econômica.</p>
          </li>
        </ol>
      </section>

      <p className="legal-foot">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v6M12 7.5v.01" />
        </svg>
        <span>
          Considera a Emenda Constitucional 141/2026 e o Decreto 13.173/2026, com redução da jornada sem redução salarial. Os resultados são estimativas para
        apoiar sua decisão: confirme as regras da sua convenção coletiva com seu contador antes de mudar contratos.
        </span>
      </p>
    </main>
  );
}

function TrustIcon({ kind }: { kind: 'user' | 'id' | 'lock' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === 'user' && (
        <>
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </>
      )}
      {kind === 'id' && (
        <>
          <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
          <path d="M7.5 10h5M7.5 14h3M15.5 9.5l2 2M17.5 9.5l-2 2" />
        </>
      )}
      {kind === 'lock' && (
        <>
          <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
        </>
      )}
    </svg>
  );
}

/* Fundo animado do topo: grade de agenda deslizando, brilho e turnos passando como numa escala. */
const BARS = [
  { row: 1, w: 220, dur: 26, delay: -4 },
  { row: 3, w: 150, dur: 19, delay: -12 },
  { row: 4, w: 260, dur: 31, delay: -20 },
  { row: 6, w: 180, dur: 23, delay: -2 },
  { row: 8, w: 130, dur: 17, delay: -9 },
  { row: 9, w: 240, dur: 28, delay: -16 },
  { row: 11, w: 170, dur: 21, delay: -6 },
];

function HeroBackground() {
  return (
    <div className="hero-bg" aria-hidden="true">
      <div className="hb-grid" />
      <div className="hb-glow hb-glow-a" />
      <div className="hb-glow hb-glow-b" />
      {BARS.map((b, i) => (
        <span
          key={i}
          className={`hb-bar${i % 3 === 0 ? ' hb-bar-strong' : ''}`}
          style={{ top: b.row * 44 + 12, width: b.w, animationDuration: `${b.dur}s`, animationDelay: `${b.delay}s` }}
        />
      ))}
    </div>
  );
}
