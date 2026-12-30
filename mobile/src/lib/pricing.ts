export function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Single client-side pricing helper matching backend admin/lib/core/pricing.ts.
 * Always prefers valid variant price_override over base product price.
 * Note: Server always recomputes authoritative payment amounts at checkout.
 */
export function getVariantUnitPrice(
  variantPriceOverride: number | string | null | undefined,
  productPrice: number | string | null | undefined
): number {
  const override =
    variantPriceOverride !== null && variantPriceOverride !== undefined && variantPriceOverride !== ''
      ? Number(variantPriceOverride)
      : NaN;
  if (Number.isFinite(override) && override >= 0) {
    return roundMoney(override);
  }
  const base = Number(productPrice ?? 0);
  return Number.isFinite(base) && base >= 0 ? roundMoney(base) : 0;
}

export function isValidUtr(utr: string | null | undefined): boolean {
  if (!utr) return false;
  return /^[A-Z0-9]{12}$/.test(utr.trim().toUpperCase());
}

export function normalizeUtr(utr: string): string {
  return utr.trim().toUpperCase();
}
