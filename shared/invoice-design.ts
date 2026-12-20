import { z } from 'zod';

// How the printed bill looks. Saved once (Settings key `invoice_design`) and applied to every
// bill and estimate printed after that. Built-in templates + options, plus the shop's own saved templates — there is no free layout.
export const INVOICE_TEMPLATES = ['ledger', 'classic', 'compact', 'letterhead'] as const;
export const INVOICE_PAPERS = ['A5', 'A4', 'thermal80'] as const;
export const INVOICE_FONTS = ['sans', 'serif', 'mono'] as const;

export const InvoiceDesign = z.object({
  template: z.enum(INVOICE_TEMPLATES).default('ledger'),
  paper: z.enum(INVOICE_PAPERS).default('A5'),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#B8892E'),
  font: z.enum(INVOICE_FONTS).default('sans'),
  showLogo: z.boolean().default(true),
  /** File name of the shop's own logo image (kept beside the design photos); null = the built-in mark. */
  logoFile: z.string().max(80).regex(/^[\w.-]+$/).nullable().default(null),
  show: z.object({
    hsn: z.boolean().default(true),
    making: z.boolean().default(true),
    taxColumns: z.boolean().default(true),
    buyerGstin: z.boolean().default(true),
    buyerAddress: z.boolean().default(true),
    oldGold: z.boolean().default(true),
    watermark: z.boolean().default(true),
    signature: z.boolean().default(false),
  }).default({}),
  /** Blank space left at the top for pre-printed paper, in millimetres (letterhead template only). */
  letterheadGapMm: z.number().int().min(0).max(120).default(40),
  footer: z.string().max(200).default('E&OE  ·  Goods once sold cannot be returned  ·  Subject to local jurisdiction'),
  terms: z.string().max(600).default(''),
});
export type InvoiceDesign = z.infer<typeof InvoiceDesign>;

export const DEFAULT_INVOICE_DESIGN: InvoiceDesign = InvoiceDesign.parse({});

/** The shop's own templates: a whole design saved under a name, to switch between. */
export const MAX_OWN_TEMPLATES = 12;
export const OwnTemplate = z.object({ name: z.string().trim().min(1).max(40), design: InvoiceDesign });
export type OwnTemplate = z.infer<typeof OwnTemplate>;
export const OwnTemplates = z.array(OwnTemplate).max(MAX_OWN_TEMPLATES)
  .refine((ts) => new Set(ts.map((t) => t.name.toLowerCase())).size === ts.length, { message: 'two templates have the same name' });

export const TEMPLATE_INFO: Record<(typeof INVOICE_TEMPLATES)[number], { name: string; about: string }> = {
  ledger:     { name: 'Ledger',     about: 'Dark band across the top, gold hairlines — the house style.' },
  classic:    { name: 'Classic',    about: 'Shop name centred, plain rules, no colour band.' },
  compact:    { name: 'Compact',    about: 'One-line header and tight rows — more items per page.' },
  letterhead: { name: 'Letterhead', about: 'Leaves the top blank for pre-printed paper.' },
};
