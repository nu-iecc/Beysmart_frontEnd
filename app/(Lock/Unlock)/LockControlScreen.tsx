import ConnectionMotion from '@/components/ConnectionMotion';
import GuestInviteCode from '@/components/GuestInviteCode';
import LockLoader from '@/components/LockLoader';
import LockMotion from '@/components/LockMotion';
import { BASE_URL, getMediaUrl } from '@/constants/api';
import { colors } from '@/design-system/colors/colors';
import { Ionicons } from '@expo/vector-icons';
import { ScrollView, StyleSheet } from 'react-native';
// Import icons that work from barrel
import {
    BluetoothIcon
} from '@/design-system/icons/filled';
// Import icons directly that don't work from barrel
import { Spacing } from '@/design-system/Layout/spacing';
import {
    LockAnimationConstants,
    LockColors,
    LockControlConstants,
    LockDimensions,
} from '@/design-system/Lock/Constants';
import { BottomNavigation } from '@/design-system/Navigation/BottomNavigation';
import { Typography } from '@/design-system/typography/typography';
import { deviceRole } from '@/services/locks';
import { LockPosition, smartLockService } from '@/src/ble';
import { getConnectedDevice, isBluetoothEnabled } from '@/src/ble/bluetoothmanager';
import { AttemptEvent, commandErrorKind, reduceAttempt } from '@/src/ble/shield/attemptLog';
import { ShieldIdentityError } from '@/src/ble/shield/errors';
import { loadDeviceBinding } from '@/src/ble/shield/store';
import { hexToBytes } from '@/src/ble/shield/bytes';
import { guestProcessLabel, GuestPhoneKind } from '@/src/guest/schedule';
import { fillGuestSparesForDevice } from '@/src/guest/live';
import { fetchGuestCredential } from '@/src/guest/remote';
import apiClient from '@/utils/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import axios, { isAxiosError } from 'axios';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    Alert,
    Animated,
    Easing,
    Linking,
    Modal,
    PermissionsAndroid,
    Platform,
    TouchableOpacity,
    View
} from 'react-native';
import { Circle } from 'react-native-svg';

// Animated Circle component for the progress ring
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// Reconnect has no cancellation/completion API; later instances must wait for earlier ones.
let screenConnectionWork: Promise<void> = Promise.resolve();

// Storage operations already submitted to native code cannot be cancelled. Keep
// subsequent verification and offline reads behind them, even across instances.
const verifiedRoleWork = new Map<string, Promise<void>>();

function withVerifiedRoleKey<T>(key: string, work: () => Promise<T>): Promise<T> {
  const result = (verifiedRoleWork.get(key) ?? Promise.resolve()).then(work);
  const tail = result.then(() => {}, () => {});
  verifiedRoleWork.set(key, tail);
  void tail.then(() => {
    if (verifiedRoleWork.get(key) === tail) verifiedRoleWork.delete(key);
  });
  return result;
}

function verifiedRoleKey(userId: string, deviceId: string): string {
  return `verified-lock-role-v1:${encodeURIComponent(BASE_URL)}:${encodeURIComponent(userId)}:${encodeURIComponent(deviceId)}`;
}

function passedLockRole(value: unknown): 'owner' | 'guest' | undefined {
  const role = Array.isArray(value) ? value[0] : value;
  if (role === 'guest') return 'guest';
  if (role === 'owner' || role === 'super_admin') return 'owner';
  return undefined;
}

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

