import { useCallback, useEffect, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { BuyerStack } from './BuyerStack';
import { SellerTabs } from './SellerTabs';
import { DeliveryStack } from './DeliveryStack';
import { SellerRegistrationScreen } from '../screens/seller/SellerRegistrationScreen';
import { SellerPendingScreen } from '../screens/seller/SellerPendingScreen';
import { SellerSuspendedScreen } from '../screens/seller/SellerSuspendedScreen';
import { DeliveryPendingScreen } from '../screens/delivery/DeliveryPendingScreen';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { C, R, S } from '../lib/theme';

function LoadingScreen() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator size="large" color={C.rose} />
    </View>
  );
}

function DeliveryGate() {
  const { session } = useAuth();
  const [status, setStatus] = useState<string | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadDeliveryStatus = useCallback(async () => {
    if (!session?.user?.id) {
      setStatus(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data } = await supabase
        .from('delivery_accounts')
        .select('account_status, is_blocked')
        .eq('profile_id', session.user.id)
        .maybeSingle();
      setStatus(data?.account_status ?? 'pending');
      setIsBlocked(Boolean(data?.is_blocked));
    } catch {
      setStatus('pending');
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id]);

  useEffect(() => {
    void loadDeliveryStatus();
  }, [loadDeliveryStatus]);

  if (loading) {
    return <LoadingScreen />;
  }

  if (isBlocked || status !== 'approved') {
    return <DeliveryPendingScreen status={isBlocked ? 'suspended' : (status ?? 'pending')} onRefresh={loadDeliveryStatus} />;
  }

  return <DeliveryStack />;
}

export function RootNavigator() {
  const { loading, profileLoading, session, profile, sellerProfile, activeRole, refreshProfile, signOut } = useAuth();

  if (loading || profileLoading) {
    return <LoadingScreen />;
  }

  function Navigator() {
    if (!session) {
      return <BuyerStack />;
    }
    // Never trap users on an infinite spinner if profile loading failed
    if (!profile) {
      return (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, gap: S.md }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: C.text }}>Unable to load your profile</Text>
          <Text style={{ fontSize: 13, color: C.muted, textAlign: 'center' }}>
            Please check your internet connection and retry.
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: C.rose, paddingVertical: 12, paddingHorizontal: 24, borderRadius: R.md }}
            onPress={() => void refreshProfile()}
          >
            <Text style={{ color: '#fff', fontWeight: '700' }}>Retry</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => void signOut()} style={{ padding: 8 }}>
            <Text style={{ color: C.muted, fontWeight: '600' }}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const effectiveRole = activeRole ?? profile.role;

    switch (effectiveRole) {
      case 'seller':
        if (!sellerProfile) {
          return <SellerRegistrationScreen />;
        }
        if (sellerProfile.status === 'pending') {
          return <SellerPendingScreen />;
        }
        if (sellerProfile.status === 'suspended' || sellerProfile.status === 'rejected') {
          return <SellerSuspendedScreen reason={sellerProfile.rejected_reason} />;
        }
        return <SellerTabs />;
      case 'delivery':
        return <DeliveryGate />;
      case 'admin':
      case 'buyer':
      default:
        return <BuyerStack />;
    }
  }

  return (
    <NavigationContainer>
      <Navigator />
    </NavigationContainer>
  );
}
