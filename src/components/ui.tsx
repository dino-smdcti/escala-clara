import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => moneyText(value));
  const caret = useRef<number | null>(null);
  // Muda a cada tecla, mesmo quando o texto fica igual, para o cursor ser reposto.
  const [tick, setTick] = useState(0);

  // Valor trocado de fora (exemplo, "Não sei informar", arquivo aberto): refaz o texto.
  useEffect(() => {
    if (parseMoney(text) !== value) setText(moneyText(value));
  }, [value]);

  // Depois de pôr os pontos, devolve o cursor para junto do mesmo algarismo.
  useLayoutEffect(() => {
    const el = ref.current;
    if (caret.current != null && el && document.activeElement === el) el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [tick]);

  return (
    <div className="input-prefix">
      <b aria-hidden="true">R$</b>
      <input
        ref={ref}
        className="input num"
        inputMode="decimal"
        aria-label={label}
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          const kind = (e.nativeEvent as InputEvent).inputType;
          let raw = e.target.value;
          let sel = e.target.selectionStart ?? raw.length;
          const marks = (s: string) => s.replace(/[^\d,]/g, '');
          // Apagou só um ponto de milhar: apaga o algarismo ao lado dele.
          if (marks(raw) === marks(text) && raw.length < text.length) {
            if (kind === 'deleteContentBackward' && sel > 0) {
              raw = raw.slice(0, sel - 1) + raw.slice(sel);
              sel -= 1;
            } else if (kind === 'deleteContentForward') raw = raw.slice(0, sel) + raw.slice(sel + 1);
          }
          // Colado como "2500.50": o ponto é a vírgula dos centavos.
          if (kind === 'insertFromPaste' && !raw.includes(',')) raw = raw.replace(/\.(\d{1,2})$/, ',$1');
          const before = (raw.slice(0, sel).match(/[\d,]/g) ?? []).length;
          const next = typingMoney(raw);
          let pos = 0;
          for (let seen = 0; pos < next.length && seen < before; pos++) if (/[\d,]/.test(next[pos])) seen++;
          caret.current = pos;
          setText(next);
          setTick((t) => t + 1);
          onChange(parseMoney(next));
        }}
      />
    </div>
  );
}

/** Texto de um valor em reais, com ponto de milhar: 140000 → "140.000"; 1234.5 → "1.234,50". */
export function moneyText(v: number | null): string {
  if (v == null) return '';
  const [int, dec] = Math.abs(v).toFixed(2).split('.');
  const out = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec === '00' ? '' : `,${dec}`);
  return v < 0 ? `-${out}` : out;
}

/** Reformata o que está sendo digitado: pontos de milhar no lugar certo, vírgula e até 2 casas de centavos. */
export function typingMoney(raw: string): string {
  const clean = raw.replace(/[^\d,]/g, '');
  const comma = clean.indexOf(',');
  const int = (comma < 0 ? clean : clean.slice(0, comma)).replace(/^0+(?=\d)/, '');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (comma < 0) return grouped;
  return `${grouped || '0'},${clean.slice(comma + 1).replace(/,/g, '').slice(0, 2)}`;
}

/** Lê um valor em reais escrito com ponto de milhar e vírgula nos centavos. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[^\d,]/g, '');
  if (!/\d/.test(clean)) return null;
  const n = Number(clean.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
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
