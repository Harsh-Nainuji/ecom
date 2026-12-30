import Constants from 'expo-constants';

const DEFAULT_PROD_API_URL = 'https://ecom-tau-bice.vercel.app';

/**
 * Centralized API Base URL resolution.
 * Never uses insecure HTTP in production builds or Expo tunnel hostnames.
 */
export function getApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }

  // Local LAN auto-detection allowed ONLY in __DEV__ and never for *.exp.direct tunnels
  if (__DEV__) {
    const debuggerHost = Constants.expoConfig?.hostUri || Constants.manifest2?.extra?.expoGo?.debuggerHost;
    if (debuggerHost) {
      const hostIp = debuggerHost.split(':')[0];
      const isLocalIp =
        hostIp &&
        hostIp !== 'localhost' &&
        hostIp !== '127.0.0.1' &&
        !hostIp.endsWith('.exp.direct') &&
        /^\d{1,3}(\.\d{1,3}){3}$/.test(hostIp);
      if (isLocalIp) {
        return `http://${hostIp}:3000`;
      }
    }
  }

  return DEFAULT_PROD_API_URL;
}
