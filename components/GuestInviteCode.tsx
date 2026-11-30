import { AppButton, Typography } from '@/design-system';
import { colors } from '@/design-system/colors/colors';
import OTPInputField from '@/design-system/inputs/OTPInputField';
import { claimGuestInvite } from '@/src/guest/remote';
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

interface GuestInviteCodeProps {
  deviceId: string;
  onAccepted: () => void;
  onUnavailable?: () => void;
}

/** Four-digit accept for a logged-in account. This does not call verify-otp. */
export default function GuestInviteCode({ deviceId, onAccepted, onUnavailable }: GuestInviteCodeProps) {
  const [digits, setDigits] = useState(['', '', '', '']);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const code = digits.join('');

  const submit = async (otp = code) => {
    if (!/^\d{4}$/.test(otp) || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await claimGuestInvite(deviceId, otp);
      if (result.ok) {
        onAccepted();
        return;
      }
      setMessage(result.message);
      if (result.status === 404) onUnavailable?.();
    } catch {
      setMessage('Unable to accept this invitation.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <OTPInputField
        length={4}
        value={digits}
        onChange={setDigits}
        disabled={busy}
        error={!!message}
        statusText={message}
        onComplete={submit}
      />
      <AppButton
        variant="primaryMedium"
        title={busy ? 'Accepting…' : 'Accept'}
        disabled={code.length !== 4 || busy}
        onPress={() => { void submit(); }}
        accessibilityLabel="Accept invitation"
      />
      <Typography variant="caption" color={colors.disabled} style={styles.note}>
        The code lasts 5 minutes. An expired code needs a new invitation from the owner.
      </Typography>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  note: { textAlign: 'center' },
});
