import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Modal,
  Image,
  Linking,
  ScrollView,
} from 'react-native';
import { openRazorpayCheckout } from '../../lib/razorpay';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Lock, RotateCcw, QrCode, CheckCircle2, Copy, X, Smartphone, Check } from 'lucide-react-native';
import { fetchAddresses, fetchCart, createOrder, createRazorpayOrder, upsertAddress, fetchPaymentConfig } from '../../lib/api/buyer';
import { getVariantUnitPrice, isValidUtr, normalizeUtr } from '../../lib/pricing';
import { showAlert } from '../../lib/confirmDialog';
import type { Address, CartItemWithProduct } from '../../lib/types';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useToast } from '../../context/ToastContext';
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder';
import type { BuyerStackParamList } from '../../navigation/BuyerStack';
import { C, S, R, BTN, INPUT, T } from '../../lib/theme';

export function CheckoutScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<BuyerStackParamList>>();
  const { session } = useAuth();
  const { refresh } = useCart();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selected, setSelected] = useState<Address | null>(null);
  const [cartItems, setCartItems] = useState<CartItemWithProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'online'>('online');

  const [paymentConfig, setPaymentConfig] = useState<{
    activeGatewayMode: 'razorpay' | 'phonepe' | 'paytm' | 'upi_qr';
    isGatewayOperational?: boolean;
    isGatewaySupported?: boolean;
    adminUpiId: string;
    adminUpiName: string;
    adminQrImageUrl: string;
    razorpayKeyId: string;
  } | null>(null);
  const [showUpiModal, setShowUpiModal] = useState(false);
  const [utrNumber, setUtrNumber] = useState('');
  const [copiedUpi, setCopiedUpi] = useState(false);

  const [showAddForm, setShowAddForm] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const [inlineConsent, setInlineConsent] = useState(false);
  const [addressForm, setAddressForm] = useState({
    recipient_name: '',
    phone: '',
    line1: '',
    city: '',
    state: '',
    postal_code: '',
    label: 'Home',
  });

  useEffect(() => {
    async function load() {
      if (!session?.user) return;
      setLoading(true);
      try {
        const [addr, cart, pConfig] = await Promise.all([
          fetchAddresses(session.user.id),
          fetchCart(session.user.id),
          fetchPaymentConfig(),
        ]);
        const list = addr ?? [];
        setAddresses(list);
        setSelected(list.find((a) => a.is_default) ?? list[0] ?? null);
        if (list.length === 0) {
          setShowAddForm(true);
        }
        setCartItems(cart ?? []);
        setPaymentConfig(pConfig);
      } catch (error) {
        console.warn('Checkout load failed', error);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [session?.user]);

  async function handleSaveInlineAddress() {
    if (!session?.user) return;
    if (!addressForm.recipient_name || !addressForm.phone || !addressForm.line1 || !addressForm.city || !addressForm.state || !addressForm.postal_code) {
      Alert.alert('Missing fields', 'Please fill in recipient name, phone, address line, city, state, and postal code.');
      return;
    }
    if (!inlineConsent) {
      Alert.alert('Consent required', 'You must consent to storing this shipping address for order delivery.');
      return;
    }
    setSavingAddress(true);
    try {
      const created = await upsertAddress(session.user.id, {
        ...addressForm,
        is_default: addresses.length === 0,
      });
      const updated = [...addresses, created];
      setAddresses(updated);
      setSelected(created);
      setShowAddForm(false);
      setInlineConsent(false);
      setAddressForm({ recipient_name: '', phone: '', line1: '', city: '', state: '', postal_code: '', label: 'Home' });
      showToast('Shipping address saved!', 'success');
    } catch (err: any) {
      Alert.alert('Save failed', err.message || 'Could not save address.');
    } finally {
      setSavingAddress(false);
    }
  }

  const subtotal = cartItems.reduce(
    (acc, item) =>
      acc +
      getVariantUnitPrice(item.product_variant?.price_override, item.product_variant?.product?.price) *
        item.quantity,
    0
  );

  function handleCopyUpiId() {
    const upiId = paymentConfig?.adminUpiId?.trim();
    if (!upiId) return;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(upiId);
    }
    setCopiedUpi(true);
    showToast('UPI ID copied', 'info');
    setTimeout(() => setCopiedUpi(false), 2000);
  }

  function handleOpenUpiApp() {
    const upiId = paymentConfig?.adminUpiId?.trim();
    if (!upiId) {
      showAlert('UPI Unavailable', 'Store UPI ID is not configured yet. Please choose Cash on Delivery or contact support.');
      return;
    }
    const upiName = paymentConfig?.adminUpiName || 'FabZone';
    const upiUrl = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(upiName)}&am=${total.toFixed(2)}&cu=INR&tn=${encodeURIComponent('FabZone Order')}`;

    Linking.openURL(upiUrl).catch(() => {
      showAlert(
        'UPI App Not Found',
        'Could not automatically open a UPI app. Please scan the standee QR code or pay using the UPI ID shown below.'
      );
    });
  }

  async function handleConfirmUpiOrder() {
    if (!selected || placing) return;
    if (!isValidUtr(utrNumber)) {
      showAlert('Valid UTR Required', 'Please enter the exact 12-character alphanumeric UPI / UTR reference number from your payment receipt.');
      return;
    }

    setPlacing(true);
    try {
      const confirmation = await createOrder({
        address_id: selected.id,
        paymentMethod: 'upi_qr',
        buyer_id: session?.user.id,
        utr_number: normalizeUtr(utrNumber),
      });

      setShowUpiModal(false);
      setUtrNumber('');
      await refresh();
      showToast('Payment submitted! Order placed successfully.', 'success');

      if (confirmation.order_ids && confirmation.order_ids.length > 1) {
        if (Platform.OS === 'web') {
          if (typeof window !== 'undefined') {
            window.alert(`Your cart had items from ${confirmation.order_ids.length} different sellers, so it was split into ${confirmation.order_ids.length} separate orders for shipping.`);
          }
          navigation.replace('OrderDetail', { orderId: confirmation.order_ids[0] });
        } else {
          Alert.alert(
            'Order placed',
            `Your cart had items from ${confirmation.order_ids.length} different sellers, so it was split into ${confirmation.order_ids.length} separate orders for shipping. You can view each one from Order History.`,
            [{ text: 'View First Order', onPress: () => navigation.replace('OrderDetail', { orderId: confirmation.order_ids[0] }) }],
          );
        }
      } else {
        navigation.replace('OrderDetail', { orderId: confirmation.order_id });
      }
    } catch (error: any) {
      Alert.alert('Checkout failed', error?.message || 'Could not verify UPI order.');
    } finally {
      setPlacing(false);
    }
  }

  async function handlePlaceOrder() {
    if (placing) return;
    if (cartItems.length === 0) {
      showAlert('Empty cart', 'Add at least one product before placing an order.');
      return;
    }
    if (!selected) {
      showAlert('Select address', 'Choose or add a delivery address to continue.');
      return;
    }

    if (paymentMethod === 'online') {
      const mode = paymentConfig?.activeGatewayMode;
      // Never silently redirect unimplemented gateways to Razorpay!
      if (mode === 'phonepe' || mode === 'paytm') {
        showAlert(
          'Gateway Temporarily Unavailable',
          `${mode === 'phonepe' ? 'PhonePe' : 'Paytm'} online checkout is not yet active. Please choose Cash on Delivery or contact support.`
        );
        return;
      }
      if (mode === 'upi_qr') {
        if (!paymentConfig?.adminUpiId?.trim() && !paymentConfig?.adminQrImageUrl?.trim()) {
          showAlert('UPI Not Configured', 'Store UPI payment details are missing. Please choose Cash on Delivery or contact support.');
          return;
        }
        setShowUpiModal(true);
        return;
      }
    }

    setPlacing(true);
    try {
      let confirmation;
      if (paymentMethod === 'cod') {
        confirmation = await createOrder({
          address_id: selected.id,
          paymentMethod: 'cod',
          buyer_id: session?.user.id,
        });
      } else {
        const intent = await createRazorpayOrder(selected.id, session?.user.id);
        const razorpayKey = paymentConfig?.razorpayKeyId || process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID || '';

        const payment = await openRazorpayCheckout({
          key: razorpayKey,
          amount: intent.amount,
          currency: intent.currency,
          name: 'FabZone',
          description: 'Secure payment',
          order_id: intent.order_id,
          prefill: {
            name: intent.prefill?.name ?? selected.recipient_name,
            email: intent.prefill?.email ?? undefined,
            contact: intent.prefill?.contact ?? selected.phone,
          },
          theme: { color: '#111827' },
        });

        confirmation = await createOrder({
          address_id: selected.id,
          razorpay_order_id: payment.razorpay_order_id,
          razorpay_payment_id: payment.razorpay_payment_id,
          razorpay_signature: payment.razorpay_signature,
          paymentMethod: 'online',
          buyer_id: session?.user.id,
        });
      }

      await refresh();
      showToast('Order placed successfully!', 'success');

      if (confirmation.order_ids && confirmation.order_ids.length > 1) {
        if (Platform.OS === 'web') {
          if (typeof window !== 'undefined') {
            window.alert(`Your cart had items from ${confirmation.order_ids.length} different sellers, so it was split into ${confirmation.order_ids.length} separate orders for shipping.`);
          }
          navigation.replace('OrderDetail', { orderId: confirmation.order_ids[0] });
        } else {
          Alert.alert(
            'Order placed',
            `Your cart had items from ${confirmation.order_ids.length} different sellers, so it was split into ${confirmation.order_ids.length} separate orders for shipping. You can view each one from Order History.`,
            [{ text: 'View First Order', onPress: () => navigation.replace('OrderDetail', { orderId: confirmation.order_ids[0] }) }],
          );
        }
      } else {
        navigation.replace('OrderDetail', { orderId: confirmation.order_id });
      }
    } catch (error: any) {
      const description = error?.description;
      const message = error?.message || 'Something went wrong.';

      if (description) {
        Alert.alert('Payment cancelled', description);
      } else if (message.includes('Network request failed') || message.includes('fetch')) {
        Alert.alert('Connection Error', 'Unable to connect. Please check your internet connection and API configuration and try again.');
      } else {
        Alert.alert('Checkout failed', message);
      }
    } finally {
      setPlacing(false);
    }
  }

  if (!session?.user) {
    return (
      <ScreenPlaceholder
        title="Sign In Required"
        subtitle="Please sign in or create an account to proceed to checkout."
        footer={
          <TouchableOpacity
            style={{ marginTop: 16, backgroundColor: C.rose, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 }}
            onPress={() => navigation.navigate('Login')}
            activeOpacity={0.8}
          >
            <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>Sign In / Sign Up</Text>
          </TouchableOpacity>
        }
      />
    );
  }

  const delivery = 0;
  const total = subtotal + delivery;

  if (loading) {
    return <ScreenPlaceholder title="Checkout" subtitle="Loading your addresses and cart..." />;
  }

  return (
    <View style={styles.container}>
      <FlatList
        data={addresses}
        keyExtractor={(item) => item.id}
        extraData={selected?.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View style={{ marginBottom: S.md }}>
            <View style={styles.headerRow}>
              <Text style={styles.sectionTitle}>Delivery Address</Text>
              {!showAddForm && (
                <TouchableOpacity onPress={() => setShowAddForm(true)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.addBtnText}>+ Add New</Text>
                </TouchableOpacity>
              )}
            </View>

            {showAddForm ? (
              <View style={styles.inlineFormCard}>
                <Text style={[T.h4, { marginBottom: S.sm }]}>New Delivery Address</Text>

                <TextInput
                  style={[INPUT.base, { marginBottom: S.xs }]}
                  placeholder="Recipient Full Name *"
                  placeholderTextColor={C.muted}
                  value={addressForm.recipient_name}
                  onChangeText={(val) => setAddressForm((f) => ({ ...f, recipient_name: val }))}
                />

                <TextInput
                  style={[INPUT.base, { marginBottom: S.xs }]}
                  placeholder="Phone Number *"
                  placeholderTextColor={C.muted}
                  keyboardType="phone-pad"
                  value={addressForm.phone}
                  onChangeText={(val) => setAddressForm((f) => ({ ...f, phone: val }))}
                />

                <TextInput
                  style={[INPUT.base, { marginBottom: S.xs }]}
                  placeholder="Flat / Building / Street Address *"
                  placeholderTextColor={C.muted}
                  value={addressForm.line1}
                  onChangeText={(val) => setAddressForm((f) => ({ ...f, line1: val }))}
                />

                <View style={{ flexDirection: 'row', gap: S.sm, marginBottom: S.xs }}>
                  <TextInput
                    style={[INPUT.base, { flex: 1 }]}
                    placeholder="City *"
                    placeholderTextColor={C.muted}
                    value={addressForm.city}
                    onChangeText={(val) => setAddressForm((f) => ({ ...f, city: val }))}
                  />
                  <TextInput
                    style={[INPUT.base, { flex: 1 }]}
                    placeholder="State *"
                    placeholderTextColor={C.muted}
                    value={addressForm.state}
                    onChangeText={(val) => setAddressForm((f) => ({ ...f, state: val }))}
                  />
                </View>

                <TextInput
                  style={[INPUT.base, { marginBottom: S.md }]}
                  placeholder="Postal Code / PIN *"
                  placeholderTextColor={C.muted}
                  keyboardType="number-pad"
                  value={addressForm.postal_code}
                  onChangeText={(val) => setAddressForm((f) => ({ ...f, postal_code: val }))}
                />

                <TouchableOpacity
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: S.sm, paddingHorizontal: 2 }}
                  onPress={() => setInlineConsent(!inlineConsent)}
                  activeOpacity={0.8}
                >
                  <View style={{
                    width: 20,
                    height: 20,
                    borderRadius: R.sm,
                    borderWidth: 2,
                    borderColor: inlineConsent ? C.rose : C.border,
                    backgroundColor: inlineConsent ? C.rose : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                    {inlineConsent && <Text style={{ color: '#fff', fontSize: 12, fontWeight: '900' }}>✓</Text>}
                  </View>
                  <Text style={{ flex: 1, ...T.bodySmall, color: C.text2 }}>
                    I consent to storing this shipping address for order delivery.
                  </Text>
                </TouchableOpacity>

                <View style={{ flexDirection: 'row', gap: S.sm }}>
                  {addresses.length > 0 && (
                    <TouchableOpacity style={[BTN.secondary, { flex: 1 }]} onPress={() => { setShowAddForm(false); setInlineConsent(false); }}>
                      <Text style={BTN.secondaryText}>Cancel</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[BTN.primary, { flex: 1 }, (savingAddress || !inlineConsent) && BTN.disabled]}
                    onPress={handleSaveInlineAddress}
                    disabled={savingAddress || !inlineConsent}
                  >
                    {savingAddress ? <ActivityIndicator color="#fff" /> : <Text style={BTN.primaryText}>Save & Deliver Here</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const isActive = selected?.id === item.id;
          return (
            <TouchableOpacity
              style={[styles.addressCard, isActive && styles.addressCardActive]}
              onPress={() => setSelected(item)}
              activeOpacity={0.8}
            >
              <View style={styles.addressRadioRow}>
                <View style={[styles.radioOuter, isActive && styles.radioOuterActive]}>
                  {isActive && <View style={styles.radioInner} />}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.addressName}>{item.recipient_name}</Text>
                  <Text style={styles.addressLine}>{item.line1}</Text>
                  <Text style={styles.addressLine}>{item.city}, {item.state} {item.postal_code}</Text>
                  <Text style={styles.addressPhone}>{item.phone}</Text>
                </View>
              </View>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          !showAddForm ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyText}>No saved addresses found.</Text>
              <TouchableOpacity style={[BTN.primary, { marginTop: S.sm }]} onPress={() => setShowAddForm(true)}>
                <Text style={BTN.primaryText}>+ Add Delivery Address</Text>
              </TouchableOpacity>
            </View>
          ) : null
        }
        ListFooterComponent={
          cartItems.length > 0 ? (
            <View style={styles.itemsSection}>
              <Text style={[styles.sectionTitle, { marginTop: S.md, marginBottom: S.sm }]}>Order Items</Text>
              {cartItems.map((item) => {
                const prod = item.product_variant?.product;
                const variant = item.product_variant;
                const sellerName = (prod as any)?.seller?.business_name || 'Official Merchant';
                
                return (
                  <View key={item.id} style={styles.itemCard}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.itemName} numberOfLines={2}>{prod?.name}</Text>
                      {variant?.color || variant?.size ? (
                        <Text style={styles.itemMeta}>
                          {variant?.size ? `Size: ${variant.size}` : ''}
                          {variant?.size && variant?.color ? ' | ' : ''}
                          {variant?.color ? `Color: ${variant.color}` : ''}
                        </Text>
                      ) : null}
                      <Text style={styles.itemSeller}>Seller: {sellerName}</Text>
                      <Text style={styles.itemTimeframe}>Estimated delivery: 3-5 business days</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', justifyContent: 'center', minWidth: 70 }}>
                      <Text style={styles.itemPrice}>
                        ₹{(getVariantUnitPrice(variant?.price_override, prod?.price) * item.quantity).toFixed(0)}
                      </Text>
                      <Text style={styles.itemQty}>Qty: {item.quantity}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null
        }
      />

      <View style={[styles.summary, { paddingBottom: Math.max(insets.bottom, S.lg) }]}>
        <Text style={{ fontSize: 12, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: S.xs }}>Payment Method</Text>
        <View style={{ flexDirection: 'row', gap: S.sm, marginBottom: S.sm }}>
          <TouchableOpacity
            style={[{ flex: 1, paddingVertical: 12, borderRadius: R.md, borderWidth: 1, alignItems: 'center', borderColor: '#E5E7EB', backgroundColor: '#FFF' }, paymentMethod === 'online' && { borderColor: C.rose, backgroundColor: C.card2 }]}
            onPress={() => setPaymentMethod('online')}
            activeOpacity={0.8}
          >
            <Text style={[{ fontSize: 13, fontWeight: '600', color: '#4B5563' }, paymentMethod === 'online' && { color: C.rose, fontWeight: '700' }]}>
              {paymentConfig?.activeGatewayMode === 'upi_qr' ? 'Direct UPI / QR' : 'Online Payment'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[{ flex: 1, paddingVertical: 12, borderRadius: R.md, borderWidth: 1, alignItems: 'center', borderColor: '#E5E7EB', backgroundColor: '#FFF' }, paymentMethod === 'cod' && { borderColor: C.rose, backgroundColor: C.card2 }]}
            onPress={() => setPaymentMethod('cod')}
            activeOpacity={0.8}
          >
            <Text style={[{ fontSize: 13, fontWeight: '600', color: '#4B5563' }, paymentMethod === 'cod' && { color: C.rose, fontWeight: '700' }]}>Cash on Delivery</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.summaryRow}><Text style={styles.summaryLabel}>Subtotal</Text><Text style={styles.summaryAmt}>₹{subtotal.toFixed(0)}</Text></View>
        <View style={styles.summaryRow}><Text style={styles.summaryLabel}>Delivery</Text><Text style={delivery === 0 ? styles.summaryFree : styles.summaryAmt}>{delivery === 0 ? 'FREE' : `₹${delivery}`}</Text></View>
        <View style={[styles.summaryRow, styles.summaryTotal]}><Text style={styles.totalLabel}>Total</Text><Text style={styles.totalAmt}>₹{total.toFixed(0)}</Text></View>
        <View style={styles.trustRow}>
          <View style={styles.trustItem}>
            <Lock size={12} color={C.muted} strokeWidth={2} />
            <Text style={styles.trustText}>
              {paymentMethod === 'cod' ? 'Secure Checkout' : paymentConfig?.activeGatewayMode === 'upi_qr' ? 'Direct 0% UPI Payment' : 'Secured by Razorpay'}
            </Text>
          </View>
          <View style={styles.trustItem}>
            <RotateCcw size={12} color={C.muted} strokeWidth={2} />
            <Text style={styles.trustText}>7-day returns</Text>
          </View>
        </View>
        <TouchableOpacity
          style={[styles.orderButton, (!selected || placing || cartItems.length === 0) && styles.orderButtonDisabled]}
          disabled={!selected || placing || cartItems.length === 0}
          onPress={handlePlaceOrder}
          activeOpacity={0.9}
        >
          {placing ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.orderText}>
              {paymentMethod === 'cod'
                ? `Place Order (COD) · ₹${total.toFixed(0)}`
                : paymentConfig?.activeGatewayMode === 'upi_qr'
                ? `Pay via UPI / QR · ₹${total.toFixed(0)}`
                : `Pay ₹${total.toFixed(0)} · Place Order`}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Direct UPI QR Payment Modal */}
      <Modal
        visible={showUpiModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowUpiModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <QrCode size={20} color={C.rose} />
                <Text style={T.h3}>Pay ₹{total.toFixed(0)} via UPI</Text>
              </View>
              <TouchableOpacity onPress={() => setShowUpiModal(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <X size={20} color={C.muted} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={{ padding: S.lg, gap: S.md }} showsVerticalScrollIndicator={false}>
              {/* 1-Tap UPI Intent on Mobile */}
              <TouchableOpacity
                style={styles.upiIntentBtn}
                onPress={handleOpenUpiApp}
                activeOpacity={0.8}
              >
                <Smartphone size={18} color="#fff" />
                <Text style={styles.upiIntentText}>Open UPI App (GPay / PhonePe / Paytm)</Text>
              </TouchableOpacity>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 2 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: C.border }} />
                <Text style={{ fontSize: 11, fontWeight: '700', color: C.muted, textTransform: 'uppercase' }}>Or Scan UPI QR</Text>
                <View style={{ flex: 1, height: 1, backgroundColor: C.border }} />
              </View>

              {/* QR Image (strictly uses uploaded admin QR — never leaks VPA/amount to 3rd-party qrserver!) */}
              <View style={styles.qrWrapper}>
                {paymentConfig?.adminQrImageUrl ? (
                  <Image
                    source={{ uri: paymentConfig.adminQrImageUrl }}
                    style={styles.qrImage}
                    resizeMode="contain"
                  />
                ) : (
                  <View style={[styles.qrImage, { alignItems: 'center', justifyContent: 'center', padding: 12 }]}>
                    <QrCode size={48} color={C.muted} />
                    <Text style={{ fontSize: 11, color: C.muted, textAlign: 'center', marginTop: 8 }}>
                      Use the UPI App button above or pay directly to the UPI ID below.
                    </Text>
                  </View>
                )}
                <Text style={styles.qrPayeeName}>{paymentConfig?.adminUpiName || 'FabZone Wholesalers'}</Text>
                
                {/* Selectable + Copyable UPI ID */}
                {paymentConfig?.adminUpiId ? (
                  <View style={styles.upiIdRow}>
                    <Text style={styles.upiIdLabel}>UPI ID:</Text>
                    <TextInput
                      value={paymentConfig.adminUpiId}
                      editable={false}
                      selectTextOnFocus
                      style={styles.upiIdInput}
                    />
                    <TouchableOpacity onPress={handleCopyUpiId} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      {copiedUpi ? <Check size={14} color="#059669" /> : <Copy size={14} color="#4338CA" />}
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>

              {/* UTR Input Section */}
              <View style={styles.utrSection}>
                <Text style={styles.utrTitle}>Step 2: Enter 12-Character UTR / Ref No.</Text>
                <Text style={styles.utrSubtitle}>
                  After completing payment in your UPI app, enter the 12-character alphanumeric transaction reference (UTR / Ref ID) from your payment receipt:
                </Text>
                <TextInput
                  style={[INPUT.base, { backgroundColor: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 1 }]}
                  placeholder="e.g. 429381920193"
                  placeholderTextColor={C.muted}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  value={utrNumber}
                  onChangeText={(v) => setUtrNumber(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))}
                  maxLength={12}
                />
              </View>

              <TouchableOpacity
                style={[styles.confirmUpiBtn, (!isValidUtr(utrNumber) || placing) && styles.orderButtonDisabled]}
                disabled={!isValidUtr(utrNumber) || placing}
                onPress={handleConfirmUpiOrder}
                activeOpacity={0.9}
              >
                {placing ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={16} color="#fff" />
                    <Text style={styles.orderText}>I Have Paid · Confirm Order</Text>
                  </View>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.white },
  listContent: { paddingHorizontal: S.lg, paddingTop: S.lg, paddingBottom: S.sm },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { ...T.h3 },
  addBtnText: { ...T.bodySmall, color: C.rose, fontWeight: '700' },
  inlineFormCard: { padding: S.md, borderRadius: R.lg, borderWidth: 1, borderColor: C.rose, backgroundColor: C.card0, marginTop: S.sm },
  addressCard: { padding: S.md, borderRadius: R.lg, marginBottom: S.sm, borderWidth: 1, borderColor: C.border, backgroundColor: C.white },
  addressCardActive: { borderColor: C.rose, backgroundColor: C.card2 },
  addressRadioRow: { flexDirection: 'row', gap: S.md, alignItems: 'flex-start' },
  radioOuter: { width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  radioOuterActive: { borderColor: C.rose },
  radioInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.rose },
  addressName: { ...T.h4, marginBottom: 2 },
  addressLine: { ...T.bodySmall, color: C.text3 },
  addressPhone: { ...T.caption, marginTop: 2 },
  emptyContainer: { alignItems: 'center', paddingVertical: S.xl },
  emptyText: { ...T.bodySmall, textAlign: 'center', color: C.muted },
  summary: { borderTopWidth: 1, borderColor: C.border, backgroundColor: C.white, padding: S.lg, gap: S.sm },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  summaryLabel: { ...T.bodySmall, color: C.muted },
  summaryAmt: { ...T.h4, color: C.text },
  summaryFree: { ...T.h4, color: C.success },
  summaryTotal: { paddingTop: S.sm, borderTopWidth: 1, borderColor: C.border, marginTop: S.xs },
  totalLabel: { ...T.h3 },
  totalAmt: { ...T.priceLg },
  trustRow: { flexDirection: 'row', justifyContent: 'center', gap: S.xl, paddingVertical: S.xs },
  trustItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trustText: { ...T.caption, color: C.muted },
  orderButton: { ...BTN.primary, marginTop: S.xs },
  orderButtonDisabled: { ...BTN.primary, ...BTN.disabled },
  orderText: { ...BTN.primaryText },
  itemsSection: { marginTop: S.md, borderTopWidth: 1, borderTopColor: C.border, paddingTop: S.md, gap: S.xs },
  itemCard: { flexDirection: 'row', justifyContent: 'space-between', padding: S.md, borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, marginBottom: S.xs },
  itemName: { ...T.h4, color: C.text },
  itemMeta: { ...T.caption, color: C.muted },
  itemSeller: { ...T.caption, color: C.rose, fontWeight: '700' },
  itemTimeframe: { fontSize: 11, color: C.success, fontWeight: '600' },
  itemPrice: { ...T.h4, color: C.text, fontWeight: '700' },
  itemQty: { ...T.caption, color: C.muted },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: S.md,
  },
  modalContainer: {
    backgroundColor: '#fff',
    borderRadius: R.xl,
    width: '100%',
    maxWidth: 420,
    maxHeight: '90%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: S.lg,
    paddingVertical: S.md,
    borderBottomWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  upiIntentBtn: {
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: R.md,
    gap: 8,
  },
  upiIntentText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  qrWrapper: {
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderRadius: R.lg,
    padding: S.md,
    borderWidth: 1,
    borderColor: C.border,
  },
  qrImage: {
    width: 170,
    height: 170,
    borderRadius: 8,
    backgroundColor: '#fff',
  },
  qrPayeeName: {
    ...T.h4,
    marginTop: S.xs,
    color: C.text,
  },
  upiIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  upiIdLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4338CA',
  },
  upiIdInput: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E1B4B',
    padding: 0,
  },
  utrSection: {
    backgroundColor: '#FFFBEB',
    borderRadius: R.lg,
    padding: S.md,
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 4,
  },
  utrTitle: {
    ...T.h4,
    color: '#92400E',
  },
  utrSubtitle: {
    fontSize: 11,
    color: '#B45309',
    lineHeight: 16,
    marginBottom: 4,
  },
  confirmUpiBtn: {
    ...BTN.primary,
    backgroundColor: '#1E1B4B',
  },
});

