import crypto from 'crypto';
import { Errors } from './errors.ts';

export type UploadPurpose = 'product-image' | 'banner-image' | 'category-icon' | 'payout-receipt' | 'delivery-proof' | 'kyc-doc' | 'upi-qr';

interface BucketPolicy {
  bucket: string;
  isPublic: boolean;
  maxBytes: number;
  allowedMimes: string[];
}

const BUCKET_POLICIES: Record<UploadPurpose, BucketPolicy> = {
  'product-image': {
    bucket: 'product-images',
    isPublic: true,
    maxBytes: 5 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  'banner-image': {
    bucket: 'home-banners',
    isPublic: true,
    maxBytes: 5 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  'category-icon': {
    bucket: 'home-banners',
    isPublic: true,
    maxBytes: 2 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  'upi-qr': {
    bucket: 'home-banners',
    isPublic: true,
    maxBytes: 3 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  'payout-receipt': {
    bucket: 'payout-receipts',
    isPublic: false,
    maxBytes: 10 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  },
  'delivery-proof': {
    bucket: 'delivery-proofs',
    isPublic: false,
    maxBytes: 10 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  },
  'kyc-doc': {
    bucket: 'kyc-docs',
    isPublic: false,
    maxBytes: 10 * 1024 * 1024,
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  },
};

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * Inspects actual file magic bytes — NEVER trusts client-supplied Content-Type or filename extension.
 * Rejects SVG/HTML/JS/executables to prevent stored XSS.
 */
export function detectMimeFromBytes(buf: Uint8Array): string | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  // PDF: %PDF-
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) {
    return 'application/pdf';
  }

  return null;
}

export function validateUpload(purpose: UploadPurpose, bytes: Uint8Array): {
  bucket: string;
  isPublic: boolean;
  detectedMime: string;
  extension: string;
  safeFilename: string;
} {
  const policy = BUCKET_POLICIES[purpose];
  if (!policy) {
    throw Errors.badRequest('Invalid upload purpose');
  }
  if (!bytes || bytes.length === 0) {
    throw Errors.badRequest('Uploaded file is empty');
  }
  if (bytes.length > policy.maxBytes) {
    const maxMb = Math.round(policy.maxBytes / (1024 * 1024));
    throw Errors.badRequest(`File exceeds maximum allowed size of ${maxMb} MB`);
  }

  const detectedMime = detectMimeFromBytes(bytes);
  if (!detectedMime || !policy.allowedMimes.includes(detectedMime)) {
    throw Errors.badRequest(
      `Unsupported or unsafe file format. Allowed formats: ${policy.allowedMimes.join(', ')}`
    );
  }

  const extension = MIME_TO_EXT[detectedMime];
  const prefix = purpose === 'category-icon' ? 'categories/' : purpose === 'upi-qr' ? 'upi-qr/' : '';
  const safeFilename = `${prefix}${crypto.randomUUID()}.${extension}`;

  return {
    bucket: policy.bucket,
    isPublic: policy.isPublic,
    detectedMime,
    extension,
    safeFilename,
  };
}
