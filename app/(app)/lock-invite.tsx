import LockSubpage, { subpageStyles } from '@/components/LockSubpage';
import { AppButton, Typography } from '@/design-system';
import { colors } from '@/design-system/colors/colors';
import Dropdown from '@/design-system/inputs/Dropdown';
import TextField from '@/design-system/inputs/TextField';
import { deviceRole } from '@/services/locks';
import { GuestInvitation, listGuestInvitations, listGuestSpares, revokeGuestInvitation } from '@/src/guest/remote';
import { formatAccessTime } from '@/src/guest/schedule';
import apiClient from '@/utils/api';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { isAxiosError } from 'axios';
import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { toast } from 'sonner-native';

const START_OPTIONS = [
  { label: 'Now', value: 'now' },
  { label: 'In 1 hour', value: 'hour' },
  { label: 'Tomorrow morning', value: 'tomorrow-morning' },
  { label: 'Tomorrow evening', value: 'tomorrow-evening' },
];

const END_OPTIONS = [
  { label: '1 hour', value: '1h' },
  { label: '4 hours', value: '4h' },
  { label: '1 day', value: '1d' },
  { label: '3 days', value: '3d' },
  { label: '1 week', value: '1w' },
  { label: '1 month', value: '1m' },
];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function accessStart(choice: string, now: number): number {
  if (choice === 'hour') return now + HOUR;
  if (choice === 'tomorrow-morning' || choice === 'tomorrow-evening') {
    const date = new Date(now);
    date.setDate(date.getDate() + 1);
    date.setHours(choice === 'tomorrow-morning' ? 9 : 18, 0, 0, 0);
    return date.getTime();
  }
  return now;
}

function accessEnd(start: number, choice: string): number {
  if (choice === '1h') return start + HOUR;
  if (choice === '4h') return start + 4 * HOUR;
  if (choice === '3d') return start + 3 * DAY;
  if (choice === '1w') return start + 7 * DAY;
  if (choice === '1m') return start + 30 * DAY;
  return start + DAY;
}

const STEPS = [
  { title: 'Send the invitation', text: 'Enter the email address of the person you want to invite.' },
  { title: 'Guest signs in', text: 'If an invitation code is sent, they can use the OTP option on the login screen.' },
  { title: 'View the lock', text: 'The guest can unlock during the window. A spare key is already on the lock.' },
];

async function currentUserId(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem('userData');
    const id = raw ? JSON.parse(raw)?.id : null;
    return (typeof id === 'string' && id.trim()) || (typeof id === 'number' && Number.isSafeInteger(id))
      ? String(id) : null;
  } catch {
    return null;
  }
}

const detailStatus = (status: number) => (status >= 200 && status < 300) || status === 403;

// LockControlScreen serializes its own role-cache updates and rechecks on refocus.
function detailRole(data: unknown, status: number): 'owner' | 'guest' | undefined {
  return status !== 403 && data !== null && typeof data === 'object' ? deviceRole(data) : undefined;
}

function responseMessage(data: unknown, fallback: string): string {
  return firstResponseText(data) || fallback;
}

function firstResponseText(data: unknown): string {
  if (typeof data === 'string' && data.trim()) return data.trim();
  if (Array.isArray(data)) {
    for (const item of data) {
      const text = firstResponseText(item);
      if (text) return text;
    }
    return '';
  }
  if (data && typeof data === 'object') {
    const body = data as { error?: unknown; detail?: unknown; message?: unknown };
    for (const value of [body.error, body.detail, body.message]) {
      const text = firstResponseText(value);
      if (text) return text;
    }
    for (const value of Object.values(data as Record<string, unknown>)) {
      const text = firstResponseText(value);
      if (text) return text;
    }
  }
  return '';
}

function inviteFailureLog(status: number | undefined, data: unknown): void {
  let body = 'no response body';
  try {
    body = JSON.stringify(data ?? null).replace(/[0-9a-f]{32,}/gi, '[redacted]');
  } catch {
    body = 'unreadable response';
  }
  console.log(`👤 Guest access: invitation was rejected${status ? ` (${status})` : ''}. ${body}`);
}

function explicitlyFailed(data: unknown): boolean {
  return data !== null && typeof data === 'object' && (data as { success?: unknown }).success === false;
}

