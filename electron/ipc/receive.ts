import type { IpcMain } from 'electron';
import { getDb } from '../db';
import { currentActor } from '../auth';
import { postReceive } from '../receive';
import { CH } from '../../shared/ipc';
import { ReceiveInput } from '../../shared/receive';
import { on } from './_shared';

export function register(ipc: IpcMain): void {
  on(ipc, CH.receivePost, ReceiveInput, (p) => postReceive(getDb(), p, currentActor()));
}
