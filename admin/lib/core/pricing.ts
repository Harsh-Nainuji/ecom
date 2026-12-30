/**
 * Pure pricing & commission math — single authoritative source of truth.
 * Shared across order initiation, order confirmation, seller commission quote, and unit tests.
 */

export interface CommissionSlab {
  id?: string;
  min_price: number;
  max_price: number | null;
  percent: number;
}

export interface CommissionRule {
  mode: 'flat' | 'tiered';
  flatPercent: number;
  slabs: CommissionSlab[];
}

export interface PricedLineItem {
  unitPrice: number;
  quantity: number;
}

/**
 * Resolves unit price: always prefers non-null non-negative variant price_override over product base price.
 */
export function getVariantUnitPrice(
  variantPriceOverride: number | string | null | undefined,
  productPrice: number | string | null | undefined
): number {
  const override = variantPriceOverride !== null && variantPriceOverride !== undefined && variantPriceOverride !== ''
    ? Number(variantPriceOverride)
    : NaN;
  if (Number.isFinite(override) && override >= 0) {
    return roundMoney(override);
  }
  const base = Number(productPrice ?? 0);
  return Number.isFinite(base) && base >= 0 ? roundMoney(base) : 0;
}

export function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Resolves the commission percentage for a single item unit price.
 * Tiered rule convention (canonical): min_price <= unitPrice < max_price (or max_price === null).
 * Falls back to rule.flatPercent when no slab matches.
 */
export function resolveCommissionRate(unitPrice: number, rule: CommissionRule): number {
  const safePrice = Math.max(0, Number(unitPrice) || 0);
  if (rule.mode === 'tiered' && rule.slabs.length > 0) {
    const sorted = [...rule.slabs].sort((a, b) => Number(a.min_price) - Number(b.min_price));
    const matched = sorted.find(
      (s) =>
        safePrice >= Number(s.min_price) &&
        (s.max_price === null || safePrice < Number(s.max_price))
    );
    if (matched) {
      return clampPercent(Number(matched.percent));
    }
  }
  return clampPercent(Number(rule.flatPercent));
}

export function calculateCommission(items: PricedLineItem[], rule: CommissionRule): {
  subtotal: number;
  commission: number;
  sellerPayout: number;
  itemBreakdowns: Array<{ unitPrice: number; quantity: number; lineTotal: number; rate: number; fee: number }>;
} {
  let subtotal = 0;
  let commission = 0;
  const itemBreakdowns = items.map((item) => {
    const unitPrice = roundMoney(Math.max(0, Number(item.unitPrice) || 0));
    const quantity = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const lineTotal = roundMoney(unitPrice * quantity);
    const rate = resolveCommissionRate(unitPrice, rule);
    const fee = roundMoney((lineTotal * rate) / 100);
    subtotal = roundMoney(subtotal + lineTotal);
    commission = roundMoney(commission + fee);
    return { unitPrice, quantity, lineTotal, rate, fee };
  });

  const sellerPayout = roundMoney(Math.max(0, subtotal - commission));
  return { subtotal, commission, sellerPayout, itemBreakdowns };
}

/**
 * Correct tax-inclusive GST breakdown (e.g. total=1050 at 5% => taxable=1000, tax=50).
 */
export function calculateInclusiveGst(grossTotal: number, gstRatePercent = 5): {
  taxableValue: number;
  gstAmount: number;
  grossTotal: number;
} {
  const safeTotal = roundMoney(Math.max(0, Number(grossTotal) || 0));
  const rate = Math.max(0, Number(gstRatePercent) || 0);
  const taxableValue = roundMoney(safeTotal / (1 + rate / 100));
  const gstAmount = roundMoney(safeTotal - taxableValue);
  return { taxableValue, gstAmount, grossTotal: safeTotal };
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, roundMoney(value)));
}

/**
 * Validates UPI UTR reference: 12-char alphanumeric (supports banks issuing alphanumeric UTRs).
 */
export function isValidUtr(utr: string | null | undefined): boolean {
  if (!utr) return false;
  const cleaned = utr.trim().toUpperCase();
  return /^[A-Z0-9]{12}$/.test(cleaned);
}

export function normalizeUtr(utr: string): string {
  return utr.trim().toUpperCase();
}
