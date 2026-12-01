import { concat, nonzero, readU32, writeU32 } from '../ble/shield/bytes';

export type GuestAccessState = 'scheduled' | 'active' | 'revocation_pending' | 'revocation_confirmed' | 'expired';

export interface GuestAccessRecord {
  id: string;
  deviceId: string;
  email: string;
  phone: string;
  startsAt: number;
  endsAt: number;
  guestIdHex: string;
  lockIdHex: string;
  keyVersion: number;
  revision: number | null;
  /** An ADD_GUEST attempt whose authenticated result was lost. */
  provisionUnknown: boolean;
  provisionedAt: number | null;
  revokeRequestedAt: number | null;
  revocationConfirmedAt: number | null;
}

export function formatAccessTime(ms: number): string {
  const date = new Date(ms);
  const part = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}`;
}

export function parseAccessTime(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
    date.getHours() !== hour || date.getMinutes() !== minute
  ) return null;
  return date.getTime();
}

export function guestAccessState(record: GuestAccessRecord, now: number): GuestAccessState {
  if (record.revocationConfirmedAt != null) return 'revocation_confirmed';
  if (record.provisionedAt != null && (record.revokeRequestedAt != null || now >= record.endsAt)) {
    return 'revocation_pending';
  }
  if (record.provisionedAt == null && now >= record.endsAt) return 'expired';
  if (record.provisionedAt != null && now >= record.startsAt && now < record.endsAt) return 'active';
  return 'scheduled';
}

export type GuestPhoneKind = 'ready' | 'pending' | 'scheduled' | 'confirmed' | 'expired' | 'missing';

function identityDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function recordMatches(record: GuestAccessRecord, email: string, phone: string): boolean {
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail && record.email === normalizedEmail) return true;
  const left = identityDigits(phone);
  const right = identityDigits(record.phone);
  if (left.length < 8 || right.length < 8) return false;
  const width = Math.min(left.length, right.length, 10);
  return left.slice(-width) === right.slice(-width);
}

/** Choose the signed-in guest's record. After the saved end time this phone will not unlock, even if the lock has not confirmed revocation yet. */
export function selectGuestPhone(
  records: GuestAccessRecord[],
  identity: { email?: string; phone?: string },
  now: number,
  hasKey: (record: GuestAccessRecord) => boolean
): { kind: GuestPhoneKind; record: GuestAccessRecord | null } {
  const matches = records.filter((record) => recordMatches(record, identity.email || '', identity.phone || ''));
  if (matches.length === 0) return { kind: 'missing', record: null };
  const order: GuestPhoneKind[] = ['ready', 'pending', 'scheduled', 'confirmed', 'expired', 'missing'];
  const ranked = matches.map((record) => {
    const state = guestAccessState(record, now);
    const keyed = hasKey(record) && !!record.lockIdHex && !!record.guestIdHex;
    let kind: GuestPhoneKind = 'missing';
    if (now >= record.endsAt) kind = state === 'revocation_confirmed' ? 'confirmed' : 'expired';
    else if (state === 'active' && keyed) kind = 'ready';
    else if (state === 'revocation_pending' && keyed) kind = 'pending';
    else if (state === 'scheduled') kind = 'scheduled';
    else if (state === 'revocation_confirmed') kind = 'confirmed';
    else if (state === 'expired') kind = 'expired';
    return { kind, record };
  });
  ranked.sort((left, right) => order.indexOf(left.kind) - order.indexOf(right.kind) || right.record.startsAt - left.record.startsAt);
  return ranked[0];
}

export function parseGuestResult(plaintext: Uint8Array): { result: number; process: number | null; counter: bigint | null } {
  if (plaintext.length < 1) return { result: 0xff, process: null, counter: null };
  if (plaintext[0] !== 0x00 || plaintext.length < 33) return { result: plaintext[0], process: null, counter: null };
  let counter = 0n;
  for (let index = 1; index < 9; index++) counter = (counter << 8n) | BigInt(plaintext[index]);
  return { result: 0x00, process: plaintext[11], counter };
}

/** Lookup is finished. 0x04 and a missing process stay pending so the phone does not start another motion. */
export function guestLookupSettled(process: number | null): boolean {
  return process === 0x02 || process === 0x03 || process === 0xff;
}

export function guestProcessLabel(process: number | null, action: 'lock' | 'unlock' = 'unlock'): string {
  const verb = action === 'lock' ? 'locking' : 'unlocking';
  const done = action === 'lock' ? 'locked' : 'unlocked';
  if (process === 0x02) return action === 'lock' ? 'The lock finished locking.' : 'The lock finished unlocking.';
  if (process === 0x03) return `The lock reported that ${verb} failed.`;
  if (process === 0x04) return `The lock is still ${verb}.`;
  if (process === 0xff) return `The ${done} outcome is unknown. Check the door before trying again.`;
  return action === 'lock'
    ? 'The lock did not confirm that the door locked.'
    : 'The lock did not confirm that the door unlocked.';
}

export function guestAccessLabel(state: GuestAccessState): string {
  if (state === 'scheduled') return 'Scheduled';
  if (state === 'active') return 'Active';
  if (state === 'revocation_pending') return 'Revocation pending';
  if (state === 'revocation_confirmed') return 'Revocation confirmed';
  return 'Expired';
}

/** The lock has no clock. Provision only inside the window, after the start. */
export function shouldProvisionGuest(record: GuestAccessRecord, now: number): boolean {
  return record.provisionedAt == null &&
    record.revocationConfirmedAt == null &&
    record.revokeRequestedAt == null &&
    !record.provisionUnknown &&
    !record.guestIdHex &&
    now >= record.startsAt &&
    now < record.endsAt;
}

export function shouldResolveProvision(record: GuestAccessRecord): boolean {
  return record.provisionedAt == null && record.provisionUnknown && !!record.guestIdHex;
}

export function shouldRevokeGuest(record: GuestAccessRecord, now: number): boolean {
  return record.provisionedAt != null &&
    record.revocationConfirmedAt == null &&
    (record.revokeRequestedAt != null || now >= record.endsAt);
}

export function encodeAddGuest(guestId: Uint8Array, guestKey: Uint8Array): Uint8Array {
  if (guestId.length !== 16 || guestKey.length !== 32 || !nonzero(guestId) || !nonzero(guestKey)) {
    throw new Error('Guest provisioning needs a new guest id and key.');
  }
  return concat(guestId, guestKey, new Uint8Array([0x00]), writeU32(1));
}

export function encodeGuestStatus(guestId: Uint8Array): Uint8Array {
  if (guestId.length !== 16 || !nonzero(guestId)) throw new Error('Guest status needs a guest id.');
  return concat(new Uint8Array([0x01]), guestId);
}

export function encodeGuestRevoke(guestId: Uint8Array, revision: number): Uint8Array {
  if (guestId.length !== 16 || !nonzero(guestId) || !Number.isInteger(revision) || revision <= 0) {
    throw new Error('Guest revoke needs the current record revision.');
  }
  return concat(new Uint8Array([0x01]), guestId, writeU32(revision));
}

export function readGuestRevision(plaintext: Uint8Array): number {
  if (plaintext.length < 5 || plaintext[0] !== 0x00) {
    throw new Error('Guest command was not confirmed.');
  }
  const revision = readU32(plaintext, 1);
  if (revision <= 0) throw new Error('Guest command did not return a revision.');
  return revision;
}

export function readGuestStatus(plaintext: Uint8Array): { enabled: boolean; revision: number; version: number } {
  if (plaintext.length < 36 || plaintext[0] !== 0x00) {
    throw new Error('Guest status was not confirmed.');
  }
  return {
    version: readU32(plaintext, 18),
    revision: readU32(plaintext, 22),
    enabled: plaintext[26] === 0x01,
  };
}

export function guestCommandOutcome(plaintext: Uint8Array | null | undefined): 'success' | 'unknown_user' | 'rejected' | 'unknown' {
  if (plaintext == null || plaintext.length < 1) return 'unknown';
  if (plaintext[0] === 0x00) return 'success';
  if (plaintext[0] === 0x03) return 'unknown_user';
  return 'rejected';
}

export function newGuestRecord(input: {
  deviceId: string;
  email: string;
  phone: string;
  startsAt: number;
  endsAt: number;
  now: number;
}): GuestAccessRecord {
  if (!input.deviceId.trim() || !input.email.trim()) throw new Error('Guest invitation is missing a lock or email.');
  if (!(input.endsAt > input.startsAt)) throw new Error('Access end must be after it starts.');
  let hash = 0;
  for (const char of input.email.trim().toLowerCase()) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return {
    id: `${input.now.toString(36)}-${hash.toString(16)}`,
    deviceId: input.deviceId,
    email: input.email.trim().toLowerCase(),
    phone: input.phone.trim(),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    guestIdHex: '',
    lockIdHex: '',
    keyVersion: 1,
    revision: null,
    provisionUnknown: false,
    provisionedAt: null,
    revokeRequestedAt: null,
    revocationConfirmedAt: null,
  };
}
