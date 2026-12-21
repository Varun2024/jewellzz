/* Picker — a search list. Focus opens the whole list; typing narrows it; ↑ ↓ move, ↵ picks, Esc closes.
 * Replaces native <select> wherever the list is long (designs, parties, lots).
 *
 *   <Picker options={designs} value={id} onChange={setId} placeholder="Pick design…"
 *           onCreate={() => setCreating(true)} createLabel="New design" />
 */

import { useMemo, useRef, useState } from 'react';
import { DesignThumb } from '@/components/DesignThumb';

export interface PickOption {
  id: number;
  label: string;
  /** Second line, shown muted (SKU, role, weight…). Also searched. */
  sub?: string;
  /** Photo file name; rendered as a small thumbnail when `thumbs` is on. */
  thumb?: string | null;
  /** Item category, so a design with no photo gets the right placeholder. */
  category?: string;
}

export interface PickerProps {
  options: PickOption[];
  value: number | null;
  onChange: (id: number | null) => void;
  placeholder?: string;
  ariaLabel: string;
  /** Adds a "+ New…" row at the foot of the list. Receives what was typed. */
  onCreate?: (typed: string) => void;
  createLabel?: string;
  thumbs?: boolean;
  inputClassName?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

const MAX_SHOWN = 80;

export function Picker({
  options, value, onChange, placeholder, ariaLabel, onCreate, createLabel = 'New', thumbs, inputClassName, autoFocus, disabled,
}: PickerProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.id === value) ?? null;

  const hits = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = words.length === 0 ? options
      : options.filter((o) => { const hay = `${o.label} ${o.sub ?? ''}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
    return all.slice(0, MAX_SHOWN);
  }, [options, text]);
  const rows = hits.length + (onCreate ? 1 : 0);

  function close() { setOpen(false); setText(''); setCursor(0); }
  function pick(o: PickOption) { onChange(o.id); close(); }
  function create() { const typed = text.trim(); close(); onCreate?.(typed); }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(rows - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter') {
      // Enter belongs to the list while it is open — never to the form or table row around it.
      e.preventDefault(); e.stopPropagation();
      if (cursor < hits.length) pick(hits[cursor]);
      else if (onCreate) create();
    }
  }

  return (
    <div className="ds-v2 pk">
      <input
        ref={inputRef}
        className={inputClassName}
        role="combobox" aria-expanded={open} aria-label={ariaLabel} aria-autocomplete="list"
        autoFocus={autoFocus} disabled={disabled}
        placeholder={selected ? selected.label : placeholder}
        value={open ? text : selected?.label ?? ''}
        onFocus={() => setOpen(true)}
        onBlur={close}
        onChange={(e) => { setText(e.target.value); setCursor(0); setOpen(true); }}
        onKeyDown={onKeyDown}
      />
      {selected && !open && !disabled && (
        <button type="button" className="pk__clear" aria-label={`Clear ${ariaLabel}`}
          onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(null); inputRef.current?.focus(); }}>×</button>
      )}
      {open && (
        // mousedown is cancelled so the input keeps focus and the click lands before blur closes the list
        <div className="menu pk__menu" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {hits.map((o, i) => (
            <button type="button" key={o.id} role="option" aria-selected={o.id === value}
              className="menu__item pk__item" data-focused={i === cursor ? 'true' : undefined}
              onMouseEnter={() => setCursor(i)} onClick={() => pick(o)}>
              {thumbs && <DesignThumb photo={o.thumb} category={o.category} size={32} />}
              <span className="pk__text">
                <span>{o.label}</span>
                {o.sub && <span className="menu__item__meta">{o.sub}</span>}
              </span>
            </button>
          ))}
          {hits.length === 0 && <div className="pk__empty">Nothing matches “{text.trim()}”.</div>}
          {onCreate && (
            <button type="button" className="menu__item pk__item pk__create" data-focused={cursor === hits.length ? 'true' : undefined}
              onMouseEnter={() => setCursor(hits.length)} onClick={create}>
              ＋ {createLabel}{text.trim() ? ` “${text.trim()}”` : '…'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
