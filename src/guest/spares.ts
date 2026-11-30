import { bytesToHex, hexToBytes } from '../ble/shield/bytes';
import { ShieldCommandError } from '../ble/shield/errors';
import { GuestSpareList, GuestSpareUpload, listGuestSpares, uploadGuestSpare } from './remote';
import { encodeAddGuest, encodeGuestRevoke, guestCommandOutcome, readGuestRevision } from './schedule';
import type { GuestLockPort } from './sync';

export interface GuestSpareGateway {
  list(deviceId: string): Promise<GuestSpareList>;
  upload(deviceId: string, body: GuestSpareUpload): Promise<{ ok: true; slots_free: number } | { ok: false; message: string }>;
}

const liveGateway: GuestSpareGateway = {
  list: listGuestSpares,
  upload: uploadGuestSpare,
};

function guestLog(message: string): void {
  console.log(`👤 Guest access: ${message}`);
}

/**
 * Write spare guest keys while the owner is connected, then store each key the lock accepted.
 * A rejected lock command is not uploaded. An accepted key whose upload fails is deleted from the lock.
 */
export async function fillGuestSpares(
  deviceId: string,
  port: GuestLockPort,
  gateway: GuestSpareGateway = liveGateway,
): Promise<number> {
  const id = deviceId.trim();
  if (!id || !port.isConnected()) {
    guestLog('spare keys were not written. The owner is not connected to the lock.');
    return 0;
  }
  const lockIdHex = port.lockIdHex()?.trim().toLowerCase() ?? '';
  if (!/^[0-9a-f]{32}$/.test(lockIdHex)) {
    guestLog('spare keys were not written. The connected lock id is missing.');
    return 0;
  }
  let stored = 0;
  for (let guard = 0; guard < 4; guard += 1) {
    const pool = await gateway.list(id);
    if (pool.slots_free <= 0) {
      guestLog(`lock ${lockIdHex} has ${pool.live_count} live guest keys. No spare was written.`);
      break;
    }
    const created = await createOnLock(port, lockIdHex);
    if (!created) break;
    const uploaded = await gateway.upload(id, created);
    if (!uploaded.ok) {
      guestLog(`spare ${created.guest_id_hex} was accepted by the lock but was not stored. ${uploaded.message}`);
      await deleteAcceptedKey(port, created.guest_id_hex, created.revision);
      break;
    }
    stored += 1;
    guestLog(`spare ${created.guest_id_hex} is stored for lock ${lockIdHex}. ${uploaded.slots_free} slot(s) remain.`);
  }
  return stored;
}

async function createOnLock(port: GuestLockPort, lockIdHex: string): Promise<GuestSpareUpload | null> {
  const guestId = await port.randomBytes(16);
  const guestKey = await port.randomBytes(32);
  let plaintext: Uint8Array;
  try {
    plaintext = await port.send(0x0101, encodeAddGuest(guestId, guestKey));
  } catch (error) {
    if (error instanceof ShieldCommandError) {
      guestLog('ADD_GUEST result is unknown. The spare was not uploaded.');
      return null;
    }
    throw error;
  }
  if (guestCommandOutcome(plaintext) !== 'success') {
    guestLog('ADD_GUEST was rejected. The spare was not uploaded.');
    return null;
  }
  return {
    lock_id_hex: lockIdHex,
    guest_id_hex: bytesToHex(guestId),
    key_version: 1,
    revision: readGuestRevision(plaintext),
    guest_key: bytesToHex(guestKey),
  };
}

async function deleteAcceptedKey(port: GuestLockPort, guestIdHex: string, revision: number): Promise<void> {
  try {
    const plaintext = await port.send(0x0103, encodeGuestRevoke(hexToBytes(guestIdHex), revision));
    guestLog(guestCommandOutcome(plaintext) === 'success'
      ? `spare ${guestIdHex} was deleted from the lock after the upload was rejected.`
      : `spare ${guestIdHex} remains on the lock because deletion was rejected.`);
  } catch (error) {
    if (error instanceof ShieldCommandError) {
      guestLog(`spare ${guestIdHex} remains on the lock because the deletion result is unknown.`);
      return;
    }
    throw error;
  }
}
