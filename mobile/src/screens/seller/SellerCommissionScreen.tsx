import { useCallback, useEffect, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Percent, Calculator, ShieldCheck, CheckCircle2, TrendingUp, AlertCircle } from 'lucide-react-native';
import { fetchActiveCommissionSetting } from '../../lib/api/seller';
import { C, S, R, T } from '../../lib/theme';

export function SellerCommissionScreen() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [percent, setPercent] = useState<number>(5);
  const [mode, setMode] = useState<'flat' | 'tiered'>('flat');
  const [slabs, setSlabs] = useState<Array<{ id: string; min_price: number; max_price: number | null; percent: number }>>([]);
  
  // Interactive Calculator State
  const [testAmount, setTestAmount] = useState<string>('1000');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchActiveCommissionSetting();
      setPercent(data.commissionPercent);
      setMode(data.mode);
      setSlabs(data.slabs);
    } catch (err) {
      setError((err as Error).message || 'Unable to load live commission rates. Pull to retry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Dynamic Calculator calculations (strictly matches backend: min <= unitPrice < max)
  const numericAmount = Math.max(0, parseFloat(testAmount) || 0);

  let calculatedRate = percent;
  if (mode === 'tiered' && slabs.length > 0) {
    const matched = slabs.find(
      (s) => numericAmount >= s.min_price && (s.max_price === null || numericAmount < s.max_price)
    );
    if (matched) {
      calculatedRate = matched.percent;
    }
  }

  const platformFee = Math.round(((numericAmount * calculatedRate) / 100) * 100) / 100;
  const sellerPayout = Math.max(0, Math.round((numericAmount - platformFee) * 100) / 100);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.scroll}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.rose} />}
    >
      {/* Header Banner */}
      <View style={styles.header}>
        <View style={styles.badgeRow}>
          <View style={styles.badge}>
            <Percent size={14} color={C.rose} strokeWidth={2.5} />
            <Text style={styles.badgeText}>Real-Time Marketplace Fee</Text>
          </View>
        </View>
        <Text style={T.h2}>Platform Commission</Text>
        <Text style={[T.bodySmall, { color: C.muted, marginTop: 4 }]}>
          Transparent breakdown of what the platform charges on each sale.
        </Text>
      </View>

      {error && (
        <View style={{ backgroundColor: '#fef2f2', borderColor: '#fecaca', borderWidth: 1, borderRadius: R.md, padding: S.md, marginBottom: S.md, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AlertCircle size={18} color="#dc2626" />
          <Text style={{ color: '#991b1b', fontSize: 13, fontWeight: '600', flex: 1 }}>{error}</Text>
        </View>
      )}

      {/* Main Rate Highlight Card */}
      <View style={styles.mainRateCard}>
        <View style={styles.rateRow}>
          <View>
            <Text style={styles.rateSub}>ACTIVE FEE RATE</Text>
            <Text style={styles.rateValue}>
              {mode === 'flat' ? `${percent}%` : 'Tiered Slabs'}
            </Text>
            <Text style={styles.rateNote}>
              {mode === 'flat'
                ? 'Flat percentage deducted on each successful order'
                : 'Fee automatically scales depending on product order value'}
            </Text>
          </View>
          <View style={styles.iconCircle}>
            <TrendingUp size={28} color="#fff" strokeWidth={2.5} />
          </View>
        </View>

        {mode === 'tiered' && slabs.length > 0 && (
          <View style={styles.slabsContainer}>
            <Text style={styles.slabsTitle}>TIERED SLAB BREAKDOWN:</Text>
            {slabs.map((slab) => (
              <View key={slab.id} style={styles.slabRow}>
                <Text style={styles.slabRange}>
                  ₹{slab.min_price} {slab.max_price ? `to ₹${slab.max_price}` : '& Above'}
                </Text>
                <Text style={styles.slabPercent}>{slab.percent}% fee</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Interactive Earnings Calculator */}
      <View style={styles.calculatorCard}>
        <View style={styles.calcHeader}>
          <Calculator size={20} color={C.rose} strokeWidth={2} />
          <Text style={styles.cardTitle}>Earnings Calculator</Text>
        </View>
        <Text style={[T.caption, { color: C.muted, marginBottom: S.md }]}>
          Type any product price below to see your exact net bank payout.
        </Text>

        <View style={styles.inputBox}>
          <Text style={styles.currencySymbol}>₹</Text>
          <TextInput
            style={styles.calcInput}
            keyboardType="numeric"
            value={testAmount}
            onChangeText={setTestAmount}
            placeholder="1000"
            placeholderTextColor={C.muted}
          />
        </View>

        {/* Calculation Breakdown Table */}
        <View style={styles.breakdownBox}>
          <View style={styles.breakdownRow}>
            <Text style={styles.breakdownLabel}>Product Sale Price</Text>
            <Text style={styles.breakdownValue}>₹{numericAmount.toLocaleString('en-IN')}</Text>
          </View>
          <View style={styles.breakdownRow}>
            <Text style={styles.breakdownLabel}>Platform Fee ({calculatedRate}%)</Text>
            <Text style={[styles.breakdownValue, { color: C.error }]}>-₹{platformFee.toLocaleString('en-IN')}</Text>
          </View>
          <View style={[styles.breakdownRow, styles.totalRow]}>
            <Text style={styles.totalLabel}>Your Net Bank Payout</Text>
            <Text style={styles.totalValue}>₹{sellerPayout.toLocaleString('en-IN')}</Text>
          </View>
        </View>
      </View>

      {/* Transparency Guarantee & Payout Terms */}
      <View style={styles.termsCard}>
        <View style={styles.termsRow}>
          <ShieldCheck size={20} color={C.success} strokeWidth={2} />
          <Text style={styles.termsHeading}>Direct & Truthful Payouts</Text>
        </View>
        <View style={styles.termItem}>
          <CheckCircle2 size={15} color={C.success} style={{ marginTop: 2 }} />
          <Text style={styles.termText}>
            Payouts are transferred directly to your verified bank account by the admin.
          </Text>
        </View>
        <View style={styles.termItem}>
          <CheckCircle2 size={15} color={C.success} style={{ marginTop: 2 }} />
          <Text style={styles.termText}>
            Zero hidden deductions. What you see on this rates screen is exactly what gets deducted.
          </Text>
        </View>
        <View style={styles.termItem}>
          <CheckCircle2 size={15} color={C.success} style={{ marginTop: 2 }} />
          <Text style={styles.termText}>
            Track past payment receipts and settled amounts anytime under Dashboard ➔ Payouts.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.card0 },
  scroll: { padding: S.lg, paddingBottom: 60, gap: S.md },
  header: { marginBottom: S.xs },
  badgeRow: { flexDirection: 'row', marginBottom: S.xs },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FDE8EC',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#F5A5B0',
  },
  badgeText: { fontSize: 11, fontWeight: '700', color: C.rose, letterSpacing: 0.5 },
  mainRateCard: {
    backgroundColor: '#1e293b',
    borderRadius: R.xl,
    padding: S.lg,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
  },
  rateRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rateSub: { fontSize: 11, fontWeight: '800', color: '#94a3b8', letterSpacing: 1 },
  rateValue: { fontSize: 36, fontWeight: '900', color: '#ffffff', marginVertical: 4 },
  rateNote: { fontSize: 12, color: '#cbd5e1', maxWidth: '80%' },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: C.rose,
    justifyContent: 'center',
    alignItems: 'center',
  },
  slabsContainer: {
    marginTop: S.md,
    paddingTop: S.md,
    borderTopWidth: 1,
    borderTopColor: '#334155',
    gap: 6,
  },
  slabsTitle: { fontSize: 11, fontWeight: '700', color: '#94a3b8', letterSpacing: 0.5 },
  slabRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  slabRange: { fontSize: 12, color: '#e2e8f0' },
  slabPercent: { fontSize: 12, fontWeight: '700', color: '#38bdf8' },
  calculatorCard: {
    backgroundColor: C.white,
    borderRadius: R.xl,
    padding: S.lg,
    borderWidth: 1,
    borderColor: C.border,
  },
  calcHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  cardTitle: { fontSize: 17, fontWeight: '800', color: C.text },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderWidth: 1.5,
    borderColor: C.border,
    borderRadius: R.lg,
    paddingHorizontal: S.md,
    marginBottom: S.md,
  },
  currencySymbol: { fontSize: 20, fontWeight: '800', color: C.text, marginRight: 6 },
  calcInput: {
    flex: 1,
    fontSize: 20,
    fontWeight: '800',
    color: C.text,
    paddingVertical: S.sm,
  },
  breakdownBox: {
    backgroundColor: C.card0,
    borderRadius: R.lg,
    padding: S.md,
    gap: 8,
  },
  breakdownRow: { flexDirection: 'row', justifyContent: 'space-between' },
  breakdownLabel: { fontSize: 13, color: C.muted },
  breakdownValue: { fontSize: 14, fontWeight: '700', color: C.text },
  totalRow: {
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingTop: 8,
    marginTop: 2,
  },
  totalLabel: { fontSize: 14, fontWeight: '800', color: C.text },
  totalValue: { fontSize: 18, fontWeight: '900', color: C.success },
  termsCard: {
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: R.xl,
    padding: S.lg,
    gap: 8,
  },
  termsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  termsHeading: { fontSize: 15, fontWeight: '800', color: '#166534' },
  termItem: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  termText: { flex: 1, fontSize: 12, color: '#14532d', lineHeight: 17 },
});

