import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  calculateCommission,
  calculateInclusiveGst,
  getVariantUnitPrice,
  isValidUtr,
  normalizeUtr,
  resolveCommissionRate,
} from '../lib/core/pricing.ts';
import {
  canTransitionOrderStatus,
  resolveOrderStatusAfterPaymentConfirmation,
  shouldCreateSellerPayout,
} from '../lib/core/stateMachine.ts';
import { generateDeliveryOtp, verifyDeliveryOtpHash } from '../lib/core/otp.ts';
import { detectMimeFromBytes, validateUpload } from '../lib/core/uploadValidator.ts';

test('getVariantUnitPrice prefers valid variant override over base price', () => {
  assert.equal(getVariantUnitPrice(799, 999), 799);
  assert.equal(getVariantUnitPrice(0, 999), 0);
  assert.equal(getVariantUnitPrice(null, 999), 999);
  assert.equal(getVariantUnitPrice(undefined, '1250.50'), 1250.5);
  assert.equal(getVariantUnitPrice(-5, 999), 999);
});

test('commission tiered slab boundary uses min <= unitPrice < max canonically', () => {
  const rule = {
    mode: 'tiered' as const,
    flatPercent: 5,
    slabs: [
      { min_price: 0, max_price: 1000, percent: 15 },
      { min_price: 1000, max_price: 10000, percent: 10 },
      { min_price: 10000, max_price: null, percent: 7 },
    ],
  };

  assert.equal(resolveCommissionRate(999.99, rule), 15);
  assert.equal(resolveCommissionRate(1000, rule), 10);
  assert.equal(resolveCommissionRate(10000, rule), 7);
  assert.equal(resolveCommissionRate(25000, rule), 7);

  const calc = calculateCommission(
    [
      { unitPrice: 1000, quantity: 2 }, // 10% -> fee 200
      { unitPrice: 500, quantity: 1 },  // 15% -> fee 75
    ],
    rule
  );
  assert.equal(calc.subtotal, 2500);
  assert.equal(calc.commission, 275);
  assert.equal(calc.sellerPayout, 2225);
});

test('commission falls back to flatPercent when no slab matches', () => {
  const rule = {
    mode: 'tiered' as const,
    flatPercent: 8,
    slabs: [{ min_price: 500, max_price: 1000, percent: 12 }],
  };
  assert.equal(resolveCommissionRate(200, rule), 8);
});

test('calculateInclusiveGst computes exact tax-inclusive GST', () => {
  const res = calculateInclusiveGst(1050, 5);
  assert.equal(res.taxableValue, 1000);
  assert.equal(res.gstAmount, 50);
  assert.equal(res.grossTotal, 1050);
});

test('UTR validation accepts 12-char alphanumeric and rejects invalid strings', () => {
  assert.equal(isValidUtr('429381920193'), true);
  assert.equal(isValidUtr('ab12cd34ef56'), true);
  assert.equal(normalizeUtr('  ab12cd34ef56 '), 'AB12CD34EF56');
  assert.equal(isValidUtr('1234'), false);
  assert.equal(isValidUtr('4293819201934'), false);
  assert.equal(isValidUtr('4293-8192-01'), false);
  assert.equal(isValidUtr(''), false);
});

test('order state machine blocks illegal seller/buyer/webhook transitions', () => {
  // Seller cannot mark paid or delivered
  assert.equal(canTransitionOrderStatus('pending', 'paid', 'seller', 'online').allowed, false);
  assert.equal(canTransitionOrderStatus('pending', 'packed', 'seller', 'online').allowed, false);
  assert.equal(canTransitionOrderStatus('pending', 'packed', 'seller', 'cod').allowed, true);
  assert.equal(canTransitionOrderStatus('out_for_delivery', 'delivered', 'seller', 'online').allowed, false);

  // Buyer can only cancel before packing
  assert.equal(canTransitionOrderStatus('pending', 'cancelled', 'buyer').allowed, true);
  assert.equal(canTransitionOrderStatus('paid', 'cancelled', 'buyer').allowed, true);
  assert.equal(canTransitionOrderStatus('packed', 'cancelled', 'buyer').allowed, false);
  assert.equal(canTransitionOrderStatus('delivered', 'cancelled', 'buyer').allowed, false);

  // Webhook never regresses fulfilled or cancelled orders
  assert.equal(canTransitionOrderStatus('pending', 'paid', 'webhook').allowed, true);
  assert.equal(canTransitionOrderStatus('shipped', 'paid', 'webhook').allowed, false);
  assert.equal(canTransitionOrderStatus('delivered', 'paid', 'webhook').allowed, false);
  assert.equal(canTransitionOrderStatus('cancelled', 'paid', 'webhook').allowed, false);

  assert.equal(resolveOrderStatusAfterPaymentConfirmation('pending'), 'paid');
  assert.equal(resolveOrderStatusAfterPaymentConfirmation('shipped'), 'shipped');
  assert.equal(resolveOrderStatusAfterPaymentConfirmation('delivered'), 'delivered');

  // Payouts strictly require paid + non-cancelled
  assert.equal(shouldCreateSellerPayout('paid', 'paid'), true);
  assert.equal(shouldCreateSellerPayout('pending', 'pending'), false);
  assert.equal(shouldCreateSellerPayout('failed', 'pending'), false);
  assert.equal(shouldCreateSellerPayout('refunded', 'cancelled'), false);
  assert.equal(shouldCreateSellerPayout('paid', 'cancelled'), false);
});

test('delivery OTP uses salted SHA-256 and rejects wrong OTP or salt', () => {
  const { plainOtp, otpHash, otpSalt } = generateDeliveryOtp();
  assert.match(plainOtp, /^\d{6}$/);
  assert.notEqual(otpHash, plainOtp);
  assert.equal(verifyDeliveryOtpHash(plainOtp, otpHash, otpSalt), true);
  assert.equal(verifyDeliveryOtpHash('000000' === plainOtp ? '999999' : '000000', otpHash, otpSalt), false);
  assert.equal(verifyDeliveryOtpHash(plainOtp, otpHash, crypto.randomBytes(16).toString('hex')), false);
  assert.equal(verifyDeliveryOtpHash('1234', otpHash, otpSalt), false);
});

test('uploadValidator detects real magic bytes and blocks fake SVG/HTML', () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0]);
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

  assert.equal(detectMimeFromBytes(pngBytes), 'image/png');
  assert.equal(detectMimeFromBytes(svgBytes), null);

  const valid = validateUpload('product-image', pngBytes);
  assert.equal(valid.bucket, 'product-images');
  assert.equal(valid.extension, 'png');
  assert.equal(valid.isPublic, true);

  const priv = validateUpload('payout-receipt', pngBytes);
  assert.equal(priv.bucket, 'payout-receipts');
  assert.equal(priv.isPublic, false);

  assert.throws(() => validateUpload('product-image', svgBytes));
  assert.throws(() => validateUpload('product-image', new Uint8Array([])));
});
