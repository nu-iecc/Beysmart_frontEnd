import AsyncStorage from '@react-native-async-storage/async-storage';
import { bytesToHex, hexToBytes } from '../ble/shield/bytes';
import { GuestAccessRecord } from './schedule';

const RECORD_KEY = 'shield-guest-access-v1';
const KEY_KEY = 'shield-guest-keys-v1';
const CURSOR_KEY = 'shield-guest-cursor-v1';

function normalize(hex: string): string {
  return hex.trim().toLowerCase();
}

async function readRecords(): Promise<GuestAccessRecord[]> {
  const raw = await AsyncStorage.getItem(RECORD_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as GuestAccessRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeRecords(records: GuestAccessRecord[]): Promise<void> {
  await AsyncStorage.setItem(RECORD_KEY, JSON.stringify(records));
}

async function readKeys(): Promise<Record<string, string>> {
  const raw = await AsyncStorage.getItem(KEY_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function listGuestAccess(deviceId: string): Promise<GuestAccessRecord[]> {
  return (await readRecords())
    .filter((record) => record.deviceId === deviceId)
    .sort((left, right) => left.startsAt - right.startsAt);
}

export async function listAllGuestAccess(): Promise<GuestAccessRecord[]> {
  return (await readRecords()).sort((left, right) => left.startsAt - right.startsAt);
}

export async function saveGuestAccess(record: GuestAccessRecord): Promise<void> {
  const records = await readRecords();
  const index = records.findIndex((item) => item.id === record.id);
  if (index >= 0) records[index] = record;
  else records.push(record);
  await writeRecords(records);
}

export async function saveGuestKey(guestIdHex: string, key: Uint8Array): Promise<void> {
  const id = normalize(guestIdHex);
  if (!/^[0-9a-f]{32}$/.test(id) || key.length !== 32) {
    throw new Error('Guest key was not stored.');
  }
  const keys = await readKeys();
  keys[id] = bytesToHex(key);
  await AsyncStorage.setItem(KEY_KEY, JSON.stringify(keys));
}

export async function loadGuestKey(guestIdHex: string): Promise<Uint8Array | null> {
  const hex = (await readKeys())[normalize(guestIdHex)];
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/.test(hex)) return null;
  return hexToBytes(hex);
}

export async function loadGuestCursor(guestIdHex: string): Promise<{ counter: bigint; pending: boolean; opcode: number | null }> {
  const raw = await AsyncStorage.getItem(CURSOR_KEY);
  if (!raw) return { counter: 0n, pending: false, opcode: null };
  try {
    const parsed = JSON.parse(raw) as Record<string, { counter?: string; pending?: boolean; opcode?: number }>;
    const saved = parsed?.[normalize(guestIdHex)];
    if (!saved || typeof saved.counter !== 'string' || !/^\d+$/.test(saved.counter)) return { counter: 0n, pending: false, opcode: null };
    const opcode = saved.opcode === 0x0001 || saved.opcode === 0x0002 ? saved.opcode : null;
    return { counter: BigInt(saved.counter), pending: saved.pending === true, opcode };
  } catch {
    return { counter: 0n, pending: false, opcode: null };
  }
}

export async function saveGuestCursor(guestIdHex: string, counter: bigint, pending: boolean, opcode?: number): Promise<void> {
  const raw = await AsyncStorage.getItem(CURSOR_KEY);
  let parsed: Record<string, { counter: string; pending: boolean; opcode?: number }> = {};
  if (raw) {
    try {
      const value = JSON.parse(raw) as Record<string, { counter: string; pending: boolean; opcode?: number }>;
      if (value && typeof value === 'object') parsed = value;
    } catch {
      parsed = {};
    }
  }
  const next: { counter: string; pending: boolean; opcode?: number } = { counter: counter.toString(), pending };
  if (opcode === 0x0001 || opcode === 0x0002) next.opcode = opcode;
  parsed[normalize(guestIdHex)] = next;
  await AsyncStorage.setItem(CURSOR_KEY, JSON.stringify(parsed));
}

export async function deleteGuestKey(guestIdHex: string): Promise<void> {
  const keys = await readKeys();
  const id = normalize(guestIdHex);
  if (!Object.prototype.hasOwnProperty.call(keys, id)) return;
  delete keys[id];
  await AsyncStorage.setItem(KEY_KEY, JSON.stringify(keys));
}
