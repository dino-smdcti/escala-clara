import { useEffect, useRef, useState } from 'react';
import type { SimInput } from '../domain/types';
import { StepBusiness } from './steps/StepBusiness';
import { StepHours } from './steps/StepHours';
import { StepTeam } from './steps/StepTeam';
import { StepLunch } from './steps/StepLunch';
import { StepDemand } from './steps/StepDemand';
import { StepPrefs } from './steps/StepPrefs';

export type Update = (fn: (draft: SimInput) => void) => void;

export interface StepProps {
  input: SimInput;
  update: Update;
  remember?: boolean;
  setRemember?: (v: boolean) => void;
}

const STEPS = [
  { title: 'Seu negócio', comp: StepBusiness },
  { title: 'Funcionamento', comp: StepHours },
  { title: 'Equipe', comp: StepTeam },
  { title: 'Almoço', comp: StepLunch },
  { title: 'Movimento', comp: StepDemand },
  { title: 'Preferências', comp: StepPrefs },
];

export const STEP_COUNT = STEPS.length;

export function validate(step: number, input: SimInput): string | null {
  if (step === 1) {
    if (!input.operation.days.some((d) => d.open && d.end - d.start >= 60)) return 'Informe pelo menos um dia de funcionamento com abertura antes do fechamento.';
    const bad = input.operation.days.findIndex((d) => d.open && d.end <= d.start);
    if (bad >= 0) return 'Há um dia em que o fechamento está antes da abertura. Ajuste os horários.';
    const mc = input.operation.midClose;
    if (mc.enabled && mc.end <= mc.start) return 'O horário em que a empresa reabre precisa ser depois do horário em que ela fecha.';
  }
  if (step === 2) {
    if (!input.roles.length) return 'Adicione pelo menos uma função.';
    if (input.roles.some((r) => !r.name.trim())) return 'Dê um nome para cada função (por exemplo, Atendente).';
    if (input.roles.some((r) => r.count > 0 && !(r.salary > 0))) return 'Informe o salário de cada função.';
    if (!input.roles.some((r) => r.count > 0) && !input.team.owner.works) return 'Informe quantas pessoas trabalham em pelo menos uma função.';
  }
  if (step === 3) {
    if (!(input.lunch.minutes >= 15 && input.lunch.minutes <= 240)) return 'Informe um intervalo entre 15 minutos e 4 horas.';
  }
  if (step === 4) {
    const any = Object.values(input.demand.base).some((v) => v > 0) || input.demand.peaks.some((p) => Object.values(p.counts).some((v) => v > 0));
    if (!any) return 'Informe quantas pessoas precisam estar trabalhando em pelo menos um horário.';
    if (input.demand.peaks.some((p) => p.end <= p.start)) return 'Em algum horário de pico, o fim está antes do início.';
  }
  return null;
}

export function Wizard({
  input,
  update,
  step,
  setStep,
  onFinish,
  onExit,
  remember,
  setRemember,
}: {
  input: SimInput;
  update: Update;
  remember: boolean;
  setRemember: (v: boolean) => void;
  step: number;
  setStep: (s: number) => void;
  onFinish: () => void;
  onExit: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const Comp = STEPS[step].comp;

  useEffect(() => {
    setError(null);
    window.scrollTo({ top: 0 });
    headRef.current?.focus({ preventScroll: true });
  }, [step]);

  const next = () => {
    const err = validate(step, input);
    if (err) {
      setError(err);
      return;
    }
    if (step === STEPS.length - 1) {
      for (let s = 0; s < STEPS.length; s++) {
        const e = validate(s, input);
        if (e) {
          setStep(s);
          setTimeout(() => setError(e));
          return;
        }
      }
      onFinish();
    } else setStep(step + 1);
  };

  return (
    <>
      <div className="wizard-progress screen-only">
        <div className="progress-label">
          <span>
            Etapa {step + 1} de {STEPS.length}: {STEPS[step].title}
          </span>
          <span>{Math.round(((step + 1) / STEPS.length) * 100)}%</span>
        </div>
        <div className="progress-track" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} aria-label="Progresso">
          <div className="progress-fill" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>
      </div>
      <main className="page">
        <div className="narrow" ref={headRef} tabIndex={-1} style={{ outline: 'none' }}>
          <Comp input={input} update={update} remember={remember} setRemember={setRemember} />
          {error && (
            <p className="toast-error" role="alert">
              {error}
            </p>
          )}
          {step === STEPS.length - 1 ? (
            <div className="final-cta">
              <button className="btn btn-primary btn-big" onClick={next}>
                Descobrir a melhor escala para minha empresa
              </button>
              <p className="muted small">Leva poucos segundos. Nada é enviado para fora do seu navegador.</p>
              <div style={{ marginTop: 16 }}>
                <button className="btn btn-ghost" onClick={() => setStep(step - 1)}>
                  Voltar
                </button>
              </div>
            </div>
          ) : (
            <nav className="wizard-nav" aria-label="Navegação do questionário">
              <button className="btn btn-ghost" onClick={() => (step === 0 ? onExit() : setStep(step - 1))}>
                Voltar
              </button>
              <button className="btn btn-primary" onClick={next}>
                Continuar
              </button>
            </nav>
          )}
        </div>
      </main>
    </>
  );
}