function invitationId(row: GuestInvitation): number | string | null {
  const id = row.invitation_id ?? row.id;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function invitationEmail(row: GuestInvitation): string {
  return row.invitee_email || row.email || 'Guest';
}

function deviceValue(deviceId: string): number | string {
  return /^\d+$/.test(deviceId) ? Number(deviceId) : deviceId;
}

function accessIso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function formatIso(value?: string | null): string {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(ms) ? '' : formatAccessTime(ms);
}

function credentialLabel(state?: string | null): string {
  switch (state) {
    case 'held': return 'Invitation sent. The guest does not have the key yet.';
    case 'assigned': return 'Guest accepted. This slot stays taken during the window.';
    case 'revocation_pending': return 'Blocked in the app. This slot stays taken until you visit the lock.';
    case 'revoked': return 'Removed from the lock.';
    case 'spare': return 'Ready to invite.';
    default: return 'Waiting for a guest key.';
  }
}

function canRevoke(row: GuestInvitation): boolean {
  const state = row.credential_state;
  const status = row.status;
  if (state === 'revocation_pending' || state === 'revoked') return false;
  if (status === 'revoked' || status === 'expired') return false;
  return invitationId(row) != null;
}

export default function LockInviteScreen() {
  const params = useLocalSearchParams<{ deviceId?: string; lockName?: string }>();
  const deviceId = typeof params.deviceId === 'string' ? params.deviceId : '';
  const lockName = typeof params.lockName === 'string' ? params.lockName : undefined;
  const isFocused = useIsFocused();
  const navigation = useNavigation();
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [startChoice, setStartChoice] = useState('now');
  const [endChoice, setEndChoice] = useState('1d');
  const [pool, setPool] = useState<{ live_count: number; slots_free: number } | null>(null);
  const [invitations, setInvitations] = useState<GuestInvitation[]>([]);
  const [guestVersion, setGuestVersion] = useState(0);
  const [access, setAccess] = useState<'loading' | 'owner' | 'denied' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [accessError, setAccessError] = useState('');
  const sendingRef = useRef(false);
  const focusVersionRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isFocused) return;
    let active = true;
    focusVersionRef.current += 1;
    const focusVersion = focusVersionRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    const isCurrent = () => active && navigationRef.current.isFocused() && focusVersionRef.current === focusVersion;
    setBusy(false);
    setAccess('loading');
    setAccessError('');
    const verify = async () => {
      const userId = await currentUserId();
      try {
        if (!isCurrent()) return;
        if (!deviceId) throw new Error('Missing device ID');
        const { data, status } = await apiClient.get(`home/devices/${encodeURIComponent(deviceId)}/`, { validateStatus: detailStatus, signal: controller.signal });
        if (!isCurrent()) return;
        if (status !== 403 && explicitlyFailed(data)) {
          throw new Error(responseMessage(data, 'Unable to verify your access. Please try again.'));
        }
        const role = detailRole(data, status);
        const sameUser = !userId || await currentUserId() === userId;
        if (!isCurrent()) return;
        if (!sameUser) setAccessError('Account changed while checking access. Please try again.');
        setAccess(!sameUser ? 'error' : role === 'owner' ? 'owner' : 'denied');
      } catch (error) {
        if (!isCurrent()) return;
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status === 401 || status === 403 || status === 404) {
          setAccess('denied');
        } else {
          setAccessError(isAxiosError(error)
            ? responseMessage(error.response?.data, 'Unable to verify your access. Please try again.')
            : error instanceof Error ? error.message : 'Unable to verify your access. Please try again.');
          setAccess('error');
        }
      }
    };
    void verify();
    return () => {
      active = false;
      focusVersionRef.current += 1;
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [deviceId, isFocused, retry]);

  useEffect(() => {
    if (!isFocused || access !== 'owner' || !deviceId) return;
    let active = true;
    const signal = controllerRef.current?.signal;
    void Promise.all([
      listGuestSpares(deviceId, signal).catch(() => null),
      listGuestInvitations(deviceId, signal).catch(() => [] as GuestInvitation[]),
    ]).then(([spare, rows]) => {
      if (!active) return;
      setPool(spare);
      setInvitations(rows);
    });
    return () => { active = false; };
  }, [access, deviceId, guestVersion, isFocused]);

  const invite = async () => {
    if (sendingRef.current || access !== 'owner' || !deviceId || !navigation.isFocused() || !controllerRef.current) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    const startsAt = accessStart(startChoice, Date.now());
    const endsAt = accessEnd(startsAt, endChoice);
    if (endsAt <= startsAt || endsAt <= Date.now()) {
      setFormError('Choose an access end that is after the start.');
      return;
    }
    sendingRef.current = true;
    const focusVersion = focusVersionRef.current;
    const controller = controllerRef.current;
    const isCurrent = () => navigation.isFocused() && !controller.signal.aborted && focusVersionRef.current === focusVersion;
    setBusy(true);
    setFormError('');
    let checkingDetail = true;
    try {
      const userId = await currentUserId();
      if (!isCurrent()) return;
      // Recheck immediately before the mutation in case access changed while the form was open.
      const { data: detail, status } = await apiClient.get(`home/devices/${encodeURIComponent(deviceId)}/`, { validateStatus: detailStatus, signal: controller.signal });
      if (!isCurrent()) return;
      if (status !== 403 && explicitlyFailed(detail)) {
        throw new Error(responseMessage(detail, 'Unable to verify your access. Please try again.'));
      }
      if (detailRole(detail, status) !== 'owner') {
        setAccess('denied');
        throw new Error('Only the owner can invite guests.');
      }
      if (userId && await currentUserId() !== userId) throw new Error('Account changed while checking access.');
      if (!isCurrent()) return;
      checkingDetail = false;
      const phoneNumber = phone.replace(/\s+/g, '');
      const { data, status: inviteStatus } = await apiClient.post(`home/devices/${encodeURIComponent(deviceId)}/invite-guest/`, {
        device: deviceValue(deviceId),
        invitee_email: normalizedEmail,
        ...(phoneNumber && { invitee_phone: phoneNumber }),
        role: 'guest',
        access_starts: accessIso(startsAt),
        access_expires: accessIso(endsAt),
        message: message.trim() || 'You have been invited to this lock.',
      }, { validateStatus: detailStatus, signal: controller.signal });
      if (!isCurrent()) return;
      if (inviteStatus === 403) {
        setAccess('denied');
        throw new Error('Only the owner can invite guests.');
      }
      if (explicitlyFailed(data) || inviteStatus < 200 || inviteStatus >= 300) {
        inviteFailureLog(inviteStatus, data);
        throw new Error(responseMessage(data, 'Unable to send the invitation. Please check the details and try again.'));
      }
      if (!isCurrent()) return;
      setEmail('');
      setPhone('');
      setMessage('');
      setGuestVersion((value) => value + 1);
      toast.success(data?.pending
        ? 'Invitation code sent.'
        : data?.credential_held === true
          ? 'Invitation sent. A guest key is reserved.'
          : data?.credential_held === false
            ? 'Invitation sent. This guest keeps their existing key.'
            : 'Guest access granted.');
    } catch (error) {
      if (!isCurrent()) return;
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (isAxiosError(error)) inviteFailureLog(status, error.response?.data);
      const denied = status === 401 || status === 403 || (checkingDetail && status === 404) ||
        (error instanceof Error && error.message === 'Only the owner can invite guests.');
      const fallback = checkingDetail ? 'Unable to verify your access. Please try again.' :
        'Unable to send the invitation. Please check the details and try again.';
      const message = denied ? 'Only the owner can invite guests.' : isAxiosError(error)
        ? responseMessage(error.response?.data, fallback) : error instanceof Error ? error.message : fallback;
      if (denied) {
        setAccess('denied');
      } else if (checkingDetail) {
        setAccessError(message);
        setAccess('error');
      }
      setFormError(message);
      toast.error(message);
    } finally {
      sendingRef.current = false;
      if (isCurrent()) setBusy(false);
    }
  };

  const windowStart = accessStart(startChoice, Date.now());
  const windowEnd = accessEnd(windowStart, endChoice);
  return <LockSubpage title="Invite a guest" lockName={lockName} busy={busy}>
    {access === 'loading' ? <View style={[subpageStyles.card, styles.accessMessage]}>
      <ActivityIndicator color={colors.navBarBackground} />
      <Typography variant="body">Checking your access…</Typography>
    </View> : access !== 'owner' ? <View style={subpageStyles.card}>
      <Typography variant="h3">{access === 'denied' ? 'Owner access required' : 'Unable to verify access'}</Typography>
      <Typography variant="body" color={colors.secondaryText}>
        {access === 'denied' ? 'Only the owner of this lock can invite guests.' : accessError || 'Please check your connection and try again.'}
      </Typography>
      {access === 'error' && <TouchableOpacity accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
        <Typography variant="body" style={styles.label}>Try again</Typography>
      </TouchableOpacity>}
    </View> : <>
      <View style={subpageStyles.card}>
        <View style={styles.intro}>
          <View style={styles.introIcon}><Ionicons name="people" size={22} color={colors.text} /></View>
          <View style={styles.introCopy}>
            <Typography variant="h3">Invite family & friends</Typography>
            <Typography variant="caption" color={colors.disabled}>Invite someone you trust to this lock.</Typography>
          </View>
        </View>
        <View style={styles.divider} />
        <TextField label="Guest email" value={email} onChangeText={setEmail} placeholder="name@example.com" keyboardType="email-address"
          disabled={busy} accessibilityLabel="Guest email" leftIcon={<Ionicons name="mail-outline" size={18} color={colors.disabled} />} />
        <TextField label="Phone number (optional)" value={phone} onChangeText={setPhone} placeholder="+201000000002" keyboardType="phone-pad"
          disabled={busy} accessibilityLabel="Guest phone number, optional" leftIcon={<Ionicons name="call-outline" size={18} color={colors.disabled} />} />
        <TextField label="Message" value={message} onChangeText={setMessage} placeholder="You have been invited to this lock."
          disabled={busy} accessibilityLabel="Invitation message" leftIcon={<Ionicons name="chatbubble-outline" size={18} color={colors.disabled} />} />
        <Dropdown label="Access starts" value={startChoice} onValueChange={setStartChoice} options={START_OPTIONS}
          disabled={busy} accessibilityLabel="Access starts" />
        <Dropdown label="Access ends" value={endChoice} onValueChange={setEndChoice} options={END_OPTIONS}
          disabled={busy} accessibilityLabel="Access ends" helperText={`${formatAccessTime(windowStart)} – ${formatAccessTime(windowEnd)}`} />
        <View style={styles.note}>
          <Ionicons name="time-outline" size={16} color={colors.disabled} />
          <Typography variant="caption" color={colors.disabled} style={styles.introCopy}>The lock does not store these dates. The guest phone follows this window, and sending the invitation reserves a spare key.</Typography>
        </View>
        {!!formError && <Typography variant="caption" color={colors.error}>{formError}</Typography>}
        <AppButton variant="primarySmall" title={busy ? 'Sending…' : 'Send invitation'} disabled={busy || !email.trim()} onPress={invite} />
      </View>
      <View style={styles.notice}>
        <Ionicons name="key-outline" size={20} color={colors.navBarBackground} />
        <Typography variant="body" color={colors.navBarBackground} style={styles.introCopy}>
          {pool ? `${pool.slots_free} of 4 guest keys available. ${pool.live_count} in use.` : 'Checking guest keys…'}
        </Typography>
      </View>
      {invitations.length > 0 && <>
        <Typography variant="caption" color={colors.disabled} style={styles.sectionLabel}>GUEST ACCESS</Typography>
        <View style={subpageStyles.card}>
          {invitations.map((guest) => {
            const id = invitationId(guest);
            const start = formatIso(guest.access_starts);
            const end = formatIso(guest.access_expires);
            return <View key={String(id ?? invitationEmail(guest))} style={styles.step}>
              <View style={styles.stepCopy}>
                <Typography variant="body" style={styles.label}>{invitationEmail(guest)}</Typography>
                {!!start && !!end && <Typography variant="caption" color={colors.disabled}>{start} – {end}</Typography>}
                <Typography variant="caption" color={colors.disabled}>{credentialLabel(guest.credential_state)}</Typography>
                {canRevoke(guest) && <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => {
                  if (id == null) return;
                  setBusy(true);
                  void revokeGuestInvitation(deviceId, id)
                    .then(() => { toast.success('Guest access revoked. The slot stays taken until you visit the lock.'); setGuestVersion((value) => value + 1); })
                    .catch((error) => toast.error(error instanceof Error ? error.message : 'Unable to revoke this guest.'))
                    .finally(() => setBusy(false));
                }}>
                  <Typography variant="caption" color={colors.error}>Revoke access</Typography>
                </TouchableOpacity>}
              </View>
            </View>;
          })}
        </View>
      </>}
      <Typography variant="caption" color={colors.disabled} style={styles.sectionLabel}>HOW IT WORKS</Typography>
      <View style={subpageStyles.card}>
        {STEPS.map((step, index) => <View key={step.title} style={styles.step}>
          <View style={styles.stepTrack}>
            <View style={styles.stepNumber}><Typography variant="caption" color={colors.text} style={styles.label}>{index + 1}</Typography></View>
            {index < STEPS.length - 1 && <View style={styles.stepLine} />}
          </View>
          <View style={styles.stepCopy}>
            <Typography variant="body" style={styles.label}>{step.title}</Typography>
            <Typography variant="caption" color={colors.disabled}>{step.text}</Typography>
          </View>
        </View>)}
      </View>
    </>}
  </LockSubpage>;
}

const styles = StyleSheet.create({
  accessMessage: { flexDirection: 'row', alignItems: 'center' },
  intro: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  introIcon: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary.base },
  introCopy: { flex: 1, gap: 3 },
  divider: { height: 1, backgroundColor: '#EEF0F3', marginVertical: 2 },
  label: { fontWeight: '600' },
  note: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderRadius: 16, backgroundColor: '#E8F0F7' },
  sectionLabel: { fontSize: 11, letterSpacing: 1.2, fontWeight: '600', marginLeft: 4, marginBottom: -6 },
  step: { flexDirection: 'row', gap: 14 },
  stepTrack: { alignItems: 'center' },
  stepNumber: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary.lightest },
  stepLine: { flex: 1, width: 2, minHeight: 16, marginVertical: 4, backgroundColor: '#E8ECF1' },
  stepCopy: { flex: 1, gap: 2, paddingBottom: 14 },
});