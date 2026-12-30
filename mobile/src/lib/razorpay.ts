import { Platform } from 'react-native';

export interface OpenRazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
  };
}

export interface RazorpayPaymentSuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

const SCRIPT_LOAD_TIMEOUT_MS = 12_000;

/**
 * Production-safe Razorpay Checkout wrapper.
 * - ZERO silent mock auto-success in release/production builds!
 * - Mock checkout requires BOTH __DEV__ AND EXPO_PUBLIC_ALLOW_MOCK_PAYMENTS=true.
 * - Lazy-imports native `react-native-razorpay` so web/Expo Go do not crash at module load.
 */
export function openRazorpayCheckout(options: OpenRazorpayOptions): Promise<RazorpayPaymentSuccess> {
  return new Promise((resolve, reject) => {
    const allowMock =
      __DEV__ && process.env.EXPO_PUBLIC_ALLOW_MOCK_PAYMENTS === 'true';

    if (!options.key || options.key.length < 12) {
      if (!allowMock) {
        return reject(new Error('Online payment gateway is not configured. Please use another payment method.'));
      }
    }

    if (options.order_id.startsWith('order_test_')) {
      if (!allowMock) {
        return reject(new Error('Invalid test order reference received in production mode.'));
      }
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const ok = window.confirm(
          `[DEV MOCK] Razorpay Test Checkout\nAmount: ₹${(options.amount / 100).toFixed(2)}\nRef: ${options.order_id}`
        );
        if (!ok) return reject({ description: 'Payment cancelled by user' });
      }
      return resolve({
        razorpay_order_id: options.order_id,
        razorpay_payment_id: `pay_test_${Date.now()}`,
        razorpay_signature: `sig_test_${Date.now()}`,
      });
    }

    if (Platform.OS === 'web') {
      const loadScript = (): Promise<boolean> =>
        new Promise((res) => {
          if (typeof window !== 'undefined' && (window as any).Razorpay) {
            return res(true);
          }
          const script = document.createElement('script');
          script.src = 'https://checkout.razorpay.com/v1/checkout.js';
          script.async = true;
          const timer = setTimeout(() => res(false), SCRIPT_LOAD_TIMEOUT_MS);
          script.onload = () => {
            clearTimeout(timer);
            res(true);
          };
          script.onerror = () => {
            clearTimeout(timer);
            res(false);
          };
          document.body.appendChild(script);
        });

      loadScript()
        .then((loaded) => {
          if (!loaded || !(window as any).Razorpay) {
            return reject(new Error('Failed to load Razorpay Checkout. Please check your internet connection.'));
          }
          const rzpOptions = {
            ...options,
            handler: (response: RazorpayPaymentSuccess) => {
              resolve({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              });
            },
            modal: {
              ondismiss: () => reject({ description: 'Payment cancelled by user' }),
            },
          };
          new (window as any).Razorpay(rzpOptions).open();
        })
        .catch(reject);
      return;
    }

    // Native lazy load (prevents web bundle crash)
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const RazorpayCheckout = require('react-native-razorpay').default;
      if (!RazorpayCheckout?.open) {
        return reject(new Error('Razorpay native module is unavailable in this build. Use a dev/release APK.'));
      }
      RazorpayCheckout.open(options)
        .then((res: RazorpayPaymentSuccess) => {
          resolve({
            razorpay_order_id: res.razorpay_order_id,
            razorpay_payment_id: res.razorpay_payment_id,
            razorpay_signature: res.razorpay_signature,
          });
        })
        .catch(reject);
    } catch {
      reject(new Error('Razorpay native module is unavailable in Expo Go. Please use an EAS build or UPI QR.'));
    }
  });
}
