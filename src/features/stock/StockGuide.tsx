/* How stock flows — a reference page, not a working screen. It shows the three shelves stock sits
 * on, everything that puts stock onto each one and everything that takes it off, and which screen
 * records each move. Keep it in step with the app: if a way in or out is added, add it here. */

import type { ReactNode } from 'react';
import type { StockMode } from './useScanner';

interface Flow { what: string; where: string }
interface Lane { key: string; name: string; held: string; unit: string; ins: Flow[]; outs: Flow[] }

const LANES: Lane[] = [
  {
    key: 'lots', name: 'Untagged lots', held: 'Loose stock kept by weight. One lot per line of a received bill.', unit: 'counted by weighing',
    ins: [
      { what: 'Bought from a supplier', where: 'Stock → Receive' },
      { what: 'Finished work back from a karigar', where: 'Workshop → Receive work' },
      { what: 'A tagged piece untagged', where: 'Stock → Tag → Reverse' },
      { what: 'Missing weight found, or damage put back', where: 'Stock → Count → Missing stock · Stock → Damaged' },
    ],
    outs: [
      { what: 'Made into tagged pieces', where: 'Stock → Tag' },
      { what: 'Sold loose, by weight', where: 'Sale → pick the design, choose the lot' },
      { what: 'Given to a karigar', where: 'Workshop → Issue metal' },
      { what: 'Sent back to the supplier', where: 'Stock → Receive → received bills → Return' },
      { what: 'Short on the scale, or damaged', where: 'Stock → Count → Untagged lots · Stock → Damaged' },
    ],
  },
  {
    key: 'pieces', name: 'Tagged pieces', held: 'Finished pieces, each with its own tag and weight.', unit: 'counted by scanning',
    ins: [
      { what: 'Tagged out of a lot', where: 'Stock → Tag' },
      { what: 'A sold piece returned, or its bill cancelled', where: 'Sale → bills → Return / Cancel' },
      { what: 'A missing piece found', where: 'Stock → Count → Missing stock' },
    ],
    outs: [
      { what: 'Sold on a bill', where: 'Sale (scan the tag)' },
      { what: 'Untagged back into its lot', where: 'Stock → Tag → Reverse' },
      { what: 'Not found in a count', where: 'Stock → Count → Tagged pieces' },
      { what: 'Marked damaged', where: 'Stock register → the piece' },
    ],
  },
  {
    key: 'old', name: 'Old gold & silver', held: 'What customers hand over against a bill, each piece at the purity it tested at.', unit: 'kept piece by piece',
    ins: [
      { what: 'Taken from a customer on a bill', where: 'Sale → old gold / silver' },
    ],
    outs: [
      { what: 'Given to a karigar to rework', where: 'Workshop → Issue metal' },
      { what: 'Sent to the refinery or melted', where: 'Stock → Old gold → Take out' },
      { what: 'Given back because the bill was cancelled', where: 'Sale → bills → Cancel' },
    ],
  },
];

const ASIDE: { name: string; means: string; back: string }[] = [
  { name: 'Out on approval', means: 'With a customer to look at. Still your stock; a count does not expect it on the shelf.', back: 'Jobs → Approvals → came back, or bill it on Sale' },
  { name: 'Out for repair', means: 'A tagged piece sent to be mended. Not counted as on hand until it returns.', back: 'Stock register → the piece → Back to stock' },
  { name: 'Missing', means: 'A piece not scanned in a count, or weight short on a lot.', back: 'Stock → Count → Missing stock → Found' },
  { name: 'Damaged', means: 'A tagged piece, or weight written off a lot. Kept apart, cannot be sold.', back: 'Stock → Damaged → put back (lot weight only)' },
];

const RECIPES: { did: string; record: string; effect: string }[] = [
  { did: 'A supplier delivered goods', record: 'Stock → Receive', effect: 'A new untagged lot for each line. You owe the supplier the metal, labour, stones and GST.' },
  { did: 'You put tags on pieces', record: 'Stock → Tag', effect: 'The lot goes down by the tagged weight; each piece becomes its own entry.' },
  { did: 'You sold a tagged piece', record: 'Sale, scan the tag', effect: 'The piece leaves stock. Old gold taken on the bill joins old-gold stock.' },
  { did: 'You sold loose weight, no tag', record: 'Sale, pick the design; the line shows which lot it comes from', effect: 'That lot goes down by the weight sold.' },
  { did: 'A customer brought a piece back', record: 'Sale → bills → Return', effect: 'The piece (or the loose weight) is back in stock; the customer is refunded or credited.' },
  { did: 'A bill was wrong', record: 'Sale → bills → Correct', effect: 'The bill is cancelled, its stock comes back, and its lines open as a new bill.' },
  { did: 'You gave metal to a karigar', record: 'Workshop → Issue metal', effect: 'The lot (or old-gold piece) leaves stock and is held against the karigar.' },
  { did: 'The karigar brought the work back', record: 'Workshop → Receive work', effect: 'A new untagged lot of that design. Wastage settles the karigar account only.' },
  { did: 'Goods went back to the supplier', record: 'Stock → Receive → received bills → Return', effect: 'The lot goes down; you owe the supplier that much less.' },
  { did: 'A received bill was entered wrongly', record: 'Stock → Receive → received bills → Correct', effect: 'Only while none of it is tagged or sold: the bill is cancelled and re-entered.' },
  { did: 'A lot weighs a little less than the book', record: 'Stock → Count → Untagged lots → accept', effect: 'The lot is set to the weighed figure; the shortage waits under Missing stock.' },
  { did: 'A piece cannot be found', record: 'Stock → Count → Tagged pieces → mark missing', effect: 'The piece leaves stock until it is marked Found.' },
  { did: 'Something got damaged', record: 'Stock → Damaged (lot weight) or the piece on the register', effect: 'It moves to damaged stock and is no longer for sale.' },
  { did: 'A customer took pieces to show at home', record: 'Jobs → Approvals', effect: 'The pieces stay yours but are marked as out, so a count does not chase them.' },
  { did: 'Old gold went to the refinery', record: 'Stock → Old gold → Take out', effect: 'Those pieces leave old-gold stock, with a note of where they went.' },
];

