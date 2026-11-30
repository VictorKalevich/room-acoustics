import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { parseNumber } from '../format';

interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  min: number;
  max: number;
  digits?: number;
  hint?: string;
  id?: string;
  compact?: boolean;
  /** Необязательное значение (044): пустой ввод — «не указано», onChange(NaN) без ошибки; NaN показывается пустым полем. */
  optional?: boolean;
  /** 048: значение не подходит по внешней причине (объект за стеной) — текст с допустимыми значениями. Ошибка ввода важнее. */
  error?: string;
}

/**
 * Числовое поле: принимает запятую и точку, проверяет диапазон, не мешает вводу. Неверный ввод при уходе из поля
 * заменяется значением, которое было до фокуса.
 */
export function NumberField(p: NumberFieldProps) {
  const uniqueId = useId();
  const digits = p.digits ?? 2;
  const shown = fmtPlain(p.value, digits);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const before = useRef(p.value);

  useEffect(() => {
    // значение сменили снаружи (другой объект, сброс) — прежняя ошибка ввода к нему не относится.
    // Зависимость — текст, а не число: пустое необязательное значение — NaN (049)
    if (!focused) { setText(shown); setError(null); }
  }, [shown, focused]);

  const commit = (s: string) => {
    const v = parseNumber(s);
    if (p.optional && s.trim() === '') {
      setError(null);
      if (!Number.isNaN(p.value)) p.onChange(NaN);
      return;
    }
    if (s.trim() === '' || !Number.isFinite(v)) {
      setError('Введите число');
      return;
    }
    if (v < p.min || v > p.max) {
      setError(`От ${fmtPlain(p.min, digits)} до ${fmtPlain(p.max, digits)}${p.unit ? ' ' + p.unit : ''}`);
      return;
    }
    setError(null);
    if (v !== p.value) p.onChange(v);
  };

  const id = p.id ?? `field-${uniqueId}`;
  const problem = error ?? p.error;
  return (
    <div class={`field${p.compact ? ' field--compact' : ''}${problem ? ' field--error' : ''}`}>
      <label for={id}>{p.label}</label>
      <div class="field__box">
        <input
          id={id}
          // у десятичной клавиатуры iPhone нет минуса
          inputMode={p.min < 0 ? 'text' : 'decimal'}
          autocomplete="off"
          value={text}
          aria-invalid={!!problem}
          aria-describedby={problem ? `${id}-err` : p.hint ? `${id}-hint` : undefined}
          onFocus={(e) => { before.current = p.value; setFocused(true); (e.target as HTMLInputElement).select(); }}
          onInput={(e) => {
            const s = (e.target as HTMLInputElement).value;
            setText(s);
            commit(s);
          }}
          onBlur={() => {
            setFocused(false);
            if (!error) { setText(shown); return; }
            // верные промежуточные значения уже ушли в проект («6» на пути к неверному «60»)
            setError(null);
            setText(fmtPlain(before.current, digits));
            if (!Object.is(before.current, p.value)) p.onChange(before.current);
          }}
        />
        {p.unit && <span class="field__unit">{p.unit}</span>}
      </div>
      {error ? (
        <p class="field__error" id={`${id}-err`} role="alert">{error}</p>
      ) : p.error ? (
        <p class="field__error" id={`${id}-err`}>{p.error}</p>
      ) : p.hint ? (
        <p class="field__hint" id={`${id}-hint`}>{p.hint}</p>
      ) : null}
    </div>
  );
}

function fmtPlain(v: number, digits: number): string {
  if (!Number.isFinite(v)) return '';
  const s = Number(v.toFixed(digits)).toString();
  return s.replace('.', ',');
}

export function Segmented<T extends string | number>(p: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = `seg-${useId()}`;
  return (
    <div class="field">
      <span class="field__label" id={id}>{p.label}</span>
      <div class="segmented" role="radiogroup" aria-labelledby={id}>
        {p.options.map((o, ki) => (
          <button key={ki}
            type="button"
            role="radio"
            aria-checked={o.value === p.value}
            tabIndex={o.value === p.value ? 0 : -1}
            class={o.value === p.value ? 'is-on' : ''}
            onClick={() => p.onChange(o.value)}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              const n = p.options.length;
              const index = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (ki + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + n) % n;
              p.onChange(p.options[index].value);
              (e.currentTarget.parentElement?.children[index] as HTMLButtonElement | undefined)?.focus();
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SelectField(p: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
  /** Подсказка под списком (022: например, «значение по умолчанию» в ручной настройке комнаты). */
  hint?: string;
}) {
  const id = `select-${useId()}`;
  return (
    <div class="field">
      <label for={id}>{p.label}</label>
      <div class="field__box field__box--select">
        <select id={id} disabled={p.disabled} value={p.value} aria-describedby={p.hint ? `${id}-hint` : undefined} onChange={(e) => p.onChange((e.target as HTMLSelectElement).value)}>
          {p.options.map((o, ki) => (
            <option key={ki} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
      {p.hint && <p class="field__hint" id={`${id}-hint`}>{p.hint}</p>}
    </div>
  );
}

export function Panel(p: { title?: string; children: ComponentChildren; id?: string; class?: string; collapseKey?: string; summary?: string }) {
  const [open, setOpen] = useState(() => {
    try { return !p.collapseKey || localStorage.getItem(p.collapseKey) !== '0'; } catch { return true; }
  });
  if (p.collapseKey) return (
    <details class={`panel panel--collapsible ${p.class ?? ''}`} id={p.id} open={open}
      onToggle={(e) => {
        const value = e.currentTarget.open;
        setOpen(value);
        try { localStorage.setItem(p.collapseKey!, value ? '1' : '0'); } catch { /* session state remains available */ }
      }}>
      <summary><span class="panel__title">{p.title}</span>{p.summary && <span class="muted small">{p.summary}</span>}</summary>
      <div class="panel__body">{p.children}</div>
    </details>
  );
  return (
    <section class={`panel ${p.class ?? ''}`} id={p.id} aria-label={p.title}>
      {p.title && <h2 class="panel__title">{p.title}</h2>}
      {p.children}
    </section>
  );
}

export function Note(p: { children: ComponentChildren; tone?: 'warn' | 'info' | 'good' }) {
  return <p class={`note note--${p.tone ?? 'info'}`}>{p.children}</p>;
}

export function Details(p: { summary: string; children: ComponentChildren }) {
  return (
    <details class="details">
      <summary>{p.summary}</summary>
      <div class="details__body">{p.children}</div>
    </details>
  );
}