function isNetworkFailure(error: unknown): boolean {
  return isAxiosError(error) && !error.response &&
    (error.code === 'ERR_NETWORK' || error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
}

class NoRegisteredLockBindingError extends Error {
  constructor() {
    super('No registered lock binding exists for this device on this phone.');
  }
}

function registeredLockMessage(error: unknown): string {
  if (error instanceof Error && error.message === 'Reconnect already in progress.') return '';
  if (error instanceof NoRegisteredLockBindingError) return error.message;
  if (error instanceof ShieldIdentityError && (error.kind === 'credentials' || error.kind === 'auth_failed')) {
    return 'This phone could not authenticate to the registered lock.';
  }
  return 'Could not find the registered lock. Make sure it is powered on and nearby.';
}

function guestStatusHint(kind: GuestPhoneKind, connected: boolean, process: number | null, failure: string, checked: boolean, checking: boolean, action: 'lock' | 'unlock'): string {
  if (!checked) return 'Checking guest access…';
  if (connected && (checking || process === 0x04)) return guestProcessLabel(0x04, action);
  if (failure) return failure;
  if (process !== null && process !== 0x04) return guestProcessLabel(process, action);
  if (kind === 'ready') return connected ? (action === 'lock' ? 'Hold to lock.' : 'Hold to unlock.') : 'Tap the lock to connect via Bluetooth.';
  if (kind === 'pending' || kind === 'confirmed') return 'The owner revoked this access. This phone will not connect or unlock.';
  if (kind === 'scheduled') return 'Your access has not started yet.';
  if (kind === 'expired') return 'This access window has ended.';
  return 'No guest key is assigned to you for this lock.';
}

function lockedFromPosition(position: number | null): boolean | null {
  if (position === LockPosition.CLOSED_LOCKED_POSITION || position === LockPosition.JAMMED_LOCKED_POSITION) return true;
  if (position === LockPosition.CLOSED_UNLOCKED_POSITION || position === LockPosition.JAMMED_UNLOCKED_POSITION) return false;
  return null;
}

interface UserData {
  first_name?: string;
  profile_picture?: string;
}

const LockControlScreen: React.FC = () => {
  const params = useLocalSearchParams();
  const isFocused = useIsFocused();
  // Device name and home name from navigation params (from database)
  const deviceName = params.deviceName as string;
  const homeName = params.homeName as string;
  const deviceId = params.deviceId as string;
  const bleDeviceId = params.bleDeviceId as string; // Cached locator, not the lock identity
  const navigationRole = passedLockRole(params.role);
  const [role, setRole] = useState<'owner' | 'guest' | null>(null);
  const roleRef = useRef<'owner' | 'guest' | null>(null);
  const [guestKind, setGuestKind] = useState<GuestPhoneKind>('missing');
  const [guestChecked, setGuestChecked] = useState(false);
  const [guestCredentialAttempt, setGuestCredentialAttempt] = useState(0);
  const [guestProcess, setGuestProcess] = useState<number | null>(null);
  const [guestFailure, setGuestFailure] = useState('');
  const guestCredentialRef = useRef<{
    lockIdHex: string;
    guestIdHex: string;
    keyVersion: number;
    key: Uint8Array;
    endsAt: number;
  } | null>(null);
  const guestKindRef = useRef<GuestPhoneKind>('missing');
  const guestFollowRef = useRef(false);
  const guestFollowGenerationRef = useRef(0);
  const [roleError, setRoleError] = useState('');
  const [roleRetry, setRoleRetry] = useState(0);
  const [offlineOwner, setOfflineOwner] = useState(false);
  const [accessGate, setAccessGate] = useState<'unknown' | 'pending' | 'active'>('unknown');

  // State
  const [isLocked, setIsLocked] = useState<boolean | null>(null); // null = not loaded yet
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isLoadingState, setIsLoadingState] = useState(true);
  const [isHolding, setIsHolding] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [operationAction, setOperationAction] = useState<'lock' | 'unlock' | null>(null);
  const [user, setUser] = useState<UserData | null>(null);
  const [batteryLevel, setBatteryLevel] = useState(100);
  const [isDoorClosed, setIsDoorClosed] = useState(true);
  const [showBluetoothModal, setShowBluetoothModal] = useState(false);
  const deviceBleIdRef = useRef<string | null>(bleDeviceId || null);
  const [isBleIdLoaded, setIsBleIdLoaded] = useState(false);

  // Animation values
  const progressAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // Refs
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLockedRef = useRef<boolean | null>(null);
  const isMountedGlobal = useRef(true); // Global mounted flag to prevent state updates after unmount
  const focusedRef = useRef(false);
  const focusGenerationRef = useRef(0);
  const connectingGenerationRef = useRef<number | null>(null);
  const connectingRef = useRef(false);
  const disconnectingRef = useRef(false);
  const ownedDeviceRef = useRef<ReturnType<typeof getConnectedDevice>>(null);
  const verifiedConnectionRef = useRef(false);
  const intentionalDisconnectRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bluetoothIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bluetoothTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandInFlightRef = useRef(false);
  const stopTransitionRef = useRef(false);

  // Track pending lock action for activity logging
  // We only log success when lockPositionChanged confirms the actual state change
  const pendingActionRef = useRef<{ action: 'lock' | 'unlock'; preActionLocked: boolean } | null>(null);

  // Keep ref in sync with state
  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  // Helper function to log lock/unlock activities to backend
  const logLockActivity = useCallback(async (
    action: 'lock' | 'unlock' | 'log_failed_attempt',
    accessMethod: string = 'bluetooth',
    description?: string
  ) => {
    if (!deviceId) {
      console.warn('⚠️ Cannot log activity: no deviceId');
      return;
    }

    try {
      const endpoint = `home/devices/${deviceId}/${action}/`;
      const body = {
        access_method: accessMethod,
        ...(description && { description }),
      };

      console.log(`📝 Logging ${action} activity to backend...`, body);
      const response = await apiClient.post(endpoint, body);
      console.log(`✅ Activity logged:`, response.data);
    } catch (error: any) {
      console.error(`❌ Failed to log ${action} activity:`, error.message);
    }
  }, [deviceId]);

  // Circle calculations
  const circleSize = LockAnimationConstants.OUTER_CIRCLE_SIZE;
  const strokeWidth = LockAnimationConstants.PROGRESS_STROKE_WIDTH;
  const radius = (circleSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  // Load user data for bottom navigation
  useEffect(() => {
    const loadUserData = async () => {
      try {
        const userDataString = await AsyncStorage.getItem('userData');
        if (userDataString) {
          const userData = JSON.parse(userDataString);
          setUser({
            first_name: userData.first_name || undefined,
            profile_picture: getMediaUrl(userData.profile_picture),
          });
        }
      } catch (error) {
        console.error('Error loading user data:', error);
      }
    };
    loadUserData();
  }, []);

  // Request Bluetooth permissions on Android
  useEffect(() => {
    if (!isFocused || role !== 'owner' || roleRef.current !== 'owner') return;
    const requestBluetoothPermissions = async () => {
      if (Platform.OS === 'android') {
        try {
          const androidVersion = Platform.Version;

          if (androidVersion >= 31) {
            // Android 12+ (API 31+) - Request new Bluetooth permissions
            const granted = await PermissionsAndroid.requestMultiple([
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
            ]);

            if (
              granted['android.permission.BLUETOOTH_CONNECT'] === PermissionsAndroid.RESULTS.GRANTED &&
              granted['android.permission.BLUETOOTH_SCAN'] === PermissionsAndroid.RESULTS.GRANTED
            ) {
              console.log('✅ Bluetooth permissions granted');
            } else {
              console.warn('⚠️ Bluetooth permissions denied');
              Alert.alert(
                'Bluetooth Permission Required',
                'This app needs Bluetooth permissions to control your smart lock. Please grant the permissions in Settings.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Open Settings', onPress: () => Linking.openSettings() },
                ]
              );
            }
          } else {
            // Android 11 and below - Request location permissions
            const granted = await PermissionsAndroid.requestMultiple([
              PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
            ]);

            if (granted['android.permission.ACCESS_FINE_LOCATION'] === PermissionsAndroid.RESULTS.GRANTED) {
              console.log('✅ Location permission granted for Bluetooth');
            } else {
              console.warn('⚠️ Location permission denied');
              Alert.alert(
                'Location Permission Required',
                'This app needs location permission to scan for Bluetooth devices. Please grant the permission in Settings.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Open Settings', onPress: () => Linking.openSettings() },
                ]
              );
            }
          }
        } catch (error) {
          console.error('❌ Error requesting Bluetooth permissions:', error);
        }
      }
    };

    requestBluetoothPermissions();
  }, [isFocused, role]);

  // Live detail is authoritative. Offline access requires a previously verified
  // owner for this account and device, plus a device-specific local binding.
  useEffect(() => {
    if (!isFocused) return;
    let active = true;
    const generation = focusGenerationRef.current;
    const isCurrent = () => active && focusedRef.current && focusGenerationRef.current === generation;
    roleRef.current = null;
    setRole(null);
    setRoleError('');
    setOfflineOwner(false);
    setAccessGate('unknown');
    setIsBleIdLoaded(false);
    deviceBleIdRef.current = bleDeviceId || null;
    const fetchDetail = async () => {
      const userId = await currentUserId();
      if (!isCurrent()) return;
      const cacheKey = userId && typeof deviceId === 'string' && deviceId ? verifiedRoleKey(userId, deviceId) : null;
      const updateCache = async (owner: boolean) => {
        if (!cacheKey || !userId) return;
        try {
          await withVerifiedRoleKey(cacheKey, async () => {
            if (!isCurrent() || await currentUserId() !== userId || !isCurrent()) return;
            if (owner) await AsyncStorage.setItem(cacheKey, 'owner');
            else await AsyncStorage.removeItem(cacheKey);
          });
        } catch (error) {
          console.warn('Could not update verified lock access cache.', error);
        }
      };
      try {
        if (typeof deviceId !== 'string' || !deviceId) throw new Error('Missing device ID');
        // Revoke a 401 before the shared response interceptor clears userData.
        // Let that interceptor retain its normal session-expiry behavior.
        const adapter = axios.getAdapter(apiClient.defaults.adapter);
        const response = await apiClient.get(`home/devices/${encodeURIComponent(deviceId)}/`, {
          validateStatus: status => (status >= 200 && status < 300) || status === 403,
          adapter: async config => {
            try {
              return await adapter(config);
            } catch (error) {
              if (isAxiosError(error) && error.response?.status === 401) await updateCache(false);
              throw error;
            }
          },
        });
        const serverRole = response.status === 403 || !response.data || typeof response.data !== 'object'
          ? undefined : deviceRole(response.data);
        await updateCache(serverRole === 'owner');
        if (!isCurrent()) return;
        const sameUser = userId !== null && await currentUserId() === userId;
        if (!isCurrent()) return;
        if (response.status === 403) throw new Error('Access denied');
        const resolvedRole = serverRole ?? navigationRole;
        if (!resolvedRole) throw new Error('Missing access role');
        if (!serverRole) {
          console.log(`Using the ${resolvedRole} role passed from the previous screen. The device response has no access role.`);
        }
        if (userId && !sameUser) throw new Error('Account changed while checking access');
        roleRef.current = resolvedRole;
        setRole(resolvedRole);
        setAccessGate(response.data?.access_state === 'pending' ? 'pending' : 'active');
        if (!bleDeviceId) deviceBleIdRef.current = response.data?.ble_device_id || null;
      } catch (error) {
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
          await updateCache(false);
        }
        if (isCurrent()) {
          console.warn('Could not verify lock access.', error);
          if (isNetworkFailure(error) && cacheKey && userId) {
            try {
              const verifiedOffline = await withVerifiedRoleKey(cacheKey, async () => {
                if (!isCurrent()) return false;
                const [cachedRole, binding] = await Promise.all([
                  AsyncStorage.getItem(cacheKey),
                  loadDeviceBinding(deviceId),
                ]);
                if (!isCurrent() || await currentUserId() !== userId || !isCurrent()) return false;
                return cachedRole === 'owner' &&
                  typeof binding?.lockIdHex === 'string' && !!binding.lockIdHex.trim() &&
                  typeof binding.peripheralId === 'string' && !!binding.peripheralId.trim();
              });
              if (isCurrent() && verifiedOffline) {
                roleRef.current = 'owner';
                setRole('owner');
                setOfflineOwner(true);
                setAccessGate('active');
                return;
              }
            } catch (cacheError) {
              console.warn('Could not read verified offline access.', cacheError);
            }
          }
          if (isCurrent()) setRoleError(isNetworkFailure(error)
            ? 'Offline access is unavailable: a previously verified owner and registered lock binding are required. Connect to the internet and try again.'
            : 'Unable to verify your access to this lock. Please try again.');
        }
      } finally {
        if (isCurrent()) {
          if (roleRef.current !== 'owner') {
            verifiedConnectionRef.current = false;
            setIsConnected(false);
            setIsLocked(null);
            isLockedRef.current = null;
            setIsLoadingState(true);
            const ownedDevice = ownedDeviceRef.current;
            ownedDeviceRef.current = null;
            if (ownedDevice) {
              const cleanup = screenConnectionWork.then(async () => {
                if (getConnectedDevice() === ownedDevice) await smartLockService.disconnect();
              });
              screenConnectionWork = cleanup.catch(error => console.warn('Disconnect failed:', error));
            }
          }
          setIsBleIdLoaded(true);
        }
      }
    };
    void fetchDetail();
    return () => { active = false; roleRef.current = null; };
  }, [isFocused, deviceId, bleDeviceId, navigationRole, roleRetry]);

  const openRegisteredLock = useCallback(async (isCurrent: () => boolean) => {
    // A connection left by another screen is not proof that it is this lock.
    if (smartLockService.isConnected()) await smartLockService.disconnect();
    if (!isCurrent()) return false;
    // A cached locator or the service's single-credential fallback is not a
    // device-specific identity binding.
    const binding = typeof deviceId === 'string' && deviceId.trim()
      ? await loadDeviceBinding(deviceId) : null;
    if (!isCurrent()) return false;
    if (typeof binding?.lockIdHex !== 'string' || !binding.lockIdHex.trim()) {
      throw new NoRegisteredLockBindingError();
    }
    // Capture the device at the service's authenticated event, not a later owner
    // that happens to connect to the same peripheral before the promise resumes.
    let authenticatedDevice: ReturnType<typeof getConnectedDevice> = null;
    const unsubscribe = smartLockService.on('connected', () => {
      authenticatedDevice = getConnectedDevice();
    });
    let result: Awaited<ReturnType<typeof smartLockService.reconnectRegisteredLock>>;
    try {
      result = await smartLockService.reconnectRegisteredLock({
        backendDeviceId: deviceId,
        cachedPeripheralId: deviceBleIdRef.current,
        strictBackendBinding: true,
      });
    } finally {
      unsubscribe();
    }
    const connectedDevice = authenticatedDevice as ReturnType<typeof getConnectedDevice>;
    if (!isCurrent()) {
      if (connectedDevice && connectedDevice.id === result.peripheralId && getConnectedDevice() === connectedDevice) {
        await smartLockService.disconnect();
      }
      return false;
    }
    if (typeof result.lockIdHex !== 'string' || result.lockIdHex.trim().toLowerCase() !== binding.lockIdHex.trim().toLowerCase()) {
      if (connectedDevice && connectedDevice.id === result.peripheralId && getConnectedDevice() === connectedDevice) {
        await smartLockService.disconnect();
      }
      throw new Error('Authenticated lock does not match the device binding.');
    }
    if (!connectedDevice || connectedDevice.id !== result.peripheralId || getConnectedDevice() !== connectedDevice) {
      throw new Error('Connection lost during authentication.');
    }
    ownedDeviceRef.current = connectedDevice;
    deviceBleIdRef.current = result.peripheralId;
    if (result.locatorChanged && deviceId) {
      void apiClient.patch(`home/devices/${deviceId}/`, { ble_device_id: result.peripheralId }).catch((error) => {
        console.warn('Authenticated locator saved on this phone; server update failed.', error);
      });
    }
    return true;
  }, [deviceId]);

  const connectRegisteredLock = useCallback(async (showError = true): Promise<boolean> => {
    if (roleRef.current !== 'owner' || connectingRef.current || disconnectingRef.current || !isMountedGlobal.current || !focusedRef.current) return false;
    const generation = focusGenerationRef.current;
    const isCurrent = () => isMountedGlobal.current && focusedRef.current &&
      focusGenerationRef.current === generation && roleRef.current === 'owner' && !intentionalDisconnectRef.current;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    connectingRef.current = true;
    connectingGenerationRef.current = generation;
    intentionalDisconnectRef.current = false;
    verifiedConnectionRef.current = false;
    ownedDeviceRef.current = null;
    setIsConnecting(true);
    setIsConnected(false);
    setIsLoadingState(true);
    const previousWork = screenConnectionWork;
    let finishWork: () => void = () => {};
    screenConnectionWork = new Promise<void>((resolve) => { finishWork = resolve; });
    try {
      await previousWork;
      // Another caller may be reconnecting outside this screen's queue.
      while (smartLockService.isReconnectInProgress() && isCurrent()) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      if (!isCurrent()) return false;
      if (!await isBluetoothEnabled()) {
        if (isCurrent()) setShowBluetoothModal(true);
        return false;
      }
      if (!isCurrent()) return false;
      if (!await openRegisteredLock(isCurrent)) return false;
      if (!isCurrent()) {
        const ownedDevice = ownedDeviceRef.current;
        if (ownedDevice && getConnectedDevice() === ownedDevice) await smartLockService.disconnect();
        if (ownedDeviceRef.current === ownedDevice) ownedDeviceRef.current = null;
        return false;
      }
      if (!smartLockService.isConnected() || getConnectedDevice() !== ownedDeviceRef.current) throw new Error('Connection lost during authentication.');
      if (typeof deviceId === 'string' && deviceId.trim()) {
        try {
          await fillGuestSparesForDevice(deviceId);
        } catch (spareError) {
          console.log(`👤 Guest access: spare keys were not stored. ${spareError instanceof Error ? spareError.message : 'unknown error'}`);
        }
      }
      if (!isCurrent()) {
        const ownedDevice = ownedDeviceRef.current;
        if (ownedDevice && getConnectedDevice() === ownedDevice) await smartLockService.disconnect();
        if (ownedDeviceRef.current === ownedDevice) ownedDeviceRef.current = null;
        return false;
      }
      if (!smartLockService.isConnected() || getConnectedDevice() !== ownedDeviceRef.current) throw new Error('Connection lost during authentication.');
      verifiedConnectionRef.current = true;
      setIsConnected(true);
      return true;
    } catch (error) {
      console.error('Registered lock connection failed:', error);
      if (isCurrent()) {
        setIsLocked(null);
        isLockedRef.current = null;
        const message = registeredLockMessage(error);
        if (showError && message) Alert.alert('Connection Error', message, [{ text: 'OK' }]);
      }
      return false;
    } finally {
      connectingRef.current = false;
      connectingGenerationRef.current = null;
      if (isMountedGlobal.current && focusedRef.current) setIsConnecting(false);
      finishWork();
    }
  }, [deviceId, openRegisteredLock]);

  const connectGuest = useCallback(async (showError = true): Promise<boolean> => {
    const credential = guestCredentialRef.current;
    if (roleRef.current !== 'guest' || !credential || connectingRef.current || disconnectingRef.current || !isMountedGlobal.current || !focusedRef.current) return false;
    const generation = focusGenerationRef.current;
    const isCurrent = () => isMountedGlobal.current && focusedRef.current &&
      focusGenerationRef.current === generation && roleRef.current === 'guest' && !intentionalDisconnectRef.current;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    connectingRef.current = true;
    connectingGenerationRef.current = generation;
    intentionalDisconnectRef.current = false;
    verifiedConnectionRef.current = false;
    ownedDeviceRef.current = null;
    setIsConnecting(true);
    setGuestFailure('');
    setGuestProcess(null);
    const previousWork = screenConnectionWork;
    let finishWork: () => void = () => {};
    screenConnectionWork = new Promise<void>((resolve) => { finishWork = resolve; });
    try {
      await previousWork;
      if (!isCurrent()) return false;
      if (!await isBluetoothEnabled()) {
        if (isCurrent()) setShowBluetoothModal(true);
        return false;
      }
      await smartLockService.connectGuestLock(credential.lockIdHex);
      if (!isCurrent()) {
        await smartLockService.disconnect();
        return false;
      }
      const device = getConnectedDevice();
      if (!device || !smartLockService.isConnected()) throw new Error('Connection lost while identifying the lock.');
      ownedDeviceRef.current = device;
      verifiedConnectionRef.current = true;
      setIsConnected(true);
      setIsLoadingState(false);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not find the invited lock.';
      console.log(`👤 Guest access: connect stopped. ${message}`);
      if (isCurrent()) {
        verifiedConnectionRef.current = false;
        ownedDeviceRef.current = null;
        setIsConnected(false);
        setGuestFailure(message);
        if (showError) Alert.alert('Connection Error', message, [{ text: 'OK' }]);
      }
      return false;
    } finally {
      connectingRef.current = false;
      connectingGenerationRef.current = null;
      if (isMountedGlobal.current && focusedRef.current) setIsConnecting(false);
      finishWork();
    }
  }, []);

  useEffect(() => {
    if (!isFocused || !guestChecked || role !== 'guest') return;
    if (guestKind !== 'ready') return;
    const generation = focusGenerationRef.current;
    let active = true;
    const restore = async () => {
      await screenConnectionWork;
      if (!active || !isMountedGlobal.current || !focusedRef.current ||
          focusGenerationRef.current !== generation || roleRef.current !== 'guest' || intentionalDisconnectRef.current) return;
      if (verifiedConnectionRef.current && ownedDeviceRef.current &&
          getConnectedDevice() === ownedDeviceRef.current && smartLockService.isConnected()) {
        setIsConnected(true);
        setIsLoadingState(false);
        return;
      }
      void connectGuest();
    };
    void restore();
    return () => { active = false; };
  }, [isFocused, guestChecked, guestKind, role, connectGuest]);

  useEffect(() => {
    if (!isFocused || role !== 'guest') return;
    let active = true;
    const retry = (attempt: number) => {
      if (!active || !focusedRef.current || intentionalDisconnectRef.current || attempt > 5) return;
      if (guestKindRef.current !== 'ready') return;
      retryTimerRef.current = setTimeout(async () => {
        if (!active || !focusedRef.current || intentionalDisconnectRef.current || verifiedConnectionRef.current) return;
        const connected = await connectGuest(attempt === 5);
        if (!connected && active && focusedRef.current && !intentionalDisconnectRef.current) retry(attempt + 1);
      }, 3000);
    };
    const onDisconnected = () => {
      if (!active || !focusedRef.current || !verifiedConnectionRef.current || smartLockService.isConnected()) return;
      verifiedConnectionRef.current = false;
      ownedDeviceRef.current = null;
      setIsConnected(false);
      setGuestProcess(null);
      if (!intentionalDisconnectRef.current) retry(1);
    };
    const unsubDisconnected = smartLockService.on('disconnected', onDisconnected);
    const unsubError = smartLockService.on('error', onDisconnected);
    return () => {
      active = false;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      unsubDisconnected();
      unsubError();
    };
  }, [isFocused, role, connectGuest]);

  useEffect(() => {
    if (!isFocused || role !== 'guest' || !isConnected) return;
    if (guestKind !== 'ready') return;
    let active = true;
    const follow = async () => {
      if (guestFollowRef.current) return;
      const generation = guestFollowGenerationRef.current + 1;
      guestFollowGenerationRef.current = generation;
      guestFollowRef.current = true;
      try {
        const credential = guestCredentialRef.current;
        if (!credential || !await smartLockService.guestFollowupPending(credential.guestIdHex)) return;
        if (!active || generation !== guestFollowGenerationRef.current || !focusedRef.current || !smartLockService.isConnected()) return;
        const pendingAction = await smartLockService.guestPendingAction(credential.guestIdHex) ?? 'unlock';
        setOperationAction(pendingAction);
        setIsTransitioning(true);
        setGuestFailure('');
        let process: number | null = 0x04;
        while (active && process === 0x04 && focusedRef.current && smartLockService.isConnected()) {
          const current = guestCredentialRef.current;
          if (!current || !await smartLockService.guestFollowupPending(current.guestIdHex)) break;
          process = await smartLockService.guestCommand({
            lockIdHex: current.lockIdHex,
            guestIdHex: current.guestIdHex,
            guestKey: current.key,
            keyVersion: current.keyVersion,
            action: pendingAction,
          });
          if (!active || !isMountedGlobal.current) return;
          setGuestFailure('');
          setGuestProcess(process);
          if (process === 0x02) {
            const locked = pendingAction === 'lock';
            setIsLocked(locked);
            isLockedRef.current = locked;
            void logLockActivity(pendingAction, 'bluetooth');
          } else if (process === 0x03) {
            void logLockActivity('log_failed_attempt', 'bluetooth', `Guest ${pendingAction} failed - device reported failure`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unlock did not finish.';
        console.log(`👤 Guest access: status check stopped. ${message}`);
        if (active && isMountedGlobal.current) setGuestFailure(message);
      } finally {
        if (guestFollowGenerationRef.current === generation) {
          guestFollowRef.current = false;
          if (isMountedGlobal.current) setIsTransitioning(false);
        }
      }
    };
    void follow();
    return () => { active = false; };
  }, [isFocused, role, isConnected, guestKind, logLockActivity]);

  useLayoutEffect(() => {
    if (!isFocused) return;
    focusedRef.current = true;
    focusGenerationRef.current += 1;
    intentionalDisconnectRef.current = false;
    return () => {
      focusedRef.current = false;
      focusGenerationRef.current += 1;
      if (holdTimer.current) clearTimeout(holdTimer.current);
      holdTimer.current = null;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      if (bluetoothIntervalRef.current) clearInterval(bluetoothIntervalRef.current);
      bluetoothIntervalRef.current = null;
      if (bluetoothTimeoutRef.current) clearTimeout(bluetoothTimeoutRef.current);
      bluetoothTimeoutRef.current = null;
    };
  }, [isFocused]);

  useEffect(() => {
    isMountedGlobal.current = true;
    return () => {
      isMountedGlobal.current = false;
      intentionalDisconnectRef.current = true;
      if (holdTimer.current) clearTimeout(holdTimer.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (bluetoothIntervalRef.current) clearInterval(bluetoothIntervalRef.current);
      if (bluetoothTimeoutRef.current) clearTimeout(bluetoothTimeoutRef.current);
      // Check ownership again when cleanup starts, after earlier screen work finishes.
      const ownedDevice = ownedDeviceRef.current;
      if (!connectingRef.current && !disconnectingRef.current && ownedDevice) {
        const cleanup = screenConnectionWork.then(async () => {
          if (getConnectedDevice() === ownedDevice) await smartLockService.disconnect();
        });
        screenConnectionWork = cleanup.catch((error) => {
          console.error('Disconnect during cleanup failed:', error);
        });
      }
    };
  }, []);

  useEffect(() => {
    if (!isFocused || !isBleIdLoaded || role !== 'owner') return;
    const generation = focusGenerationRef.current;
    let active = true;
    const restoreConnection = async () => {
      // A previous focus generation may still be authenticating or cleaning up.
      await screenConnectionWork;
      if (!active || !isMountedGlobal.current || !focusedRef.current ||
          focusGenerationRef.current !== generation || roleRef.current !== 'owner' || intentionalDisconnectRef.current) return;
      if (verifiedConnectionRef.current && ownedDeviceRef.current &&
          getConnectedDevice() === ownedDeviceRef.current && smartLockService.isConnected()) {
        const state = smartLockService.getState();
        const locked = lockedFromPosition(state.lockPosition);
        setIsConnected(true);
        setIsLocked(locked);
        isLockedRef.current = locked;
        setIsDoorClosed(state.doorState !== 2);
        setBatteryLevel(state.batteryLevel);
        setIsLoadingState(false);
        return;
      }
      void connectRegisteredLock();
    };
    void restoreConnection();
    return () => { active = false; };
  }, [isFocused, isBleIdLoaded, role, connectRegisteredLock]);

  useEffect(() => {
    if (!isFocused || role !== 'guest' || typeof deviceId !== 'string' || !deviceId) {
      guestCredentialRef.current = null;
      guestKindRef.current = 'missing';
      return;
    }
    if (accessGate !== 'active') {
      guestCredentialRef.current = null;
      guestKindRef.current = 'missing';
      if (accessGate === 'pending') {
        setGuestKind('missing');
        setGuestChecked(true);
        setGuestFailure('');
      }
      return;
    }
    let active = true;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    setGuestChecked(false);
    setGuestFailure('');
    const apply = (kind: GuestPhoneKind, failure = '') => {
      if (!active) return;
      if (kind !== 'ready') guestCredentialRef.current = null;
      guestKindRef.current = kind;
      setGuestKind(kind);
      setGuestFailure(failure);
      setGuestChecked(true);
      setIsLoadingState(false);
      console.log(`👤 Guest access: phone state ${kind}.`);
    };
    void (async () => {
      try {
        const downloaded = await fetchGuestCredential(deviceId);
        if (!active) return;
        if (!downloaded.ok) {
          apply(downloaded.status === 403 ? 'expired' : 'missing', downloaded.message);
          return;
        }
        const { credential } = downloaded;
        const startsAt = Date.parse(credential.starts_at);
        const endsAt = Date.parse(credential.ends_at);
        const key = hexToBytes(credential.guest_key);
        if (key.length !== 32 || Number.isNaN(endsAt) || endsAt <= Date.now()) {
          apply('expired', 'Guest access is not active.');
          return;
        }
        if (!Number.isNaN(startsAt) && startsAt > Date.now()) {
          apply('scheduled');
          expiryTimer = setTimeout(() => {
            if (!active) return;
            setGuestCredentialAttempt((value) => value + 1);
          }, Math.min(startsAt - Date.now(), 60 * 60 * 1000));
          return;
        }
        guestCredentialRef.current = {
          lockIdHex: credential.lock_id_hex,
          guestIdHex: credential.guest_id_hex,
          keyVersion: credential.key_version,
          key,
          endsAt,
        };
        apply('ready');
        const armExpiry = () => {
          const remaining = endsAt - Date.now();
          if (remaining <= 0) {
            if (!active) return;
            guestCredentialRef.current = null;
            guestKindRef.current = 'expired';
            setGuestKind('expired');
            setGuestFailure('');
            console.log('👤 Guest access: phone state expired. The access window has ended.');
            return;
          }
          expiryTimer = setTimeout(armExpiry, Math.min(remaining, 60 * 60 * 1000));
        };
        armExpiry();
      } catch (error) {
        if (!active) return;
        apply('missing', 'Unable to download guest access.');
        console.log(`👤 Guest access: credential download failed. ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    })();
    return () => {
      active = false;
      guestCredentialRef.current = null;
      if (expiryTimer) clearTimeout(expiryTimer);
    };
  }, [isFocused, role, deviceId, guestCredentialAttempt, accessGate]);

  useEffect(() => {
    if (!guestChecked || role !== 'guest' || guestKind === 'ready') return;
    guestCredentialRef.current = null;
    if (!verifiedConnectionRef.current && !smartLockService.isConnected()) return;
    intentionalDisconnectRef.current = true;
    verifiedConnectionRef.current = false;
    ownedDeviceRef.current = null;
    setIsConnected(false);
    setGuestProcess(null);
    void smartLockService.disconnect();
  }, [guestChecked, role, guestKind]);

  // Only an authenticated connection can enable the controls. Retry unexpected losses.
  useEffect(() => {
    if (!isFocused || role !== 'owner') return;
    let active = true;
    const retry = (attempt: number) => {
      if (!active || !focusedRef.current || intentionalDisconnectRef.current || attempt > 5) return;
      retryTimerRef.current = setTimeout(async () => {
        if (!active || !focusedRef.current || intentionalDisconnectRef.current || verifiedConnectionRef.current) return;
        const connected = await connectRegisteredLock(attempt === 5);
        if (!connected && active && focusedRef.current && !intentionalDisconnectRef.current) retry(attempt + 1);
      }, 3000);
    };
    const onDisconnected = () => {
      if (!active || !focusedRef.current || !verifiedConnectionRef.current || smartLockService.isConnected()) return;
      verifiedConnectionRef.current = false;
      ownedDeviceRef.current = null;
      setIsConnected(false);
      setIsLocked(null);
      isLockedRef.current = null;
      setIsLoadingState(true);
      if (!intentionalDisconnectRef.current) retry(1);
    };
    const unsubDisconnected = smartLockService.on('disconnected', onDisconnected);
    const unsubError = smartLockService.on('error', onDisconnected);
    return () => {
      active = false;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      unsubDisconnected();
      unsubError();
    };
  }, [isFocused, role, connectRegisteredLock]);

  const applyAttempt = useCallback((event: AttemptEvent) => {
    const reduced = reduceAttempt({ pending: pendingActionRef.current }, event);
    pendingActionRef.current = reduced.state.pending;
    if (reduced.stopTransition) {
      stopTransitionRef.current = true;
      if (!commandInFlightRef.current && isMountedGlobal.current) setIsTransitioning(false);
    }
    for (const entry of reduced.logs) {
      if (entry.type === 'success') {
        void logLockActivity(entry.action, 'bluetooth');
      } else {
        void logLockActivity('log_failed_attempt', 'bluetooth', entry.message);
      }
    }
  }, [logLockActivity]);

  // Listen to lock state changes from device
  useEffect(() => {
    if (!isFocused) return;
    let isMounted = true;
    const canApplyState = () => isMounted && isMountedGlobal.current && focusedRef.current &&
      roleRef.current === 'owner' && !intentionalDisconnectRef.current &&
      (connectingGenerationRef.current === focusGenerationRef.current ||
        (connectingGenerationRef.current === null && verifiedConnectionRef.current &&
          ownedDeviceRef.current !== null && getConnectedDevice() === ownedDeviceRef.current));

    // Listen for initial state loaded event (after connection reads from device)
    const unsubInitialState = smartLockService.on('initialStateLoaded', (data) => {
      if (canApplyState()) {
        const state = data.state;
        // Consider both CLP (2) and JLP (4) as LOCKED
        // Consider both CULP (3) and JULP (5) as UNLOCKED
        const locked = lockedFromPosition(state.lockPosition);
        setIsLocked(locked);
        isLockedRef.current = locked;
        setIsDoorClosed(state.doorState !== 2); // 2 = OPEN
        setBatteryLevel(state.batteryLevel);
        setIsLoadingState(false);
        console.log('✅ Initial lock state loaded from device:', locked ? 'LOCKED' : 'UNLOCKED', `(position: ${state.lockPosition})`);
      }
    });

    // Listen for lock position changes from device - update immediately
    const unsubLockPos = smartLockService.on('lockPositionChanged', (data) => {
      if (canApplyState()) {
        const position = data.lockPosition;
        // CLP (2) or JLP (4) = LOCKED
        // CULP (3) or JULP (5) = UNLOCKED
        const locked = lockedFromPosition(position);
        if (locked === null) return;

        console.log('🔒 Lock position changed:', locked ? 'LOCKED' : 'UNLOCKED', `(value: ${position})`);

        void applyAttempt({ type: 'position', locked });

        // Update both state and ref immediately
        setIsLocked(locked);
        isLockedRef.current = locked;
        setIsLoadingState(false);
      }
    });

    // Listen for locking process state to handle command feedback
    const unsubLockProcess = smartLockService.on('lockingProcessStateChanged', (data) => {
      if (canApplyState()) {
        console.log('🔄 Locking process state:', data.state, '(2=SUCCESS, 3=FAILED, 4=IN_PROGRESS)');

        void applyAttempt({ type: 'process', state: data.state });
      }
    });

    // Listen for door state changes
    const unsubDoor = smartLockService.on('doorStateChanged', (data) => {
      if (canApplyState()) {
        setIsDoorClosed(data.doorState !== 2);
      }
    });

    // Listen for battery level changes
    const unsubBattery = smartLockService.on('batteryLevelChanged', (data) => {
      if (canApplyState()) {
        setBatteryLevel(data.batteryLevel);
      }
    });

    return () => {
      isMounted = false;
      unsubInitialState();
      unsubLockPos();
      unsubLockProcess();
      unsubDoor();
      unsubBattery();
    };
  }, [isFocused, applyAttempt]);

  // Pulse animation for the lock button
  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.02,
          duration: LockAnimationConstants.PULSE_DURATION,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: LockAnimationConstants.PULSE_DURATION,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();

    return () => pulse.stop();
  }, [pulseAnim]);

  // Handle press out (stop holding)
  const handlePressOut = useCallback(() => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }

    setIsHolding(false);

    // Reset progress animation
    Animated.timing(progressAnim, {
      toValue: 0,
      duration: 200,
      useNativeDriver: false,
    }).start();

    // Reset scale
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
    }).start();
  }, [progressAnim, scaleAnim]);

  // Handle hold completion - send actual BLE command
  const handleHoldComplete = useCallback(async () => {
    setIsHolding(false);
    if (roleRef.current === 'guest') {
      const credential = guestCredentialRef.current;
      const action: 'lock' | 'unlock' = isLockedRef.current === false ? 'lock' : 'unlock';
      setOperationAction(action);
      setIsTransitioning(true);
      progressAnim.setValue(0);
      Animated.spring(scaleAnim, { toValue: 1, tension: 50, friction: 3, useNativeDriver: true }).start();
      setGuestFailure('');
      setGuestProcess(null);
      if (!credential || !verifiedConnectionRef.current || guestFollowRef.current || Date.now() >= credential.endsAt) {
        if (credential && Date.now() >= credential.endsAt) {
          guestCredentialRef.current = null;
          guestKindRef.current = 'expired';
          setGuestKind('expired');
        }
        setIsTransitioning(false);
        return;
      }
      const generation = guestFollowGenerationRef.current + 1;
      guestFollowGenerationRef.current = generation;
      guestFollowRef.current = true;
      try {
        let process = await smartLockService.guestCommand({
          lockIdHex: credential.lockIdHex,
          guestIdHex: credential.guestIdHex,
          guestKey: credential.key,
          keyVersion: credential.keyVersion,
          action,
        });
        while (process === 0x04 && isMountedGlobal.current && focusedRef.current && smartLockService.isConnected()) {
          const current = guestCredentialRef.current;
          if (!current || Date.now() >= current.endsAt || !await smartLockService.guestFollowupPending(current.guestIdHex)) break;
          setGuestProcess(0x04);
          process = await smartLockService.guestCommand({
            lockIdHex: current.lockIdHex,
            guestIdHex: current.guestIdHex,
            guestKey: current.key,
            keyVersion: current.keyVersion,
            action,
          });
        }
        if (isMountedGlobal.current) {
          setGuestFailure('');
          setGuestProcess(process);
          if (process === 0x02) {
            const locked = action === 'lock';
            setIsLocked(locked);
            isLockedRef.current = locked;
            void logLockActivity(action, 'bluetooth');
          } else if (process === 0x03) {
            void logLockActivity('log_failed_attempt', 'bluetooth', `Guest ${action} failed - device reported failure`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The command did not finish.';
        console.log(`👤 Guest access: ${action} stopped. ${message}`);
        if (isMountedGlobal.current) {
          setGuestProcess(null);
          setGuestFailure(message);
        }
      } finally {
        if (guestFollowGenerationRef.current === generation) {
          guestFollowRef.current = false;
          if (isMountedGlobal.current) setIsTransitioning(false);
        }
      }
      return;
    }
    setOperationAction(isLockedRef.current ? 'unlock' : 'lock');
    setIsTransitioning(true);

    // Reset progress
    progressAnim.setValue(0);

    // Reset scale with a bounce effect
    Animated.spring(scaleAnim, {
      toValue: 1,
      tension: 50,
      friction: 3,
      useNativeDriver: true,
    }).start();

    // Send actual lock/unlock command to device
    try {
      // Use ref to get the CURRENT lock state (not stale closure value)
      const currentlyLocked = isLockedRef.current;
      if (roleRef.current !== 'owner' || currentlyLocked === null || !verifiedConnectionRef.current) {
        setIsTransitioning(false);
        return;
      }
      const actionType = currentlyLocked ? 'unlock' : 'lock';
      pendingActionRef.current = { action: actionType, preActionLocked: currentlyLocked };
      commandInFlightRef.current = true;
      stopTransitionRef.current = false;
      console.log(`🔐 Current lock state (from ref): ${currentlyLocked ? 'LOCKED' : 'UNLOCKED'}, sending ${actionType.toUpperCase()} command`);

      const result = currentlyLocked
        ? await smartLockService.unlock()
        : await smartLockService.lock();

      console.log('🔐 Lock command result:', result);

      applyAttempt({ type: 'command_settled', result });
    } catch (error: unknown) {
      console.error('❌ Lock command error:', error);
      applyAttempt({ type: 'command_settled', result: null, errorKind: commandErrorKind(error) });
    } finally {
      commandInFlightRef.current = false;
      if (stopTransitionRef.current && isMountedGlobal.current) setIsTransitioning(false);
    }
  }, [progressAnim, scaleAnim, applyAttempt, logLockActivity]);

  // Handle press in (start holding)
  const handlePressIn = useCallback(() => {
    const guestReady = roleRef.current === 'guest' && !!guestCredentialRef.current;
    if (guestReady) {
      if (guestFollowRef.current || commandInFlightRef.current || isTransitioning || !isConnected || guestProcess === 0x04) return;
    } else if (roleRef.current !== 'owner' || commandInFlightRef.current || isTransitioning || !isConnected || isLoadingState || isLocked === null) return;
    setIsHolding(true);
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: LockAnimationConstants.HOLD_DURATION,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();
    Animated.spring(scaleAnim, {
      toValue: 0.95,
      useNativeDriver: true,
    }).start();
    holdTimer.current = setTimeout(() => {
      handleHoldComplete();
    }, LockAnimationConstants.HOLD_DURATION);
  }, [isConnected, isTransitioning, isLoadingState, isLocked, guestProcess, progressAnim, scaleAnim, handleHoldComplete]);

  // Handle back navigation
  const isNavigatingBack = useRef(false);

  const handleBack = async () => {
    // Prevent multiple calls
    if (isNavigatingBack.current) {
      console.log('⚠️ Back navigation already in progress, ignoring...');
      return;
    }

    isNavigatingBack.current = true;
    isMountedGlobal.current = false; // Prevent any state updates during navigation
    focusGenerationRef.current += 1;
    intentionalDisconnectRef.current = true;
    verifiedConnectionRef.current = false;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);

    try {
      console.log('🔙 Back button pressed, cleaning up...');

      // Clear any pending timers
      if (holdTimer.current) {
        clearTimeout(holdTimer.current);
        holdTimer.current = null;
      }

      // Wait for in-flight authentication and disconnect only this screen's device.
      const ownedDevice = ownedDeviceRef.current;
      const cleanup = screenConnectionWork.then(async () => {
        if (ownedDevice && getConnectedDevice() === ownedDevice) await smartLockService.disconnect();
      });
      screenConnectionWork = cleanup.catch((error) => {
        console.error('Disconnect during back navigation failed:', error);
      });
      await screenConnectionWork;

      // Small delay to ensure disconnect completes
      await new Promise(resolve => setTimeout(resolve, 100));

      // Navigate back
      router.back();
    } catch (error) {
      console.error('❌ Error during back navigation cleanup:', error);
      // Still navigate back even if cleanup fails
      router.back();
    }
  };

  // Handle Bluetooth modal actions
  const handleTurnOnBluetooth = async () => {
    const generation = focusGenerationRef.current;
    const isCurrent = () => isMountedGlobal.current && focusedRef.current &&
      focusGenerationRef.current === generation && roleRef.current === 'owner' && !intentionalDisconnectRef.current;
    if (!isCurrent()) return;
    setShowBluetoothModal(false);
    console.log('🔵 Opening Bluetooth settings...');

    // Open Bluetooth settings directly
    try {
      if (Platform.OS === 'ios') {
        await Linking.openURL('App-Prefs:Bluetooth');
      } else {
        await Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS');
      }
      if (!isCurrent()) return;

      // Monitor for Bluetooth being enabled and auto-retry connection
      if (bluetoothIntervalRef.current) clearInterval(bluetoothIntervalRef.current);
      if (bluetoothTimeoutRef.current) clearTimeout(bluetoothTimeoutRef.current);
      bluetoothIntervalRef.current = setInterval(async () => {
        const btEnabled = await isBluetoothEnabled();
        if (btEnabled && isCurrent() && bluetoothIntervalRef.current) {
          clearInterval(bluetoothIntervalRef.current);
          bluetoothIntervalRef.current = null;
          if (bluetoothTimeoutRef.current) clearTimeout(bluetoothTimeoutRef.current);
          console.log('✅ Bluetooth enabled, retrying connection...');
          void connectRegisteredLock();
        }
      }, 1000);

      // Stop checking after 30 seconds
      bluetoothTimeoutRef.current = setTimeout(() => {
        if (bluetoothIntervalRef.current) clearInterval(bluetoothIntervalRef.current);
        bluetoothIntervalRef.current = null;
      }, 30000);
    } catch (error) {
      console.error('❌ Failed to open Bluetooth settings:', error);
    }
  };

  const handleCancelBluetooth = () => {
    setShowBluetoothModal(false);
  };

  // Handle manual reconnect
  const handleReconnect = async () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    await connectRegisteredLock();
  };

  // Handle menu item press - placeholders for now
  const handleActivityLog = () => {
    router.push({
      pathname: '/(ActivityLog)/ActivityLog' as any,
      params: {
        deviceId,
        deviceName,
        isConnected: isConnected ? 'true' : 'false',
      },
    });
  };

  const handleInviteFamily = () => {
    if (roleRef.current !== 'owner' || !deviceId) return;
    router.push({ pathname: '/(app)/lock-invite', params: { deviceId, lockName: deviceName || 'Lock' } } as never);
  };

  const handleSettings = () => {
    router.push({
      pathname: '/(Lock/Unlock)/DeviceSettings' as any,
      params: {
        deviceId,
        deviceName,
        homeName,
      },
    });
  };

  // Get current colors based on connection and lock state
  const currentColors = !isConnected
    ? LockColors.disconnected
    : isLocked
      ? LockColors.locked
      : LockColors.unlocked;

  // Interpolate progress for the ring
  const strokeDashoffset = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [circumference, 0],
  });

  // Menu Item Component
  const MenuItem: React.FC<{
    icon: React.ReactNode;
    label: string;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityHint: string;
  }> = ({ icon, label, onPress, accessibilityLabel, accessibilityHint }) => (
    <TouchableOpacity
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: LockDimensions.menuItem.paddingHorizontal,
        height: LockDimensions.menuItem.height,
        borderBottomWidth: LockDimensions.menuItem.borderBottomWidth,
        borderBottomColor: LockColors.menu.border,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {icon}
        <Typography
          variant="body"
          color={LockColors.menu.text}
          style={{ marginLeft: Spacing.md }}
        >
          {label}
        </Typography>
      </View>
      <Typography
        variant="body"
        color={LockColors.menu.chevron}
        style={{ fontSize: 24, fontWeight: '300' }}
      >
        ›
      </Typography>
    </TouchableOpacity>
  );


  const connected = isConnected;
  const busy = isConnecting || isDisconnecting || isTransitioning || !isBleIdLoaded;
  const lock = { name: deviceName || 'Lock' };
  const loading = !isBleIdLoaded;
  const unlocked = isConnected && isLocked === false;
  const lockKnown = isConnected && !isLoadingState && isLocked !== null;
  const isOwner = role === 'owner' && roleRef.current === 'owner';
  const guestCanUnlock = role === 'guest' && guestKind === 'ready';
  const guestChecking = role === 'guest' && isConnected && (isTransitioning || guestProcess === 0x04);
  const invitationPending = role === 'guest' && accessGate === 'pending';
  const guestTitle = isConnecting ? 'Connecting…' : guestChecking ? (operationAction === 'lock' ? 'Locking…' : 'Unlocking…') : !isConnected ? 'Guest access' : isLocked === true ? 'Locked' : isLocked === false ? 'Unlocked' : 'Guest access';
  const statusTitle = !isBleIdLoaded ? 'Checking access…' : invitationPending ? 'Invitation' : role === 'guest' ? guestTitle : !isOwner ? 'Access unavailable' : isDisconnecting ? 'Disconnecting…' : isConnecting ? 'Connecting…' : !isConnected ? 'Disconnected' : isTransitioning ? operationAction === 'lock' ? 'Locking…' : 'Unlocking…' : !lockKnown ? 'Reading lock…' : isLocked ? 'Locked' : 'Unlocked';
  const statusHint = invitationPending ? 'Enter the 4-digit code from your email. Bluetooth stays off until the code is accepted.' : role === 'guest'
    ? guestStatusHint(guestKind, isConnected, guestProcess, guestFailure, guestChecked, guestChecking, isLocked === false ? 'lock' : 'unlock')
    : !isOwner ? 'Your access must be verified before Bluetooth controls are available.' : offlineOwner ? 'Offline owner access using previously verified access on this phone.' : !isConnected ? 'Tap the lock to connect via Bluetooth' : isTransitioning ? 'Keep your phone close while the lock moves' : !lockKnown ? 'Reading the lock state' : isLocked ? LockControlConstants.holdToUnlock : LockControlConstants.holdToLock;
  const pulseStyle = { transform: [{ scale: pulseAnim }] };
  const onHeroPress = () => {
    if (role === 'guest') {
      if (!isConnected && guestCanUnlock) void connectGuest();
      return;
    }
    if (!isConnected) void handleReconnect();
  };
  const disconnect = async () => {
    if (disconnectingRef.current || connectingRef.current) return;
    disconnectingRef.current = true;
    setIsDisconnecting(true);
    intentionalDisconnectRef.current = true;
    verifiedConnectionRef.current = false;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    const previousWork = screenConnectionWork;
    let finishWork: () => void = () => {};
    screenConnectionWork = new Promise<void>((resolve) => { finishWork = resolve; });
    try {
      await previousWork;
      if (ownedDeviceRef.current && getConnectedDevice() === ownedDeviceRef.current) {
        await smartLockService.disconnect();
      }
    } finally {
      finishWork();
      ownedDeviceRef.current = null;
      disconnectingRef.current = false;
      if (isMountedGlobal.current) {
        setIsConnected(false);
        setIsLocked(null);
        isLockedRef.current = null;
        setIsLoadingState(true);
        setIsDisconnecting(false);
      }
    }
  };
  const connect = handleReconnect;
  const battery = isConnected && role !== 'guest' ? batteryLevel : null;
  const doorLabel = !connected || role === 'guest' ? '?' : isDoorClosed ? 'Closed' : 'Open';
  const error = '';
  const openPage = (page: string) => {
    if (page.endsWith('lock-settings')) handleSettings();
    else if (page.endsWith('lock-activity')) handleActivityLog();
    else handleInviteFamily();
  };
  const menuRow = (icon: React.ComponentProps<typeof Ionicons>['name'], title: string, description: string, onPress: () => void, last = false) => (
    <TouchableOpacity style={[styles.menuRow, !last && styles.menuRowDivider]} accessibilityRole="button" disabled={busy} onPress={onPress} activeOpacity={0.7}>
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={20} color={colors.navBarBackground} />
      </View>
      <View style={styles.menuCopy}>
        <Typography variant="body" style={styles.menuTitle}>{title}</Typography>
        <Typography variant="caption" color={colors.disabled}>{description}</Typography>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#9AA4B2" />
    </TouchableOpacity>
  );
const tile = (icon: React.ComponentProps<typeof Ionicons>['name'], title: string, description: string, tint: string, onPress: () => void) => (
    <TouchableOpacity style={styles.tile} accessibilityRole="button" disabled={busy} onPress={onPress} activeOpacity={0.7}>
      <View style={styles.tileTop}>
        <View style={[styles.tileIcon, { backgroundColor: tint }]}>
          <Ionicons name={icon} size={22} color={colors.navBarBackground} />
        </View>
        <Ionicons name="arrow-forward" size={16} color="#9AA4B2" style={styles.tileArrow} />
      </View>
      <Typography variant="body" style={styles.menuTitle}>{title}</Typography>
      <Typography variant="caption" color={colors.disabled} numberOfLines={2}>{description}</Typography>
    </TouchableOpacity>
  );

return ((<View style={styles.screen}>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <TouchableOpacity style={styles.backButton} accessibilityRole="button" accessibilityLabel="Back" disabled={busy} onPress={() => router.back()}>
            <Ionicons name="arrow-back" size={22} color={colors.surface} />
          </TouchableOpacity>
          <View style={styles.headerCopy}>
            <Typography variant="h3" color={colors.surface} numberOfLines={1}>{lock?.name || 'Lock'}</Typography>
            <View style={styles.homeRow}>
              <Ionicons name="home-outline" size={12} color="#C7D0DD" />
              <Typography variant="caption" color="#C7D0DD" numberOfLines={1} style={styles.homeLabel}>{homeName || 'Your smart lock'}</Typography>
            </View>
          </View>
          {!!role && (
            <View style={[styles.roleBadge, role === 'owner' && styles.roleBadgeOwner]}>
              <Ionicons name={role === 'owner' ? 'key' : 'person'} size={12} color={role === 'owner' ? colors.text : colors.surface} />
              <Typography variant="caption" color={role === 'owner' ? colors.text : colors.surface} style={styles.roleLabel}>
                {role === 'owner' ? 'Owner' : 'Guest'}
              </Typography>
            </View>
          )}
        </View>

        {lock && <>
          <View style={styles.hero}>
            <View style={styles.heroStage}>
              <Animated.View pointerEvents="none" style={[styles.heroPulse, connected && styles.heroPulseConnected, pulseStyle]} />
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={connected ? (role === 'guest' ? 'Unlock' : unlocked ? 'Lock' : 'Unlock') : 'Connect'}
                disabled={role === 'guest' ? (!guestCanUnlock || busy || guestChecking) : (!isOwner || busy || (connected && !lockKnown))} onPress={onHeroPress} onPressIn={handlePressIn} onPressOut={handlePressOut} activeOpacity={0.85}
                style={[styles.heroRing, connected && styles.heroRingConnected]}>
                <View style={[styles.heroButton, connected && styles.heroButtonConnected]}>
                  {isConnecting ? <ConnectionMotion /> : connected
                    ? <LockMotion locked={isLocked} active={isTransitioning || guestChecking} action={operationAction} holding={isHolding} holdProgress={progressAnim} />
                    : <Ionicons name="bluetooth" size={52} color={colors.surface} />}
                </View>
              </TouchableOpacity>
            </View>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, connected ? styles.statusDotConnected : styles.statusDotDisconnected]} />
              <Typography variant="h2" color={colors.surface} style={styles.statusTitle} numberOfLines={1}>{statusTitle}</Typography>
            </View>
            <Typography variant="caption" color="#C7D0DD" style={styles.statusHint}>{statusHint}</Typography>
            {invitationPending && typeof deviceId === 'string' && <View style={styles.invitePanel}>
              <GuestInviteCode deviceId={deviceId} onAccepted={() => { setAccessGate('active'); setGuestCredentialAttempt(value => value + 1); }} />
            </View>}
            {(isOwner || guestCanUnlock) && <TouchableOpacity style={[styles.linkButton, connected ? styles.disconnectButton : styles.connectButton]} accessibilityRole="button"
              disabled={busy} onPress={connected ? disconnect : role === 'guest' ? () => { void connectGuest(); } : connect} activeOpacity={0.8}>
              <Ionicons name={connected ? 'close-circle-outline' : 'bluetooth'} size={18} color={connected ? colors.surface : colors.text} />
              <Typography variant="body" color={connected ? colors.surface : colors.text} style={styles.actionLabel}>
                {connected ? 'Disconnect' : 'Connect'}
              </Typography>
            </TouchableOpacity>}
          </View>
 <View style={styles.stats}>
            {[
              { icon: 'battery-half' as const, label: 'Battery', value: battery === null ? '--' : `${battery}%` },
              { icon: 'bluetooth' as const, label: 'Bluetooth', value: connected ? 'On' : 'Off' },
              { icon: 'home-outline' as const, label: 'Door', value: doorLabel },
            ].map(stat => <View key={stat.label} style={styles.stat}>
              <Ionicons name={stat.icon} size={16} color={colors.primary.base} />
              <Typography variant="body" color={colors.surface} style={styles.statValue}>{stat.value}</Typography>
              <Typography variant="caption" color="#C7D0DD">{stat.label}</Typography>
            </View>)}
          </View>
        </>}
      </View>

      <View style={styles.body}>
      {loading ? <LockLoader style={{ marginTop: 40 }} label="Loading lock…" /> : <>
        {lock && <>



        <View style={styles.menuSection}>
          <Typography variant="caption" color={colors.disabled} style={styles.sectionLabel}>QUICK ACCESS</Typography>
          {isOwner && <View style={styles.tiles}>
            {tile('people-outline', 'Invite', 'Share access with family & friends', colors.primary.lightest, () => openPage('/(app)/lock-invite'))}
            {tile('settings-outline', 'Settings', 'Rename and manage this lock', '#F0F3F7', () => openPage('/(app)/lock-settings'))}
          </View>}
          <View style={styles.menuList}>
            {menuRow('time-outline', 'Activity Log', 'Review recent lock activity', () => openPage('/(app)/lock-activity'), true)}
          </View>
        </View>
      </>}
      {!!error && <View style={[styles.message, styles.errorMessage]}>
        <Ionicons name="alert-circle" size={18} color="#B42318" />
        <Typography variant="caption" color="#B42318" style={{ flex: 1 }}>{error}</Typography>
      </View>}
      {!!roleError && <View style={[styles.message, styles.errorMessage]}>
        <Ionicons name="alert-circle" size={18} color="#B42318" />
        <Typography variant="caption" color="#B42318" style={{ flex: 1 }}>{roleError}</Typography>
        <TouchableOpacity accessibilityRole="button" onPress={() => setRoleRetry(value => value + 1)}>
          <Typography variant="caption" color="#B42318" style={styles.menuTitle}>Retry</Typography>
        </TouchableOpacity>
      </View>}

    </>}
      </View>
    </ScrollView>
    <BottomNavigation items={[
      { key: 'home', label: 'Home', icon: null },
      { key: 'devices', label: 'Devices', icon: null },
      { key: 'energy', label: 'Energy', icon: null },
      { key: 'profile', label: 'Profile', icon: null },
    ]} activeKey="devices" onTabPress={key => {
      if (!busy) router.replace({ pathname: '/(app)/home', params: { tab: key } });
    }} />
<Modal
        visible={showBluetoothModal}
        transparent={true}
        animationType="slide"
        onRequestClose={handleCancelBluetooth}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'flex-end', alignItems: 'stretch' }}>
          <View style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: Spacing.md, paddingTop: Spacing.lg, width: '100%', alignItems: 'center' }}>
            {/* Modal Header */}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginBottom: Spacing.lg }}>
              <Typography variant="h3" color="#000000" style={{ fontSize: 18, fontWeight: '600' }}>
                Bluetooth Access
              </Typography>
              <TouchableOpacity onPress={handleCancelBluetooth} style={{ padding: Spacing.xs }}>
                <Typography variant="h3" color="#666666" style={{ fontSize: 24 }}>×</Typography>
              </TouchableOpacity>
            </View>

            {/* Bluetooth Icon */}
            <View style={{ marginBottom: Spacing.md }}>
              <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}>
                <BluetoothIcon width={32} height={32} color={colors.completedstep} />
              </View>
            </View>

            {/* Modal Content */}
            <Typography variant="h2" color="#000000" style={{ fontSize: 20, fontWeight: '600', marginBottom: Spacing.xs, textAlign: 'center' }}>
              Bluetooth Required
            </Typography>
            <Typography variant="body" color="#666666" style={{ fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: Spacing.lg }}>
              To access your smart lock, please turn on Bluetooth.
            </Typography>

            {/* Action Buttons */}
            <View style={{ width: '100%', gap: Spacing.md }}>
              <TouchableOpacity
                style={{ backgroundColor: colors.primary.darker, paddingVertical: Spacing.md, paddingHorizontal: Spacing.lg, borderRadius: 12, alignItems: 'center' }}
                onPress={handleTurnOnBluetooth}
              >
                <Typography variant="body" color={colors.text} style={{ fontSize: 16, fontWeight: '600' }}>
                  Turn On Bluetooth
                </Typography>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ backgroundColor: '#F5F5F5', paddingVertical: Spacing.md, paddingHorizontal: Spacing.lg, borderRadius: 12, alignItems: 'center' }}
                onPress={handleCancelBluetooth}
              >
                <Typography variant="body" color="#000000" style={{ fontSize: 16, fontWeight: '600' }}>
                  Cancel
                </Typography>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal></View>));
};

export default LockControlScreen;



const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F3F5F8' },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingBottom: 24 },
  header: { paddingHorizontal: 16, paddingTop: 54, paddingBottom: 18, gap: 16, backgroundColor: '#26364A', borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backButton: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.11)' },
  headerCopy: { flex: 1, minWidth: 0, gap: 3 },
  homeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  homeLabel: { flexShrink: 1 },
  roleBadge: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.13)' },
  roleBadgeOwner: { backgroundColor: colors.primary.base },
  roleLabel: { fontWeight: '600' },
  hero: { alignItems: 'center', paddingTop: 4 },
  heroStage: { width: 220, height: 220, alignItems: 'center', justifyContent: 'center' },
  heroPulse: { position: 'absolute', width: 168, height: 168, borderRadius: 84, borderWidth: 2, borderColor: 'rgba(255,255,255,0.35)' },
  heroPulseConnected: { borderColor: colors.primary.base },
  heroRing: { width: 168, height: 168, borderRadius: 84, padding: 14, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  heroRingConnected: { backgroundColor: 'rgba(207,255,94,0.14)', borderColor: 'rgba(207,255,94,0.4)' },
  heroButton: { flex: 1, borderRadius: 70, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  heroButtonConnected: { backgroundColor: colors.primary.base },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  statusTitle: { flexShrink: 1, fontWeight: '700' },
  statusHint: { marginTop: 4, textAlign: 'center' },
  invitePanel: { alignSelf: 'stretch', marginTop: 16, padding: 16, borderRadius: 20, backgroundColor: colors.surface },
  linkButton: { marginTop: 16, minHeight: 44, paddingHorizontal: 22, borderRadius: 22, flexDirection: 'row', alignItems: 'center', gap: 8 },
  connectButton: { backgroundColor: colors.primary.base },
  disconnectButton: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusDotConnected: { backgroundColor: colors.primary.base },
  statusDotDisconnected: { backgroundColor: '#A2AAB5' },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 10, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.07)' },
  statValue: { fontWeight: '600', marginTop: 2 },
  body: { paddingHorizontal: 16, paddingTop: 18, gap: 16 },
  actions: { flexDirection: 'row', gap: 12 },
  actionButton: { flex: 1, minHeight: 50, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actionPrimary: { backgroundColor: colors.primary.base },
  actionSecondary: { backgroundColor: '#26364A' },
  actionLabel: { fontWeight: '600' },
  menuSection: { gap: 10 },
  sectionLabel: { fontSize: 11, letterSpacing: 1.2, fontWeight: '600', marginLeft: 4 },
  tiles: { flexDirection: 'row', gap: 12 },
  tile: { flex: 1, minHeight: 132, padding: 14, gap: 4, borderRadius: 20, borderWidth: 1, borderColor: '#E8ECF1', backgroundColor: colors.surface },
  tileTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 10 },
  tileIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  tileArrow: { transform: [{ rotate: '-45deg' }] },
  menuList: { borderRadius: 20, borderWidth: 1, borderColor: '#E8ECF1', backgroundColor: colors.surface, overflow: 'hidden' },
  menuRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  menuRowDivider: { borderBottomWidth: 1, borderBottomColor: '#EEF0F3' },
  menuIcon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F0F3F7' },
  menuCopy: { flex: 1, gap: 3 },
  menuTitle: { fontWeight: '600' },
  message: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14 },
  errorMessage: { backgroundColor: '#FEF3F2' },
});
