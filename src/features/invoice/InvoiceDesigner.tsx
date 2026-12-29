/* Invoice design — pick a template, set a few options, see the bill change beside it.
 * The preview is the real PDF renderer drawing a made-up bill; saving applies the design
 * to every bill and estimate printed from then on. Already-printed PDFs are not touched. */

import { useEffect, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation, errText } from '@/lib/useAsync';
import {
  DEFAULT_INVOICE_DESIGN, INVOICE_FONTS, INVOICE_PAPERS, INVOICE_TEMPLATES, TEMPLATE_INFO, MAX_OWN_TEMPLATES, type InvoiceDesign, type OwnTemplate,
} from '@shared/invoice-design';
import { Sheet, Button, Field, Pill, Progress, InlineAlert, toast } from '@/components/ui';

const PAPER_LABEL: Record<InvoiceDesign['paper'], string> = { A5: 'A5', A4: 'A4', thermal80: 'Thermal 80 mm' };
const FONT_LABEL: Record<InvoiceDesign['font'], string> = { sans: 'Sans (Helvetica)', serif: 'Serif (Times)', mono: 'Typewriter (Courier)' };
const ACCENTS = ['#B8892E', '#0F2A26', '#7A1F2B', '#1F3A5F', '#4A4A4A', '#000000'];
const SHOW: { key: keyof InvoiceDesign['show']; label: string }[] = [
  { key: 'hsn', label: 'HSN code on each line' },
  { key: 'making', label: 'Making charge column' },
  { key: 'taxColumns', label: 'Taxable and tax columns' },
  { key: 'buyerGstin', label: 'Buyer GSTIN' },
  { key: 'buyerAddress', label: 'Buyer address' },
  { key: 'oldGold', label: 'Old gold / silver details' },
  { key: 'watermark', label: 'Watermark behind the bill' },
  { key: 'signature', label: 'Signature line' },
];
const PREVIEW_DELAY_MS = 350;

