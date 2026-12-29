import { z } from 'zod';
import type { Piece } from './inventory';

export const BunchCreateInput = z.object({
  pieceIds: z.array(z.number().int().positive()).min(2).max(50),
  note: z.string().trim().max(120).default(''),
});
export type BunchCreateInput = z.input<typeof BunchCreateInput>;

export type BunchPiece = Piece & { itemName: string };
/** A bunch with the members still in stock (a member that was sold on its own no longer counts). */
export type Bunch = { id: number; tagCode: string; note: string; createdAt: number; pieces: BunchPiece[] };
