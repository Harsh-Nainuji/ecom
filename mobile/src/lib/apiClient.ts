import { getApiBaseUrl } from './config';
import { supabase } from './supabase';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  requireAuth?: boolean;
}

/**
 * Centralized typed API client.
 * - Injects Supabase Bearer JWT automatically (never passes raw buyerId for auth!)
 * - Enforces request timeouts via AbortController
 * - Normalizes HTTP & network errors into ApiError
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 15_000;
  const baseUrl = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  };

  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (options.requireAuth) {
    throw new ApiError('Please sign in to continue.', 401, 'UNAUTHORIZED');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${normalizedPath}`, {
      method,
      headers,
      body:
        options.body === undefined
          ? undefined
          : options.body instanceof FormData
          ? options.body
          : JSON.stringify(options.body),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '');

    if (!response.ok) {
      const msg =
        (isJson && payload && typeof payload === 'object' && 'error' in payload && String((payload as any).error)) ||
        `Request failed (${response.status})`;
      const code =
        (isJson && payload && typeof payload === 'object' && 'code' in payload && String((payload as any).code)) ||
        `HTTP_${response.status}`;
      throw new ApiError(msg, response.status, code);
    }

    return payload as T;
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') {
      throw new ApiError('Request timed out. Please check your internet connection.', 408, 'TIMEOUT');
    }
    throw new ApiError(
      'Unable to reach server. Please check your internet connection and try again.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }
}
