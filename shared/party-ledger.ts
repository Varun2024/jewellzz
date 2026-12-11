export type PartyPots = {
  goldFineUg: number;
  silverFineUg: number;
  cashPaise: number;
  byStamp: { category: 'gold' | 'silver'; stamp: string; grossUg: number; fineUg: number }[];
};
