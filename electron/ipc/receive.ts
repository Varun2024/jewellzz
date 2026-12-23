import type { IpcMain } from 'electron';
import { getDb } from '../db';
import { currentActor } from '../auth';
import { postReceive, peekReceiveNo } from '../receive';
import { CH } from '../../shared/ipc';
import { z } from 'zod';
import { ReceiveInput, ReceiveCancelInput, ReceiveReturnInput, ReceiveAddGstInput } from '../../shared/receive';
import { cancelReceive, returnReceive, addGstToReceive, listReceiveBills, getReceiveBill } from '../receivefix';
import { on } from './_shared';

export function register(ipc: IpcMain): void {
  on(ipc, CH.receiveNextNo, null, () => ({ billNo: peekReceiveNo(getDb()) }));
  on(ipc, CH.receivePost, ReceiveInput, (p) => postReceive(getDb(), p, currentActor()));
  // read-only: no audit_log
  on(ipc, CH.receiveBills, z.object({ fromTs: z.number().int().optional(), toTs: z.number().int().optional() }), (r) => listReceiveBills(getDb(), r));
  on(ipc, CH.receiveGet, z.object({ id: z.number().int().positive() }), ({ id }) => getReceiveBill(getDb(), id));
  // each of these writes its own audit_log row inside its transaction
  on(ipc, CH.receiveCancel, ReceiveCancelInput, (p) => cancelReceive(getDb(), p, currentActor()));
  on(ipc, CH.receiveReturn, ReceiveReturnInput, (p) => returnReceive(getDb(), p, currentActor()));
  on(ipc, CH.receiveAddGst, ReceiveAddGstInput, (p) => addGstToReceive(getDb(), p, currentActor()));
}
