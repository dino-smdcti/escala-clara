import { useId, type ReactNode } from 'react';
import { hhmm } from '../domain/format';

export function Logo() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0F6E6E" />
      <rect x="6" y="9" width="12" height="4" rx="2" fill="#fff" />
      <rect x="10" y="15" width="16" height="4" rx="2" fill="#9FE0D6" />
      <rect x="6" y="21" width="9" height="4" rx="2" fill="#fff" />
    </svg>
  );
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`Diminuir ${label}`}>
        −
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`Aumentar ${label}`}>
        +
      </button>
    </div>
  );
}

export function YesNo({ question, hint, value, onChange, children }: { question: string; hint?: string; value: boolean; onChange: (v: boolean) => void; children?: ReactNode }) {
  return (
    <>
      <div className="yesno">
        <div className="yesno-q">
          {question}
          {hint && <small>{hint}</small>}
        </div>
        <div className="seg" role="group" aria-label={question}>
          <button type="button" aria-pressed={value} onClick={() => onChange(true)}>
            Sim
          </button>
          <button type="button" aria-pressed={!value} onClick={() => onChange(false)}>
            Não
          </button>
        </div>
      </div>
      {value && children && <div className="reveal">{children}</div>}
    </>
  );
}

export function timeOptions(from = 0, to = 1440, step = 30): number[] {
  const out: number[] = [];
  for (let m = from; m <= to; m += step) out.push(m);
  return out;
}

export function TimeSelect({
  value,
  onChange,
  label,
  from = 0,
  to = 1440,
  step = 30,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  from?: number;
  to?: number;
  step?: number;
  disabled?: boolean;
}) {
  const opts = timeOptions(from, to, step);
  if (!opts.includes(value)) opts.push(value), opts.sort((a, b) => a - b);
  return (
    <select className="select num" aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} disabled={disabled}>
      {opts.map((m) => (
        <option key={m} value={m}>
          {hhmm(m)}
        </option>
      ))}
    </select>
  );
}

/** Rótulo visual de um campo. Os controles internos levam seu próprio aria-label. */
export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`field ${className ?? ''}`}>
      <span aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}

export function MoneyInput({ value, onChange, label, disabled, placeholder }: { value: number | null; onChange: (v: number | null) => void; label: string; disabled?: boolean; placeholder?: string }) {
  return (
    <div className="input-prefix">
      <b aria-hidden="true">R$</b>
      <input
        className="input num"
        inputMode="decimal"
        aria-label={label}
        disabled={disabled}
        placeholder={placeholder}
        value={value == null ? '' : String(value).replace('.', ',')}
        onChange={(e) => onChange(parseNumber(e.target.value))}
      />
    </div>
  );
}

export function NumberInput({
  value,
  onChange,
  label,
  suffix,
  disabled,
  placeholder,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  label: string;
  suffix?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <div className={suffix ? 'input-suffix' : undefined}>
      <input
        className="input num"
        inputMode="decimal"
        aria-label={label}
        disabled={disabled}
        placeholder={placeholder}
        value={value == null ? '' : String(value).replace('.', ',')}
        onChange={(e) => onChange(parseNumber(e.target.value))}
      />
      {suffix && <b aria-hidden="true">{suffix}</b>}
    </div>
  );
}

export function parseNumber(raw: string): number | null {
  const clean = raw.replace(/[^\d,.-]/g, '');
  if (!clean) return null;
  // Aceita "2.500,50" e "2500.50".
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  const id = useId();
  return (
    <label className="check" htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export function Dialog({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions: ReactNode }) {
  const id = useId();
  return (
    <div className="dialog-backdrop" onClick={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={id} onClick={(e) => e.stopPropagation()}>
        <h3 id={id}>{title}</h3>
        {children}
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

export function Dot({ tone }: { tone: 'good' | 'warn' | 'bad' | 'off' }) {
  return <span className={`dot ${tone === 'good' ? '' : tone}`} aria-hidden="true" />;
}

export type DownloadIconName = 'report' | 'compare' | 'week' | 'month' | 'save';

/** Ícones de traço dos downloads (24×24, cor herdada do texto). */
export function DownloadIcon({ name }: { name: DownloadIconName }) {
  const paths: Record<DownloadIconName, ReactNode> = {
    report: (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
        <path d="M8.5 13h7M8.5 17h4.5" />
      </>
    ),
    compare: (
      <>
        <path d="M4 20h16" />
        <rect x="5.5" y="11" width="3" height="6" rx="0.8" />
        <rect x="10.5" y="6" width="3" height="11" rx="0.8" />
        <rect x="15.5" y="9" width="3" height="8" rx="0.8" />
      </>
    ),
    week: (
      <>
        <rect x="3.5" y="5" width="17" height="14" rx="2" />
        <path d="M3.5 9.5h17M9.2 9.5V19M14.8 9.5V19" />
      </>
    ),
    month: (
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="2" />
        <path d="M3.5 10h17M8 3v4M16 3v4" />
        <path d="M7.5 13.5h.01M12 13.5h.01M16.5 13.5h.01M7.5 17h.01M12 17h.01" strokeWidth="2.4" />
      </>
    ),
    save: (
      <>
        <path d="M12 4v10M7.5 9.5 12 14l4.5-4.5" />
        <path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" />
      </>
    ),
  };
  return (
    <svg className="download-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}
