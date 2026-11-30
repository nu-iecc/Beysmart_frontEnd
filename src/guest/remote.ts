import apiClient from '@/utils/api';
import { isAxiosError } from 'axios';

export interface GuestSpareList {
  live_count: number;
  slots_free: number;
}

export interface GuestSpareUpload {
  lock_id_hex: string;
  guest_id_hex: string;
  key_version: number;
  revision: number;
  guest_key: string;
}

const acceptable = (status: number) => (status >= 200 && status < 300) || status === 400;

function devicePath(deviceId: string, suffix: string): string {
  return `home/devices/${encodeURIComponent(deviceId)}/${suffix}`;
}

export interface GuestInvitation {
  id?: number | string;
  invitation_id?: number | string;
  invitee_email?: string;
  email?: string;
  status?: string;
  access_starts?: string | null;
  access_expires?: string | null;
  credential_state?: string | null;
  guest_id_hex?: string | null;
}

export async function listGuestSpares(deviceId: string, signal?: AbortSignal): Promise<GuestSpareList> {
  const response = await apiClient.get(devicePath(deviceId, 'guest-spares/'), { validateStatus: acceptable, signal });
  if (response.status !== 200) {
    throw new Error(messageFrom(response.data, 'Unable to read guest keys for this lock.'));
  }
  const data = response.data ?? {};
  return {
    live_count: Number(data.live_count) || 0,
    slots_free: Number(data.slots_free) || 0,
  };
}

/** The caller must not log or store guest_key. A success response does not contain it. */
export async function uploadGuestSpare(
  deviceId: string,
  body: GuestSpareUpload,
): Promise<{ ok: true; slots_free: number } | { ok: false; message: string }> {
  try {
    const response = await apiClient.post(devicePath(deviceId, 'guest-spares/'), body, { validateStatus: acceptable });
    if (response.status >= 200 && response.status < 300) {
      return { ok: true, slots_free: Number(response.data?.slots_free) || 0 };
    }
    return { ok: false, message: messageFrom(response.data, 'The spare key was not stored.') };
  } catch (error) {
    if (isAxiosError(error)) {
      return { ok: false, message: messageFrom(error.response?.data, 'The spare key was not stored.') };
    }
    throw error;
  }
}

export interface GuestCredential {
  lock_id_hex: string;
  guest_id_hex: string;
  key_version: number;
  revision: number;
  starts_at: string;
  ends_at: string;
  guest_key: string;
}

export type GuestCredentialDownload =
  | { ok: true; credential: GuestCredential }
  | { ok: false; status: number; message: string };

/** The key is returned to the caller and must stay in memory only. */
export async function fetchGuestCredential(deviceId: string, signal?: AbortSignal): Promise<GuestCredentialDownload> {
  const response = await apiClient.get(devicePath(deviceId, 'guest-credential/'), {
    validateStatus: (status) => (status >= 200 && status < 300) || status === 403 || status === 404,
    signal,
  });
  if (response.status === 404) {
    return { ok: false, status: 404, message: messageFrom(response.data, 'No guest key is assigned to you for this lock.') };
  }
  if (response.status === 403) {
    return { ok: false, status: 403, message: messageFrom(response.data, 'Guest access is not active.') };
  }
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, status: response.status, message: messageFrom(response.data, 'Unable to download guest access.') };
  }
  const data = response.data ?? {};
  const guestKey = typeof data.guest_key === 'string' ? data.guest_key.trim().toLowerCase() : '';
  const guestId = typeof data.guest_id_hex === 'string' ? data.guest_id_hex.trim().toLowerCase() : '';
  const lockId = typeof data.lock_id_hex === 'string' ? data.lock_id_hex.trim().toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(guestKey) || !/^[0-9a-f]{32}$/.test(guestId) || !/^[0-9a-f]{32}$/.test(lockId)) {
    return { ok: false, status: response.status, message: 'Guest access was incomplete.' };
  }
  return {
    ok: true,
    credential: {
      lock_id_hex: lockId,
      guest_id_hex: guestId,
      key_version: Number(data.key_version) || 1,
      revision: Number(data.revision) || 0,
      starts_at: String(data.starts_at ?? ''),
      ends_at: String(data.ends_at ?? ''),
      guest_key: guestKey,
    },
  };
}

export async function listGuestInvitations(deviceId: string, signal?: AbortSignal): Promise<GuestInvitation[]> {
  const response = await apiClient.get(devicePath(deviceId, 'guest-invitations/'), { validateStatus: acceptable, signal });
  if (response.status !== 200) return [];
  const results = response.data?.results ?? response.data;
  return Array.isArray(results) ? results : [];
}

export type ClaimGuestInvite =
  | { ok: true }
  | { ok: false; status: number; message: string };

/** Accept a pending invitation on the account that is already logged in. Do not call verify-otp first. */
export async function claimGuestInvite(deviceId: string, otp: string): Promise<ClaimGuestInvite> {
  const response = await apiClient.post(devicePath(deviceId, 'claim-guest-invite/'), { otp }, {
    validateStatus: (status) => (status >= 200 && status < 300) || status === 400 || status === 404,
  });
  if (response.status === 400) {
    return { ok: false, status: 400, message: messageFrom(response.data, 'Invalid or expired OTP.') };
  }
  if (response.status === 404) {
    return { ok: false, status: 404, message: messageFrom(response.data, 'No pending guest invitation for this lock.') };
  }
  if (response.status < 200 || response.status >= 300 || response.data?.credential_assigned !== true) {
    return { ok: false, status: response.status, message: messageFrom(response.data, 'Unable to accept this invitation.') };
  }
  return { ok: true };
}

export async function revokeGuestInvitation(deviceId: string, invitationId: number | string): Promise<void> {
  const response = await apiClient.post(devicePath(deviceId, 'revoke-guest-invite/'), {
    invitation_id: invitationId,
  }, { validateStatus: acceptable });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(messageFrom(response.data, 'Unable to revoke this guest.'));
  }
}

function messageFrom(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const body = data as { error?: unknown; detail?: unknown; message?: unknown };
    for (const value of [body.error, body.detail, body.message]) {
      if (typeof value === 'string' && value.trim()) return value.replace(/[0-9a-f]{32,}/gi, '[redacted]');
    }
  }
  return fallback;
}
