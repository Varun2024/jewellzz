/* Pieces shared by the Jobs tabs: status chip, the step strip, a labelled fact, dates. */

import type { ReactNode } from 'react';
import { Pill } from '@/components/ui';

type Tone = 'default' | 'accent' | 'pos' | 'neg';

const STATUS_TONE: Record<string, Tone> = {
  open:        'accent',
  received:    'accent',
  in_progress: 'accent',
  ready:       'pos',
  sold:        'pos',
  delivered:   'pos',
  returned:    'default',
  cancelled:   'neg',
};

export function StatusChip({ status }: { status: string }) {
  const tone = STATUS_TONE[status] ?? 'default';
  return <Pill tone={tone}>{status.replace('_', ' ')}</Pill>;
}

/** Where a job stands, as a strip of steps. `current` is the index of the step it is on. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <span className="job-steps" role="img" aria-label={`Step ${current + 1} of ${steps.length}: ${steps[current]}`}>
      {steps.map((s, i) => <span key={s} className={i < current ? 'done' : i === current ? 'now' : ''}>{s}</span>)}
    </span>
  );
}

export function Fact({ label, children, num, warn }: { label: string; children: ReactNode; num?: boolean; warn?: boolean }) {
  return (
    <div className={`job-fact${num ? ' job-fact--num' : ''}${warn ? ' job-fact--warn' : ''}`}>
      <dt>{label}</dt><dd>{children}</dd>
    </div>
  );
}

export function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
}

/** A promised date (YYYY-MM-DD) as "12 Jan · in 5 days" / "3 days late"; late is only true while the job is open. */
export function dueText(iso: string, open: boolean): { text: string; late: boolean } | null {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return { text: iso, late: false };
  const day = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  if (!open) return { text: day, late: false };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  const rel = diff === 0 ? 'today' : diff > 0 ? `in ${diff} day${diff === 1 ? '' : 's'}` : `${-diff} day${diff === -1 ? '' : 's'} late`;
  return { text: `${day} · ${rel}`, late: diff < 0 };
}

/** Rupees typed in a box → paise; '' is zero, anything that is not a non-negative number is null. */
export function rupeesIn(s: string): number | null {
  if (s.trim() === '') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
