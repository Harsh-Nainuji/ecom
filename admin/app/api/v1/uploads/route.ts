import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/userAccess';
import { buildCorsHeaders } from '@/lib/http/cors';
import { Errors, toErrorResponse } from '@/lib/core/errors';
import { validateUpload, type UploadPurpose } from '@/lib/core/uploadValidator';
import { getContainer } from '@/lib/core/container';

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(request, 'POST, OPTIONS') });
}

const ALLOWED_USER_PURPOSES: UploadPurpose[] = ['product-image', 'delivery-proof', 'kyc-doc'];

export async function POST(request: Request) {
  const cors = buildCorsHeaders(request, 'POST, OPTIONS');
  try {
    const user = await requireUser(request);
    const formData = await request.formData();
    const purpose = String(formData.get('purpose') || '') as UploadPurpose;
    const file = formData.get('file');

    if (!ALLOWED_USER_PURPOSES.includes(purpose)) {
      throw Errors.forbidden('Upload purpose not permitted for this endpoint');
    }
    if (purpose === 'product-image' && user.role !== 'seller') {
      throw Errors.forbidden('Only approved sellers can upload product images');
    }
    if (!(file instanceof File)) {
      throw Errors.badRequest('File is required');
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const validated = validateUpload(purpose, bytes);
    const storagePath = `${user.id}/${validated.safeFilename}`;

    const storage = getContainer().storage;
    await storage.upload(validated.bucket, storagePath, bytes, validated.detectedMime);

    const url = validated.isPublic
      ? storage.getPublicUrl(validated.bucket, storagePath)
      : await storage.createSignedUrl(validated.bucket, storagePath, 900);

    return NextResponse.json(
      {
        bucket: validated.bucket,
        path: storagePath,
        url,
        isPublic: validated.isPublic,
        mime: validated.detectedMime,
      },
      { headers: cors }
    );
  } catch (err) {
    return toErrorResponse(err, cors);
  }
}
