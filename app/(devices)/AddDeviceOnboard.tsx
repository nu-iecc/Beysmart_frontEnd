import SetupScreen from '@/components/SetupScreen';
import { AppButton } from '@/design-system/Buttons/Buttons';
import { colors } from '@/design-system/colors/colors';
import { Typography } from '@/design-system/typography/typography';
import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { smartLockService } from '../../src/ble';
import { parseOnboardingQr } from '../../src/ble/shield/qrOnboarding';
import { holdSetupCredential } from '../../src/ble/shield/setupCredential';

type CameraModule = {
  CameraView: React.ComponentType<{
    style?: object;
    facing?: string;
    barcodeScannerSettings?: { barcodeTypes: string[] };
    onBarcodeScanned?: (event: { data: string }) => void;
  }>;
  useCameraPermissions: () => [{ granted: boolean } | null, () => Promise<unknown>];
};

function loadCamera(): CameraModule | null {
  try {
    return require('expo-camera') as CameraModule;
  } catch {
    return null;
  }
}

type Stage = 'scan' | 'discover' | 'verify' | 'claim' | 'confirm' | 'error';

const STAGE_COPY: Record<Exclude<Stage, 'scan' | 'error'>, string> = {
  discover: 'Looking for the lock that matches this QR code.',
  verify: 'Checking the lock identity.',
  claim: 'Claiming this lock as yours.',
  confirm: 'Confirming ownership.',
};

export default function AddDeviceOnboard() {
  const camera = loadCamera();
  if (!camera) {
    return (
      <SetupScreen step={3} title="Rebuild required" subtitle="This phone build does not include the QR scanner yet. Install a new dev build, then scan the lock code.">
        <View />
      </SetupScreen>
    );
  }
  return <QrScanner camera={camera} />;
}

function QrScanner({ camera }: { camera: CameraModule }) {
  const [permission, requestPermission] = camera.useCameraPermissions();
  const [stage, setStage] = useState<Stage>('scan');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const lastPayload = useRef('');

  const fail = (message: string) => {
    busy.current = false;
    lastPayload.current = '';
    setError(message);
    setStage('error');
  };

  const onBarcode = async (raw: string) => {
    if (busy.current || raw === lastPayload.current) return;
    busy.current = true;
    lastPayload.current = raw;
    let parsed;
    try {
      parsed = parseOnboardingQr(raw.trim());
    } catch (err) {
      fail(err instanceof Error ? err.message : 'This QR code could not be read.');
      return;
    }
    try {
      await holdSetupCredential(parsed.lockIdHex, parsed.setupKey);
      await smartLockService.onboardScannedLock(parsed.lockIdHex, (next) => setStage(next));
      router.replace('/(devices)/AddDevice7');
    } catch (err) {
      fail(err instanceof Error ? err.message : 'The lock could not be claimed.');
    }
  };

  if (stage !== 'scan') {
    return (
      <SetupScreen step={3} title={stage === 'error' ? 'Could not claim the lock' : 'Connecting'} subtitle={stage === 'error' ? error : STAGE_COPY[stage]} showBack={stage === 'error'}>
        {stage === 'error' ? (
          <AppButton variant="primaryLarge" title="Scan again" onPress={() => { setError(''); setStage('scan'); }} />
        ) : (
          <Typography variant="body" color={colors.text}>Keep the phone next to the lock.</Typography>
        )}
      </SetupScreen>
    );
  }

  if (!permission) {
    return <SetupScreen step={3} title="Scan the lock" subtitle="Preparing the camera."><View /></SetupScreen>;
  }

  if (!permission.granted) {
    return (
      <SetupScreen step={3} title="Camera access" subtitle="The camera is used only to read the lock’s onboarding QR code.">
        <AppButton variant="primaryLarge" title="Allow camera" onPress={() => { void requestPermission(); }} />
      </SetupScreen>
    );
  }

  return (
    <SetupScreen step={3} title="Scan the lock" subtitle="Point the camera at the QR code on the lock.">
      <View style={styles.frame}>
        <camera.CameraView
          style={styles.camera}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => { void onBarcode(data); }}
        />
        <View pointerEvents="none" style={styles.reticle} />
      </View>
    </SetupScreen>
  );
}

const styles = StyleSheet.create({
  frame: { height: 320, borderRadius: 24, overflow: 'hidden', backgroundColor: '#0F172A' },
  camera: { flex: 1 },
  reticle: {
    position: 'absolute',
    left: 48,
    right: 48,
    top: 48,
    bottom: 48,
    borderWidth: 3,
    borderColor: colors.primary.base,
    borderRadius: 20,
  },
});
