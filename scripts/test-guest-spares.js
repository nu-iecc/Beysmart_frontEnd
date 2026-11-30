// Run with: node --test scripts/test-guest-spares.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const cache = new Map();

function load(file, mocks = {}) {
  const filename = path.join(root, file);
  if (cache.has(filename)) return cache.get(filename);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const realRequire = Module.createRequire(filename);
  mod.require = (id) => {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.startsWith('./') || id.startsWith('../')) {
      const resolved = path.resolve(path.dirname(filename), id.endsWith('.ts') ? id : `${id}.ts`);
      return load(path.relative(root, resolved), mocks);
    }
    if (id.startsWith('@/')) throw new Error(`Unexpected dependency in ${file}: ${id}`);
    return realRequire(id);
  };
  const source = fs.readFileSync(filename, 'utf8');
  mod._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  cache.set(filename, mod.exports);
  return mod.exports;
}

const { fillGuestSpares } = load('src/guest/spares.ts', {
  '@/utils/api': { __esModule: true, default: {} },
  axios: { isAxiosError: () => false },
});
const { ShieldCommandError } = load('src/ble/shield/errors.ts');

const LOCK = 'f0f5bd097b7400000000000000000000';

function port(replies) {
  const sent = [];
  return {
    sent,
    isConnected: () => true,
    lockIdHex: () => LOCK,
    async randomBytes(length) {
      return new Uint8Array(length).fill(length === 16 ? 0x11 : 0x22);
    },
    async send(opcode, plaintext) {
      sent.push({ opcode, length: plaintext.length });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

function accepted() {
  return new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x01]);
}

test('a free slot is written on the lock and uploaded without logging the key', async () => {
  const uploads = [];
  const logs = [];
  const original = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  const lock = port([accepted()]);
  try {
    const stored = await fillGuestSpares('116', lock, {
      async list() { return { live_count: uploads.length, slots_free: uploads.length === 0 ? 1 : 0 }; },
      async upload(_id, body) {
        uploads.push(body);
        return { ok: true, slots_free: 0 };
      },
    });
    assert.equal(stored, 1);
  } finally {
    console.log = original;
  }
  assert.equal(lock.sent.length, 1);
  assert.equal(lock.sent[0].opcode, 0x0101);
  assert.equal(lock.sent[0].length, 53);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].lock_id_hex, LOCK);
  assert.equal(uploads[0].guest_id_hex, '11'.repeat(16));
  assert.equal(uploads[0].guest_key, '22'.repeat(32));
  assert.equal(uploads[0].key_version, 1);
  assert.equal(uploads[0].revision, 1);
  assert.equal(logs.some((line) => line.includes(uploads[0].guest_key)), false);
});

test('a full lock and a rejected key are not uploaded', async () => {
  const uploads = [];
  const full = port([]);
  assert.equal(await fillGuestSpares('116', full, {
    async list() { return { live_count: 4, slots_free: 0 }; },
    async upload() { uploads.push(true); return { ok: true, slots_free: 0 }; },
  }), 0);
  assert.equal(full.sent.length, 0);

  const rejected = port([new Uint8Array([0x11])]);
  assert.equal(await fillGuestSpares('116', rejected, {
    async list() { return { live_count: 0, slots_free: 4 }; },
    async upload() { uploads.push(true); return { ok: true, slots_free: 3 }; },
  }), 0);
  assert.deepEqual(rejected.sent.map((item) => item.opcode), [0x0101]);
  assert.equal(uploads.length, 0);
});

test('an unknown add result is not uploaded and a rejected upload deletes that key', async () => {
  const uploads = [];
  const unknown = port([new ShieldCommandError('timed out', 'completion_timeout')]);
  assert.equal(await fillGuestSpares('116', unknown, {
    async list() { return { live_count: 0, slots_free: 1 }; },
    async upload() { uploads.push(true); return { ok: true, slots_free: 0 }; },
  }), 0);
  assert.deepEqual(unknown.sent.map((item) => item.opcode), [0x0101]);

  const orphan = port([accepted(), new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x02])]);
  assert.equal(await fillGuestSpares('116', orphan, {
    async list() { return { live_count: 0, slots_free: 1 }; },
    async upload() { return { ok: false, message: 'This lock already has four live guest keys.' }; },
  }), 0);
  assert.deepEqual(orphan.sent.map((item) => item.opcode), [0x0101, 0x0103]);
  assert.equal(orphan.sent[1].length, 21);
  assert.equal(uploads.length, 0);
});
