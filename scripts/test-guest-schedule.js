// Run with: node scripts/test-guest-schedule.js
/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const loaded = new Map();

function load(file, mocks = {}) {
  const filename = path.join(root, file);
  if (loaded.has(filename)) return loaded.get(filename);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  loaded.set(filename, mod.exports);
  const realRequire = Module.createRequire(filename);
  mod.require = (id) => {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.startsWith('./') || id.startsWith('../')) {
      return load(path.relative(root, path.resolve(path.dirname(filename), id.endsWith('.ts') ? id : `${id}.ts`)), mocks);
    }
    return realRequire(id);
  };
  const source = fs.readFileSync(filename, 'utf8');
  mod._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  return mod.exports;
}

function memoryStorage() {
  const values = new Map();
  return {
    values,
    async getItem(key) { return values.has(key) ? values.get(key) : null; },
    async setItem(key, value) { values.set(key, String(value)); },
    async removeItem(key) { values.delete(key); },
  };
}

function baseRecord(overrides = {}) {
  return {
    id: 'guest-1',
    deviceId: 'lock-1',
    email: 'guest@example.com',
    phone: '',
    startsAt: 1_000,
    endsAt: 5_000,
    guestIdHex: '',
    lockIdHex: '',
    keyVersion: 1,
    revision: null,
    provisionUnknown: false,
    provisionedAt: null,
    revokeRequestedAt: null,
    revocationConfirmedAt: null,
    ...overrides,
  };
}

test('the owner window drives guest state and the lock payload sizes', () => {
  loaded.clear();
  const schedule = load('src/guest/schedule.ts');
  assert.equal(schedule.parseAccessTime('2026-11-18 15:30'), new Date(2026, 10, 18, 15, 30).getTime());
  assert.equal(schedule.parseAccessTime('2026-02-31 10:00'), null);
  assert.equal(schedule.formatAccessTime(new Date(2026, 10, 18, 15, 5).getTime()), '2026-11-18 15:05');
  const future = baseRecord();
  assert.equal(schedule.guestAccessState(future, 500), 'scheduled');
  assert.equal(schedule.shouldProvisionGuest(future, 500), false);
  assert.equal(schedule.shouldProvisionGuest(future, 1_000), true);
  const active = baseRecord({ guestIdHex: 'ab'.repeat(16), provisionedAt: 1_000, revision: 1 });
  assert.equal(schedule.guestAccessState(active, 2_000), 'active');
  assert.equal(schedule.guestAccessState(active, 5_000), 'revocation_pending');
  assert.equal(schedule.guestAccessLabel(schedule.guestAccessState(active, 5_000)), 'Revocation pending');
  const requested = { ...active, revokeRequestedAt: 1_200 };
  assert.equal(schedule.guestAccessState(requested, 1_300), 'revocation_pending');
  assert.equal(schedule.shouldRevokeGuest(requested, 1_300), true);
  const confirmed = { ...requested, revocationConfirmedAt: 1_400 };
  assert.equal(schedule.guestAccessState(confirmed, 1_300), 'revocation_confirmed');
  assert.equal(schedule.shouldRevokeGuest(confirmed, 9_000), false);
  assert.equal(schedule.guestAccessState(baseRecord(), 5_000), 'expired');

  const guestId = new Uint8Array(16).fill(2);
  const guestKey = new Uint8Array(32).fill(9);
  const add = schedule.encodeAddGuest(guestId, guestKey);
  assert.equal(add.length, 53);
  assert.equal(add[48], 0);
  assert.deepEqual(Array.from(add.slice(49)), [0, 0, 0, 1]);
  assert.equal(schedule.encodeGuestStatus(guestId).length, 17);
  assert.equal(schedule.encodeGuestRevoke(guestId, 4).length, 21);
  assert.equal(schedule.readGuestRevision(new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x01])), 1);
  const status = new Uint8Array(36);
  status[0] = 0x00;
  status[22] = 0x00; status[23] = 0x00; status[24] = 0x00; status[25] = 0x04;
  status[26] = 0x01;
  assert.deepEqual(schedule.readGuestStatus(status), { version: 0, revision: 4, enabled: true });
  assert.equal(schedule.guestCommandOutcome(new Uint8Array([0x03])), 'unknown_user');
  assert.equal(schedule.guestCommandOutcome(undefined), 'unknown');
  assert.throws(() => schedule.newGuestRecord({
    deviceId: 'lock-1', email: 'guest@example.com', phone: '', startsAt: 5, endsAt: 5, now: 1,
  }));

  const { sealCommand } = load('src/ble/shield/codec.ts');
  const frame = sealCommand({
    key: new Uint8Array(32).fill(4),
    role: 0x02,
    lockId: new Uint8Array(16).fill(1),
    contextId: new Uint8Array(16).fill(3),
    sequence: 0,
    opcode: 0x0101,
    plaintext: add,
  });
  assert.equal(frame.length, 125);
  assert.equal(frame[54], 0x00);
  assert.equal(frame[55], 53);
  assert.notDeepEqual(Array.from(frame.slice(56, 88)), Array.from(guestKey));
});

