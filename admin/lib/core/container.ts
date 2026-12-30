import { getBackendProvider } from '@/lib/config/env';
import type { IPaymentGateway } from '@/lib/core/ports';
import {
  SupabaseAuthProvider,
  SupabaseDeliveryRepository,
  SupabaseInventoryRepository,
  SupabaseOrderRepository,
  SupabaseProductRepository,
  SupabaseSellerRepository,
  SupabaseStorageProvider,
  SupabaseUserRepository,
} from '@/lib/core/adapters/supabase';
import { RazorpayAdapter } from '@/lib/core/adapters/payments/razorpayAdapter';
import { UnsupportedGatewayAdapter } from '@/lib/core/adapters/payments/unsupportedAdapter';

/**
 * Dependency Container — selects concrete provider adapters from BACKEND_PROVIDER env var.
 */
export function getContainer() {
  getBackendProvider(); // Validates configured provider ('supabase')
  return {
    auth: new SupabaseAuthProvider(),
    products: new SupabaseProductRepository(),
    orders: new SupabaseOrderRepository(),
    inventory: new SupabaseInventoryRepository(),
    storage: new SupabaseStorageProvider(),
    sellers: new SupabaseSellerRepository(),
    users: new SupabaseUserRepository(),
    delivery: new SupabaseDeliveryRepository(),
  };
}

export function getPaymentGateway(mode: string): IPaymentGateway {
  switch (mode) {
    case 'razorpay':
      return new RazorpayAdapter();
    case 'phonepe':
      return new UnsupportedGatewayAdapter('phonepe');
    case 'paytm':
      return new UnsupportedGatewayAdapter('paytm');
    default:
      return new RazorpayAdapter();
  }
}
