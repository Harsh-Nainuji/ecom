import crypto from 'crypto';

export const OTP_MAX_ATTEMPTS = 5;
export const OTP_TTL_HOURS = 24;

export function generateDeliveryOtp(): {
  plainOtp: string;
  otpHash: string;
  otpSalt: string;
  expiresAt: string;
} {
  const num = crypto.randomInt(0, 1_000_000);
  const plainOtp = String(num).padStart(6, '0');
  const otpSalt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashDeliveryOtp(plainOtp, otpSalt);
  const expiresAt = new Date(Date.now() + OTP_TTL_HOURS * 60 * 60 * 1000).toISOString();

  return { plainOtp, otpHash, otpSalt, expiresAt };
}

export function hashDeliveryOtp(plainOtp: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${plainOtp.trim()}`).digest('hex');
}

export function verifyDeliveryOtpHash(plainOtp: string, storedHash: string, salt: string): boolean {
  const clean = plainOtp.trim();
  if (!/^\d{6}$/.test(clean) || !storedHash || !salt) return false;
  const computed = hashDeliveryOtp(clean, salt);
  const bufA = Buffer.from(computed, 'hex');
  const bufB = Buffer.from(storedHash, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
