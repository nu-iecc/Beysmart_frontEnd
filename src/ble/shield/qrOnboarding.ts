import { hexToBytes } from './bytes';

/** PSH:1:<32 hex lock id>:<64 hex setup credential> — 103 ASCII characters. */
export const QR_PAYLOAD_LENGTH = 103;

export interface OnboardingQr {
  lockIdHex: string;
  /** Decoded 32-byte setup credential. Never log this value. */
  setupKey: Uint8Array;
}

export function parseOnboardingQr(payload: string): OnboardingQr {
  if (typeof payload !== 'string' || payload.length !== QR_PAYLOAD_LENGTH) {
    throw new Error('This QR code is not a Beysmart lock code.');
  }
  const parts = payload.split(':');
  if (parts.length !== 4) {
    throw new Error('This QR code is not a Beysmart lock code.');
  }
  const [product, version, lockIdHex, setupHex] = parts;
  if (product !== 'PSH') {
    throw new Error('This QR code is not a Beysmart lock code.');
  }
  if (version !== '1') {
    throw new Error('This QR code uses a version the app does not support.');
  }
  if (!/^[0-9a-f]{32}$/.test(lockIdHex)) {
    throw new Error('This QR code has an invalid lock identity.');
  }
  if (!/^[0-9a-f]{64}$/.test(setupHex)) {
    throw new Error('This QR code has an invalid setup credential.');
  }
  const setupKey = hexToBytes(setupHex);
  if (setupKey.length !== 32) {
    throw new Error('This QR code has an invalid setup credential.');
  }
  return { lockIdHex, setupKey };
}
