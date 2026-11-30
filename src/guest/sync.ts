import { hexToBytes } from '../ble/shield/bytes';
import { ShieldCommandError } from '../ble/shield/errors';
import {
    encodeAddGuest,
    encodeGuestRevoke,
    encodeGuestStatus,
    GuestAccessRecord,
    guestCommandOutcome,
    readGuestRevision,
    readGuestStatus,
    shouldProvisionGuest,
    shouldResolveProvision,
    shouldRevokeGuest,
} from './schedule';
import { deleteGuestKey, listGuestAccess, saveGuestAccess, saveGuestKey } from './store';

export interface GuestLockPort {
  isConnected(): boolean;
  lockIdHex(): string | null;
  randomBytes(length: number): Promise<Uint8Array>;
  send(opcode: number, plaintext: Uint8Array): Promise<Uint8Array>;
}

function guestLog(message: string): void {
  console.log(`👤 Guest access: ${message}`);
}

async function remember(record: GuestAccessRecord): Promise<void> {
  await saveGuestAccess(record);
}

export async function syncGuestAccess(deviceId: string, now: number, port: GuestLockPort): Promise<GuestAccessRecord[]> {
  const records = await listGuestAccess(deviceId);
  for (const record of records) {
    if (!port.isConnected()) break;
    try {
      if (shouldResolveProvision(record)) await resolveProvision(record, port);
      else if (shouldProvisionGuest(record, now)) await provisionGuest(record, port);
      if (shouldRevokeGuest(record, now)) await revokeGuest(record, now, port);
    } catch (error) {
      guestLog(`stopped for ${record.email} on device ${deviceId}. ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
  return listGuestAccess(deviceId);
}

async function resolveProvision(record: GuestAccessRecord, port: GuestLockPort): Promise<void> {
  const status = await readStatus(record, port);
  if (status === 'missing') {
    await deleteGuestKey(record.guestIdHex);
    record.guestIdHex = '';
    record.lockIdHex = '';
    record.provisionUnknown = false;
    record.revision = null;
    await remember(record);
    guestLog(`guest ${record.email} was not on the lock. It can be provisioned again.`);
    return;
  }
  if (status === 'unavailable') {
    guestLog(`guest ${record.email} provision result is still unknown.`);
    return;
  }
  record.provisionUnknown = false;
  record.provisionedAt = record.provisionedAt ?? Date.now();
  record.revision = status.revision;
  record.keyVersion = status.version || 1;
  await remember(record);
  guestLog(`guest ${record.email} is enabled at revision ${status.revision}.`);
}

async function provisionGuest(record: GuestAccessRecord, port: GuestLockPort): Promise<void> {
  const lockIdHex = port.lockIdHex();
  if (!lockIdHex) {
    guestLog(`guest ${record.email} was not provisioned. The connected lock id is missing.`);
    return;
  }
  const guestId = await port.randomBytes(16);
  const guestKey = await port.randomBytes(32);
  record.guestIdHex = Array.from(guestId, (byte) => byte.toString(16).padStart(2, '0')).join('');
  record.lockIdHex = lockIdHex;
  record.provisionUnknown = true;
  await saveGuestKey(record.guestIdHex, guestKey);
  await remember(record);
  let plaintext: Uint8Array;
  try {
    plaintext = await port.send(0x0101, encodeAddGuest(guestId, guestKey));
  } catch (error) {
    if (error instanceof ShieldCommandError) {
      guestLog(`ADD_GUEST result is unknown for ${record.email}. The guest stays scheduled until status confirms it.`);
      return;
    }
    await deleteGuestKey(record.guestIdHex);
    record.guestIdHex = '';
    record.lockIdHex = '';
    record.provisionUnknown = false;
    await remember(record);
    throw error;
  }
  const outcome = guestCommandOutcome(plaintext);
  if (outcome !== 'success') {
    await deleteGuestKey(record.guestIdHex);
    record.guestIdHex = '';
    record.lockIdHex = '';
    record.provisionUnknown = false;
    await remember(record);
    guestLog(`ADD_GUEST was rejected for ${record.email}. The guest stays scheduled.`);
    return;
  }
  record.provisionUnknown = false;
  record.provisionedAt = Date.now();
  record.revision = readGuestRevision(plaintext);
  record.keyVersion = 1;
  await remember(record);
  guestLog(`guest ${record.email} provisioned at revision ${record.revision}.`);
}

async function revokeGuest(record: GuestAccessRecord, now: number, port: GuestLockPort): Promise<void> {
  if (record.revokeRequestedAt == null) {
    record.revokeRequestedAt = now;
    await remember(record);
    guestLog(`revocation pending for ${record.email}. The lock has not confirmed it.`);
  }
  const status = await readStatus(record, port);
  if (status === 'missing') {
    guestLog(`guest ${record.email} status is unavailable. Revocation stays pending.`);
    return;
  }
  if (status === 'unavailable') return;
  if (!status.enabled) {
    guestLog(`guest ${record.email} is disabled on the lock. Key erasure is not confirmed, so revocation stays pending until revoke succeeds.`);
  }
  let plaintext: Uint8Array;
  try {
    plaintext = await port.send(0x0103, encodeGuestRevoke(hexToBytes(record.guestIdHex), status.revision));
  } catch (error) {
    if (error instanceof ShieldCommandError) {
      guestLog(`REVOKE_USER result is unknown for ${record.email}. Revocation stays pending.`);
      return;
    }
    throw error;
  }
  if (guestCommandOutcome(plaintext) !== 'success') {
    guestLog(`REVOKE_USER was rejected for ${record.email}. Revocation stays pending.`);
    return;
  }
  record.revision = readGuestRevision(plaintext);
  record.revocationConfirmedAt = Date.now();
  await deleteGuestKey(record.guestIdHex);
  await remember(record);
  guestLog(`revocation confirmed for ${record.email} at revision ${record.revision}.`);
}

async function readStatus(
  record: GuestAccessRecord,
  port: GuestLockPort
): Promise<{ enabled: boolean; revision: number; version: number } | 'missing' | 'unavailable'> {
  if (!record.guestIdHex) return 'missing';
  try {
    const plaintext = await port.send(0x0108, encodeGuestStatus(hexToBytes(record.guestIdHex)));
    const outcome = guestCommandOutcome(plaintext);
    if (outcome === 'unknown_user') return 'missing';
    if (outcome !== 'success') return 'unavailable';
    const status = readGuestStatus(plaintext);
    if (status.revision <= 0) return 'unavailable';
    return status;
  } catch (error) {
    if (error instanceof ShieldCommandError) return 'unavailable';
    throw error;
  }
}
