import { useCallback, useState } from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Clock, LogOut, Mail, RefreshCw, ShieldAlert } from 'lucide-react-native';
import { useAuth } from '../../context/AuthContext';
import { showAlert } from '../../lib/confirmDialog';
import { C, R, S, T } from '../../lib/theme';

export function DeliveryPendingScreen({ status, onRefresh }: { status: string; onRefresh: () => Promise<void> }) {
  const { signOut } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  const isSuspended = status === 'suspended' || status === 'rejected';

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  const handleSupport = () => {
    Linking.openURL('mailto:info.fabzone1@gmail.com?subject=Delivery%20Partner%20Account%20Support').catch(() => {
      showAlert('Support', 'Please email info.fabzone1@gmail.com for delivery account assistance.');
    });
  };

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={[styles.iconCircle, isSuspended && styles.iconSuspended]}>
          {isSuspended ? (
            <ShieldAlert size={36} color="#dc2626" />
          ) : (
            <Clock size={36} color={C.rose} />
          )}
        </View>
        <Text style={T.h2}>
          {isSuspended ? 'Account Not Active' : 'Approval Pending'}
        </Text>
        <Text style={styles.body}>
          {isSuspended
            ? 'Your delivery partner account is currently suspended or rejected. Please contact platform support for details.'
            : 'Your delivery partner registration is waiting for administrator approval. You will gain access to assignments once approved.'}
        </Text>

        <TouchableOpacity style={styles.primaryBtn} onPress={handleRefresh} disabled={refreshing}>
          <RefreshCw size={16} color="#fff" />
          <Text style={styles.primaryText}>{refreshing ? 'Checking...' : 'Refresh Status'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.secondaryBtn} onPress={handleSupport}>
          <Mail size={16} color={C.text} />
          <Text style={styles.secondaryText}>Contact Support</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.logoutBtn} onPress={() => void signOut()}>
          <LogOut size={16} color="#dc2626" />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.surface, justifyContent: 'center', padding: S.lg },
  card: { backgroundColor: '#fff', borderRadius: R.xl, padding: S.xl, alignItems: 'center', borderWidth: 1, borderColor: C.border, gap: S.md },
  iconCircle: { width: 72, height: 72, borderRadius: 36, backgroundColor: C.card2, alignItems: 'center', justifyContent: 'center' },
  iconSuspended: { backgroundColor: '#fef2f2' },
  body: { ...T.bodySmall, color: C.muted, textAlign: 'center', lineHeight: 20 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.rose, paddingVertical: 12, paddingHorizontal: 24, borderRadius: R.md, width: '100%' },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  secondaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: C.border, paddingVertical: 12, paddingHorizontal: 24, borderRadius: R.md, width: '100%' },
  secondaryText: { color: C.text, fontWeight: '600', fontSize: 14 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, padding: 8 },
  logoutText: { color: '#dc2626', fontWeight: '600', fontSize: 14 },
});