test('provision waits for the window and revocation waits for lock confirmation', async () => {
  loaded.clear();
  const storage = memoryStorage();
  const schedule = load('src/guest/schedule.ts');
  const store = load('src/guest/store.ts', {
    '@react-native-async-storage/async-storage': { default: storage },
  });
  const sync = load('src/guest/sync.ts');
  const secret = new Uint8Array(32).fill(7);
  let connected = true;
  let failAdd = false;
  let unknownAdd = false;
  let enabled = true;
  let failRevoke = false;
  const sends = [];
  const { ShieldCommandError } = load('src/ble/shield/errors.ts');
  const port = {
    isConnected: () => connected,
    lockIdHex: () => 'cd'.repeat(16),
    async randomBytes(length) { return length === 32 ? secret.slice() : new Uint8Array(length).fill(5); },
    async send(opcode, plaintext) {
      sends.push(opcode);
      if (opcode === 0x0101 && unknownAdd) throw new ShieldCommandError('timed out', 'transport_failure');
      if (opcode === 0x0101 && failAdd) return new Uint8Array([0x01]);
      if (opcode === 0x0101) return new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x01]);
      if (opcode === 0x0108) {
        const status = new Uint8Array(36);
        status[0] = 0x00;
        status[25] = 0x01;
        status[26] = enabled ? 0x01 : 0x00;
        return status;
      }
      if (opcode === 0x0103 && failRevoke) return new Uint8Array([0x13]);
      if (opcode === 0x0103) return new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x02]);
      throw new Error(`unexpected ${opcode} ${plaintext.length}`);
    },
  };
  const record = schedule.newGuestRecord({
    deviceId: 'lock-1', email: 'guest@example.com', phone: '', startsAt: 1_000, endsAt: 5_000, now: 50,
  });
  await store.saveGuestAccess(record);
  let listed = await sync.syncGuestAccess('lock-1', 500, port);
  assert.equal(listed[0].provisionedAt, null);
  assert.deepEqual(sends, []);

  listed = await sync.syncGuestAccess('lock-1', 1_000, port);
  assert.equal(listed[0].provisionedAt != null, true);
  assert.equal(listed[0].revision, 1);
  assert.equal(sends[0], 0x0101);
  const recordsJson = storage.values.get('shield-guest-access-v1');
  assert.equal(recordsJson.includes(Buffer.from(secret).toString('hex')), false);
  assert.equal(await store.loadGuestKey(listed[0].guestIdHex) != null, true);

  enabled = false;
  failRevoke = true;
  listed = await sync.syncGuestAccess('lock-1', 5_000, port);
  assert.equal(schedule.guestAccessState(listed[0], 5_000), 'revocation_pending');
  assert.equal(listed[0].revocationConfirmedAt, null);
  assert.equal(await store.loadGuestKey(listed[0].guestIdHex) != null, true);

  failRevoke = false;
  listed = await sync.syncGuestAccess('lock-1', 5_100, port);
  assert.equal(schedule.guestAccessState(listed[0], 5_100), 'revocation_confirmed');
  assert.equal(await store.loadGuestKey(listed[0].guestIdHex), null);

  const rejected = schedule.newGuestRecord({
    deviceId: 'lock-1', email: 'other@example.com', phone: '', startsAt: 1, endsAt: 9_000, now: 60,
  });
  await store.saveGuestAccess(rejected);
  failAdd = true;
  const afterReject = await sync.syncGuestAccess('lock-1', 2_000, port);
  const other = afterReject.find((item) => item.email === 'other@example.com');
  assert.equal(other.provisionedAt, null);
  assert.equal(other.guestIdHex, '');
  assert.equal(schedule.guestAccessState(other, 2_000), 'scheduled');

  const lost = schedule.newGuestRecord({
    deviceId: 'lock-1', email: 'lost@example.com', phone: '', startsAt: 1, endsAt: 9_000, now: 70,
  });
  await store.saveGuestAccess(lost);
  failAdd = false;
  unknownAdd = true;
  const afterLost = await sync.syncGuestAccess('lock-1', 2_000, port);
  const lostRecord = afterLost.find((item) => item.email === 'lost@example.com');
  assert.equal(lostRecord.provisionUnknown, true);
  assert.equal(lostRecord.provisionedAt, null);
  assert.equal(schedule.guestAccessState(lostRecord, 2_000), 'scheduled');
  assert.equal(recordsJson.includes('lost@example.com') || storage.values.get('shield-guest-access-v1').includes(Buffer.from(secret).toString('hex')) === false, true);
});