const ROUTINE: { when: string; todo: string }[] = [
  { when: 'Every delivery', todo: 'Enter the bill in Receive the same day, with the supplier’s own weights. Tag what goes on display.' },
  { when: 'Every sale', todo: 'Scan the tag for a tagged piece. For loose weight, check the line says which lot it comes from — “not from stock” leaves stock untouched.' },
  { when: 'Every evening', todo: 'Check Jobs → Approvals for pieces that should be back, and close the day (Ctrl + Space → GST reports → Day close).' },
  { when: 'Every week', todo: 'Count the tagged pieces of one metal by scanning. Deal with every missing piece before moving on.' },
  { when: 'Every month', todo: 'Weigh every untagged lot (Count → Untagged lots). Accept small differences; investigate large ones.' },
  { when: 'When it builds up', todo: 'Send old gold to the refinery or a karigar, and clear the Damaged page.' },
];

const GO: { mode: StockMode; label: string }[] = [
  { mode: 'receive', label: 'Receive' }, { mode: 'tag', label: 'Tag' }, { mode: 'count', label: 'Count' },
  { mode: 'old', label: 'Old gold' }, { mode: 'damaged', label: 'Damaged' },
];

function FlowList({ title, flows, side }: { title: string; flows: Flow[]; side: 'in' | 'out' }) {
  return (
    <div className={`sg-flows sg-flows--${side}`}>
      <div className="sg-flows__title">{title}</div>
      <ul>
        {flows.map((f) => <li key={f.what}><b>{f.what}</b><span>{f.where}</span></li>)}
      </ul>
    </div>
  );
}

const Section = ({ title, hint, children }: { title: string; hint: string; children: ReactNode }) => (
  <section className="sg-section">
    <h2>{title}</h2>
    <p className="sg-hint">{hint}</p>
    {children}
  </section>
);

export function StockGuide({ onMode }: { onMode: (m: StockMode) => void }) {
  return (
    <div className="ds-v2 sg">
      <header className="sg-head">
        <div>
          <h1>How stock flows</h1>
          <p>Stock sits on three shelves. Every move is one of the lines below, and each has exactly one screen where it is recorded.
            If a move is recorded there, the shelf stays right on its own.</p>
        </div>
        <div className="sg-go">
          {GO.map((g) => <button key={g.mode} className="btn btn--sm" onClick={() => onMode(g.mode)}>{g.label}</button>)}
        </div>
      </header>

      <Section title="The three shelves" hint="Read each row left to right: what comes in, where it rests, where it goes.">
        <div className="sg-lanes" role="img" aria-label="Flow diagram: what comes into and goes out of untagged lots, tagged pieces and old gold and silver">
          {LANES.map((l, i) => (
            <div key={l.key} className="sg-lane">
              <FlowList title="Comes in" flows={l.ins} side="in" />
              <div className="sg-arrow" aria-hidden>→</div>
              <div className={`sg-shelf sg-shelf--${l.key}`}>
                <div className="sg-shelf__name">{l.name}</div>
                <div className="sg-shelf__held">{l.held}</div>
                <div className="sg-shelf__unit">{l.unit}</div>
                {i === 0 && <div className="sg-link" aria-hidden><span>Tag ↓</span><span>↑ Reverse</span></div>}
              </div>
              <div className="sg-arrow" aria-hidden>→</div>
              <FlowList title="Goes out" flows={l.outs} side="out" />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Set aside" hint="Stock that is yours but is not on the shelf to sell. Each has one way back.">
        <div className="sg-aside">
          {ASIDE.map((a) => (
            <div key={a.name} className="sg-aside__card">
              <div className="sg-aside__name">{a.name}</div>
              <div className="sg-aside__means">{a.means}</div>
              <div className="sg-aside__back"><span>Comes back by</span>{a.back}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="What happened, and where to record it" hint="Find what you did in the first column.">
        <div className="sg-card">
          <table className="table">
            <thead><tr><th style={{ width: 280 }}>What happened</th><th style={{ width: 300 }}>Record it here</th><th>What it does to stock</th></tr></thead>
            <tbody>
              {RECIPES.map((r) => (
                <tr key={r.did}>
                  <td style={{ whiteSpace: 'normal' }}><b>{r.did}</b></td>
                  <td style={{ whiteSpace: 'normal', fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{r.record}</td>
                  <td>{r.effect}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Keeping it right" hint="Stock only drifts when a move is made on the counter and not on the screen.">
        <div className="sg-card">
          <table className="table">
            <thead><tr><th style={{ width: 180 }}>When</th><th>Do this</th></tr></thead>
            <tbody>{ROUTINE.map((r) => <tr key={r.when}><td><b>{r.when}</b></td><td>{r.todo}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="sg-hint" style={{ marginTop: 'var(--s3)' }}>
          Never fix stock by typing a new figure over an old one. Every correction has its own screen above, and each one leaves a line in the audit trail.
        </p>
      </Section>
    </div>
  );
}