export function InvoiceDesigner() {
  const saved = useAsync<InvoiceDesign>(() => invoke(CH.invoiceDesignGet), []);
  const [draft, setDraft] = useState<InvoiceDesign | null>(null);
  const [preview, setPreview] = useState<{ file: string; rev: number } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const rev = useRef(0);
  const save = useMutation<InvoiceDesign, InvoiceDesign>((d) => invoke(CH.invoiceDesignSet, d));
  const pickLogo = useMutation<void, { file: string | null }>(() => invoke(CH.invoiceLogoPick));
  const openPdf = useMutation<InvoiceDesign, unknown>((design) => invoke(CH.invoicePreview, { design, open: true }));
  // the shop's own templates: whole designs saved under a name
  const own = useAsync<OwnTemplate[]>(() => invoke(CH.invoiceTemplatesGet), []);
  const saveOwn = useMutation<OwnTemplate[], OwnTemplate[]>((list) => invoke(CH.invoiceTemplatesSet, list));
  const [ownName, setOwnName] = useState('');

  if (draft === null && saved.data) setDraft(saved.data);

  // redraw the preview a moment after the last change; a slow earlier render never overwrites a newer one
  useEffect(() => {
    if (!draft) return;
    const mine = ++rev.current;
    const t = setTimeout(async () => {
      setRendering(true);
      try {
        const r = await invoke<{ file: string }>(CH.invoicePreview, { design: draft, open: false });
        if (mine === rev.current) { setPreview({ file: r.file, rev: mine }); setPreviewErr(null); }
      } catch (e) {
        if (mine === rev.current) setPreviewErr(errText(e));
      } finally {
        if (mine === rev.current) setRendering(false);
      }
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(t);
  }, [draft]);

  if (saved.error) return <div className="ds-v2" style={{ padding: 16 }}><InlineAlert message={saved.error} onDismiss={() => void saved.reload()} /></div>;
  if (!draft) return <div className="ds-v2" style={{ padding: 16 }}><Progress /></div>;

  const set = (patch: Partial<InvoiceDesign>) => setDraft({ ...draft, ...patch });
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved.data);
  const accentOk = /^#[0-9a-fA-F]{6}$/.test(draft.accent);
  const thermal = draft.paper === 'thermal80';

  async function onSave() {
    if (!draft || !accentOk) return;
    try { await save.run(draft); await saved.reload(); toast.success('Invoice design saved — new bills will use it'); } catch { /* surfaced via save.error */ }
  }
  const ownList = own.data ?? [];
  const nameKey = ownName.trim().toLowerCase();
  const replacing = ownList.some((t) => t.name.toLowerCase() === nameKey);
  async function keepOwn(list: OwnTemplate[], done: string) {
    try { await saveOwn.run(list); await own.reload(); toast.success(done); } catch { /* surfaced via saveOwn.error */ }
  }
  async function onSaveOwn() {
    const name = ownName.trim();
    if (!draft || !name || !accentOk) return;
    const rest = ownList.filter((t) => t.name.toLowerCase() !== nameKey);
    if (rest.length >= MAX_OWN_TEMPLATES) { toast.error(`You can keep up to ${MAX_OWN_TEMPLATES} templates — delete one first`); return; }
    await keepOwn([...rest, { name, design: draft }], `Template “${name}” ${replacing ? 'updated' : 'saved'}`);
    setOwnName('');
  }
  async function onDeleteOwn(t: OwnTemplate) {
    if (!window.confirm(`Delete your template “${t.name}”? Bills already printed are not affected.`)) return;
    await keepOwn(ownList.filter((x) => x.name !== t.name), `Template “${t.name}” deleted`);
  }

  async function onPickLogo() {
    try { const r = await pickLogo.run(); if (r.file) set({ logoFile: r.file, showLogo: true }); } catch { /* surfaced via pickLogo.error */ }
  }

  return (
    <div className="ds-v2 inv-designer">
      {/* ---------- options ---------- */}
      <div className="inv-designer__opts">
        <Sheet title="Template">
          <div className="inv-tpl" role="radiogroup" aria-label="Template">
            {INVOICE_TEMPLATES.map((t) => (
              <button key={t} role="radio" aria-checked={draft.template === t} className={`inv-tpl__card${draft.template === t ? ' on' : ''}`}
                onClick={() => set({ template: t })}>
                <span className={`inv-tpl__thumb inv-tpl__thumb--${t}`} aria-hidden><i /><i /><i /></span>
                <span className="inv-tpl__name">{TEMPLATE_INFO[t].name}</span>
                <span className="inv-tpl__about">{TEMPLATE_INFO[t].about}</span>
              </button>
            ))}
          </div>
        </Sheet>

        <Sheet title="Your templates">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
            {[own.error, saveOwn.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
            {ownList.length === 0 && <div className="field__hint">Set the bill up the way you want it, then save it here under a name. Keep several and switch between them.</div>}
            {ownList.map((t) => {
              const active = JSON.stringify(t.design) === JSON.stringify(draft);
              return (
                <div key={t.name} style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)' }}>
                  <button className={`inv-own${active ? ' on' : ''}`} aria-pressed={active} onClick={() => setDraft(t.design)}>
                    <b>{t.name}</b>
                    <span>{TEMPLATE_INFO[t.design.template].name} · {PAPER_LABEL[t.design.paper]}</span>
                  </button>
                  <Button variant="link" aria-label={`Delete template ${t.name}`} disabled={saveOwn.loading} onClick={() => void onDeleteOwn(t)}>delete</Button>
                </div>
              );
            })}
            <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'end' }}>
              <div style={{ flex: 1 }}>
                <Field label="Save what is on screen as" placeholder="e.g. Wholesale A4" maxLength={40} value={ownName} onChange={(e) => setOwnName(e.target.value)} />
              </div>
              <Button onClick={() => void onSaveOwn()} disabled={!ownName.trim() || !accentOk || saveOwn.loading}>{replacing ? 'Update' : 'Save template'}</Button>
            </div>
            <div className="field__hint">Picking one loads it here. Press “Save design” below to make it the one bills print with.</div>
          </div>
        </Sheet>

        <Sheet title="Paper and type">
          <div className="field">
            <span className="field__label" id="inv-paper">Paper</span>
            <div className="inv-seg" role="radiogroup" aria-labelledby="inv-paper">
              {INVOICE_PAPERS.map((p) => (
                <button key={p} role="radio" aria-checked={draft.paper === p} className={draft.paper === p ? 'on' : ''} onClick={() => set({ paper: p })}>
                  {PAPER_LABEL[p]}
                </button>
              ))}
            </div>
            {thermal && <div className="field__hint">A roll prints in black only, in one column; the template only decides whether the shop header is printed.</div>}
          </div>
          <div className="field" style={{ marginTop: 'var(--s3)' }}>
            <label className="field__label" htmlFor="inv-font">Typeface</label>
            <select id="inv-font" className="input" value={draft.font} onChange={(e) => set({ font: e.target.value as InvoiceDesign['font'] })}>
              {INVOICE_FONTS.map((f) => <option key={f} value={f}>{FONT_LABEL[f]}</option>)}
            </select>
            <div className="field__hint">amounts always print in typewriter figures so columns line up</div>
          </div>
          <div className="field" style={{ marginTop: 'var(--s3)' }}>
            <span className="field__label" id="inv-accent">Accent colour</span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} role="group" aria-labelledby="inv-accent">
              {ACCENTS.map((c) => (
                <button key={c} className={`inv-swatch${draft.accent.toLowerCase() === c.toLowerCase() ? ' on' : ''}`} style={{ background: c }}
                  aria-label={`Accent ${c}`} aria-pressed={draft.accent.toLowerCase() === c.toLowerCase()} onClick={() => set({ accent: c })} />
              ))}
              <input type="color" aria-label="Custom accent colour" value={accentOk ? draft.accent : '#B8892E'}
                onChange={(e) => set({ accent: e.target.value.toUpperCase() })} style={{ width: 34, height: 28, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'none' }} />
            </div>
          </div>
          {draft.template === 'letterhead' && !thermal && (
            <div style={{ marginTop: 'var(--s3)' }}>
              <Field label="Blank space at the top (mm)" numeric type="number" min={0} max={120} step={1} value={draft.letterheadGapMm}
                onChange={(e) => set({ letterheadGapMm: Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0))) })}
                hint="height of your pre-printed header" />
            </div>
          )}
        </Sheet>

        <Sheet title="Logo">
          <label className="inv-check">
            <input type="checkbox" checked={draft.showLogo} onChange={(e) => set({ showLogo: e.target.checked })} /> Print a logo
          </label>
          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginTop: 'var(--s2)', flexWrap: 'wrap' }}>
            {draft.logoFile
              ? <img src={`photo://${draft.logoFile}`} alt="Shop logo" style={{ height: 36, maxWidth: 110, objectFit: 'contain', border: '1px solid var(--border)', borderRadius: 6, background: '#fff' }} />
              : <Pill>built-in mark</Pill>}
            <Button onClick={() => void onPickLogo()} disabled={pickLogo.loading}>{draft.logoFile ? 'Change image…' : 'Use my own image…'}</Button>
            {draft.logoFile && <Button variant="link" onClick={() => set({ logoFile: null })}>use built-in mark</Button>}
          </div>
          {pickLogo.error && <InlineAlert message={pickLogo.error} onDismiss={pickLogo.clearError} />}
          <div className="field__hint" style={{ marginTop: 'var(--s2)' }}>PNG or JPG, up to 2 MB. A wide logo on a clear or white background prints best.</div>
        </Sheet>

        <Sheet title="What the bill shows">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px var(--s3)' }}>
            {SHOW.map((s) => (
              <label key={s.key} className="inv-check">
                <input type="checkbox" checked={draft.show[s.key]} onChange={(e) => set({ show: { ...draft.show, [s.key]: e.target.checked } })} /> {s.label}
              </label>
            ))}
          </div>
        </Sheet>

        <Sheet title="Footer and terms">
          <Field label="Footer line" maxLength={200} value={draft.footer} onChange={(e) => set({ footer: e.target.value })} />
          <div className="field" style={{ marginTop: 'var(--s3)' }}>
            <label className="field__label" htmlFor="inv-terms">Terms</label>
            <textarea id="inv-terms" className="input" rows={4} maxLength={600} value={draft.terms} style={{ height: 'auto', resize: 'vertical', padding: 8 }}
              onChange={(e) => set({ terms: e.target.value })} placeholder="e.g. Exchange within 7 days with this bill. Hallmarking charges extra." />
            <div className="field__hint">printed small above the footer; left out if the page is full</div>
          </div>
        </Sheet>

        <div className="inv-designer__actions">
          <Button variant="primary" disabled={!dirty || !accentOk || save.loading} onClick={() => void onSave()}>
            {save.loading ? 'Saving…' : dirty ? 'Save design' : 'Saved'}
          </Button>
          <Button disabled={!dirty} onClick={() => saved.data && setDraft(saved.data)}>Undo changes</Button>
          <Button variant="link" onClick={() => setDraft({ ...DEFAULT_INVOICE_DESIGN })}>reset to the original</Button>
        </div>
        {save.error && <InlineAlert message={save.error} onDismiss={save.clearError} />}
      </div>

      {/* ---------- preview ---------- */}
      <div className="inv-designer__preview">
        <div className="inv-designer__bar">
          <span>Preview · sample bill{dirty ? ' · not saved yet' : ''}</span>
          {rendering && <span style={{ color: 'var(--text-mute)' }}>drawing…</span>}
          <Button variant="link" style={{ marginLeft: 'auto' }} disabled={openPdf.loading} onClick={() => void openPdf.run(draft).catch(() => undefined)}>
            open as PDF
          </Button>
        </div>
        {previewErr && <InlineAlert message={previewErr} onDismiss={() => setPreviewErr(null)} />}
        {openPdf.error && <InlineAlert message={openPdf.error} onDismiss={openPdf.clearError} />}
        {preview
          ? <iframe key={preview.rev} title="Invoice preview" className="inv-designer__frame"
              src={`photo://${preview.file}?v=${preview.rev}#toolbar=0&navpanes=0&view=FitH`} />
          : <div style={{ padding: 16 }}><Progress /></div>}
      </div>
    </div>
  );
}