test('a guest phone can unlock only inside a provisioned window that has a local key', () => {
  loaded.clear();
  const schedule = load('src/guest/schedule.ts');
  const codec = load('src/ble/shield/codec.ts');
  const active = baseRecord({
    guestIdHex: 'ab'.repeat(16),
    lockIdHex: 'cd'.repeat(16),
    provisionedAt: 1_000,
    phone: '+20 109 122 9748',
  });
  assert.equal(schedule.selectGuestPhone([active], { email: 'guest@example.com' }, 2_000, () => true).kind, 'ready');
  assert.equal(schedule.selectGuestPhone([active], { phone: '01091229748' }, 2_000, () => true).kind, 'ready');
  assert.equal(schedule.selectGuestPhone([{ ...active, revokeRequestedAt: 1_200 }], { email: 'guest@example.com' }, 1_300, () => true).kind, 'pending');
  assert.equal(schedule.selectGuestPhone([active], { email: 'guest@example.com' }, 5_000, () => true).kind, 'expired');
  assert.equal(schedule.selectGuestPhone([baseRecord()], { email: 'guest@example.com' }, 1_200, () => false).kind, 'scheduled');
  assert.equal(schedule.selectGuestPhone([active], { email: 'guest@example.com' }, 2_000, () => false).kind, 'missing');
  assert.equal(schedule.selectGuestPhone([active], { email: 'someone@example.com' }, 2_000, () => true).kind, 'missing');

  const started = codec.buildGuestAuthStart({
    lockId: new Uint8Array(16).fill(1),
    guestId: new Uint8Array(16).fill(2),
    keyVersion: 1,
    nonceApp: new Uint8Array(16).fill(3),
    counter: 1n,
    receiptMode: 0x00,
  });
  assert.equal(started.length, 66);
  assert.equal(started[2], 0x01);
  assert.equal(started[55], 0x01);
  assert.equal(started[56], 0x02);
  assert.equal(started[64], 0x01);
  assert.equal(started[65], 0x00);
  const lookup = codec.buildGuestAuthStart({
    lockId: new Uint8Array(16).fill(1),
    guestId: new Uint8Array(16).fill(2),
    keyVersion: 1,
    nonceApp: new Uint8Array(16).fill(3),
    counter: 1n,
    receiptMode: 0x01,
  });
  assert.equal(lookup[65], 0x01);

  const executing = new Uint8Array(33);
  executing[8] = 1;
  executing[10] = 2;
  executing[11] = 0x04;
  assert.equal(schedule.parseGuestResult(executing).process, 0x04);
  assert.equal(schedule.parseGuestResult(executing).counter, 1n);
  assert.equal(schedule.guestLookupSettled(0x02), true);
  assert.equal(schedule.guestLookupSettled(0x03), true);
  assert.equal(schedule.guestLookupSettled(0xff), true);
  assert.equal(schedule.guestLookupSettled(0x04), false);
  assert.equal(schedule.guestLookupSettled(null), false);
  assert.equal(schedule.guestProcessLabel(0x04), 'The lock is still unlocking.');
  assert.equal(schedule.parseGuestResult(new Uint8Array([0x01])).process, null);
  const screen = fs.readFileSync(path.resolve(__dirname, '../app/(Lock/Unlock)/LockControlScreen.tsx'), 'utf8');
  assert.equal(screen.includes('Guest Bluetooth access is not yet available.'), false);
  assert.equal(screen.includes('guestCommand'), true);
  assert.equal(screen.includes("action: 'lock' | 'unlock' = isLockedRef.current === false ? 'lock' : 'unlock'"), true);
  const locking = codec.buildGuestAuthStart({
    lockId: new Uint8Array(16).fill(1),
    guestId: new Uint8Array(16).fill(2),
    keyVersion: 1,
    nonceApp: new Uint8Array(16).fill(3),
    counter: 1n,
    receiptMode: 0x00,
    action: 0x01,
  });
  assert.equal(locking[56], 0x01);
  assert.equal(screen.includes('Hold to unlock until the owner confirms it.'), false);
});
