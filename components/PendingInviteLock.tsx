import GuestInviteCode from '@/components/GuestInviteCode';
import LockCard from '@/components/LockCard';
import { Typography } from '@/design-system';
import { colors } from '@/design-system/colors/colors';
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

interface PendingInviteLockProps {
  deviceId: string;
  name: string;
  location: string;
  onAccepted: () => void;
  onUnavailable?: () => void;
}

/** A lock card that opens the invitation code in place. Bluetooth is not started. */
export default function PendingInviteLock({ deviceId, name, location, onAccepted, onUnavailable }: PendingInviteLockProps) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.wrap}>
      <LockCard
        name={name}
        location={location}
        role="guest"
        badge="Invite"
        connectionLabel={open ? 'Enter the code' : 'Code sent to your email'}
        onPress={() => setOpen(value => !value)}
      />
      {open && (
        <View style={styles.panel}>
          <Typography variant="body" style={styles.title}>Enter the 4-digit code from your email.</Typography>
          <GuestInviteCode deviceId={deviceId} onAccepted={onAccepted} onUnavailable={onUnavailable} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  panel: { gap: 12, padding: 16, borderRadius: 20, backgroundColor: colors.surface },
  title: { fontWeight: '600', textAlign: 'center' },
});
