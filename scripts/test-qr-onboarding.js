// Run with: node scripts/test-qr-onboarding.js
/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function load(relative) {
  const filename = path.join(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const realRequire = Module.createRequire(filename);
  mod.require = (id) => {
    if (id.startsWith('./') || id.startsWith('../')) {
      const resolved = path.resolve(path.dirname(filename), id);
      return load(path.relative(root, resolved.endsWith('.ts') ? resolved : `${resolved}.ts`));
    }
    return realRequire(id);
  };
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
  return mod.exports;
}

const { parseOnboardingQr } = load('src/ble/shield/qrOnboarding.ts');

const LOCK = '404cca5cd65800000000000000000000';
const KEY = 'ab'.repeat(32);
const valid = `PSH:1:${LOCK}:${KEY}`;

test('accepts a version 1 onboarding QR and decodes the setup key', () => {
  const parsed = parseOnboardingQr(valid);
  assert.equal(parsed.lockIdHex, LOCK);
  assert.equal(parsed.setupKey.length, 32);
  assert.equal(parsed.setupKey[0], 0xab);
  assert.equal(parsed.setupKey[31], 0xab);
});

test('rejects malformed, wrong version, and bad hex', () => {
  assert.throws(() => parseOnboardingQr('not-a-code'), /not a Beysmart/);
  assert.throws(() => parseOnboardingQr(`PSH:1:${LOCK}`), /not a Beysmart/);
  assert.throws(() => parseOnboardingQr(`PSH:2:${LOCK}:${KEY}`), /version/);
  assert.throws(() => parseOnboardingQr(`PSH:1:${'g'.repeat(32)}:${KEY}`), /lock identity/);
  assert.throws(() => parseOnboardingQr(`PSH:1:${LOCK}:${'zz'.repeat(32)}`), /setup credential/);
  assert.throws(() => parseOnboardingQr(`PSH:1:${LOCK}:${KEY.slice(2)}`), /not a Beysmart/);
  assert.throws(() => parseOnboardingQr(valid.toUpperCase()), /lock identity/);
});

test('production claim path does not read the hardcoded setup key', () => {
  const source = fs.readFileSync(path.join(root, 'src/ble/shield/session.ts'), 'utf8');
  assert.equal(source.includes('readTestKSetup'), false);
  assert.equal(source.includes('readSetupCredential'), true);
});
