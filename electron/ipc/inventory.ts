import type { IpcMain } from 'electron';
import { getDb } from '../db';
import { currentActor } from '../auth';
import { postPurchaseBill, convertLot } from '../inventory';
import { CH } from '../../shared/ipc';
import { PurchaseBillInput, ConvertInput } from '../../shared/inventory';
import { on } from './_shared';

export function register(ipc: IpcMain): void {
  on(ipc, CH.billsCreate, PurchaseBillInput, (p) => postPurchaseBill(getDb(), p, currentActor()));
  on(ipc, CH.convertLot, ConvertInput, (p) => convertLot(getDb(), p, currentActor()));
}
