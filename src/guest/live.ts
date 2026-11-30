import { smartLockService } from '../ble/SmartLockService';
import { randomBytes } from '../ble/shield/random';
import { GuestAccessRecord, newGuestRecord } from './schedule';
import { listGuestAccess, saveGuestAccess } from './store';
import { fillGuestSpares } from './spares';
import { GuestLockPort, syncGuestAccess } from './sync';

function livePort(): GuestLockPort {
  return {
    isConnected: () => smartLockService.isConnected(),
    lockIdHex: () => smartLockService.guestLockIdHex(),
    randomBytes: (length) => randomBytes(length),
    send: (opcode, plaintext) => smartLockService.sendGuestAdmin(opcode, plaintext),
  };
}

export async function rememberGuestWindow(input: {
  deviceId: string;
  email: string;
  phone: string;
  startsAt: number;
  endsAt: number;
}): Promise<void> {
  const record = newGuestRecord({ ...input, now: Date.now() });
  await saveGuestAccess(record);
  await syncGuestAccess(input.deviceId, Date.now(), livePort());
}

export async function refreshGuestAccess(deviceId: string): Promise<GuestAccessRecord[]> {
  return syncGuestAccess(deviceId, Date.now(), livePort());
}

export async function fillGuestSparesForDevice(deviceId: string): Promise<number> {
  return fillGuestSpares(deviceId, livePort());
}

export async function requestGuestRevocation(deviceId: string, recordId: string): Promise<void> {
  const records = await listGuestAccess(deviceId);
  const record = records.find((item) => item.id === recordId);
  if (!record || record.revocationConfirmedAt != null) return;
  const now = Date.now();
  if (record.provisionedAt == null) {
    record.endsAt = now;
    record.revokeRequestedAt = now;
    await saveGuestAccess(record);
    return;
  }
  record.revokeRequestedAt = now;
  await saveGuestAccess(record);
  await syncGuestAccess(deviceId, now, livePort());
}
