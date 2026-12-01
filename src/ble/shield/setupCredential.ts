const PREFIX = 'psh-setup-';
const memory = new Map<string, Uint8Array>();

type SecureStoreModule = {
  setItemAsync: (key: string, value: string, options?: { keychainAccessible?: number }) => Promise<void>;
  getItemAsync: (key: string) => Promise<string | null>;
  deleteItemAsync: (key: string) => Promise<void>;
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: number;
};

function secureStore(): SecureStoreModule | null {
  try {
    return require('expo-secure-store') as SecureStoreModule;
  } catch {
    return null;
  }
}

function keyFor(lockIdHex: string): string {
  return `${PREFIX}${lockIdHex}`;
}

function encode(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function decode(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Hold the scanned setup credential until owner enrollment is stored. */
export async function holdSetupCredential(lockIdHex: string, setupKey: Uint8Array): Promise<void> {
  if (setupKey.length !== 32) {
    throw new Error('Setup credential must be 32 bytes.');
  }
  const id = lockIdHex.trim().toLowerCase();
  memory.set(id, setupKey);
  const store = secureStore();
  if (!store) return;
  await store.setItemAsync(keyFor(id), encode(setupKey), {
    keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function readSetupCredential(lockIdHex: string): Promise<Uint8Array | null> {
  const id = lockIdHex.trim().toLowerCase();
  const cached = memory.get(id);
  if (cached) return cached;
  const store = secureStore();
  if (!store) return null;
  const stored = await store.getItemAsync(keyFor(id));
  if (!stored || !/^[0-9a-f]{64}$/.test(stored)) return null;
  const bytes = decode(stored);
  memory.set(id, bytes);
  return bytes;
}

export async function clearSetupCredential(lockIdHex: string): Promise<void> {
  const id = lockIdHex.trim().toLowerCase();
  memory.delete(id);
  const store = secureStore();
  if (!store) return;
  await store.deleteItemAsync(keyFor(id));
}
