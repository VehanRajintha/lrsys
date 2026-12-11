import { NextRequest, NextResponse } from 'next/server';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import queue from '@/lib/queue';
import { uploadDocumentFile } from '@/lib/storage';
import { getServerSession } from '@/lib/auth';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized: Session required.' }, { status: 401 });
    }
    const role = session.role;
    const CAN_MANAGE_ROLES = ['LRS', 'IC', 'APPRAISER', 'ASC', 'DC', 'DEV'];
    if (!CAN_MANAGE_ROLES.includes(role)) {
      return NextResponse.json(
        { error: 'Forbidden: Importing ZIP archives is restricted to authorized customs clearance.' },
        { status: 403 }
      );
    }

    const formData = await request.formData();
    const zipFile = formData.get('zipfile') as File | null;

    if (!zipFile) {
      return NextResponse.json({ error: 'No ZIP archive uploaded.' }, { status: 400 });
    }

    const bytes = await zipFile.arrayBuffer();
    const zipBuffer = Buffer.from(bytes);
    const zip = new AdmZip(zipBuffer);
    const zipEntries = zip.getEntries();
    const extractedFiles: Array<{ filePath: string; originalName: string; fileHash: string; imageUrl?: string }> = [];

    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.heic', '.heif'];

    const validEntries = zipEntries.filter((entry) => {
      if (entry.isDirectory) return false;
      if (entry.entryName.includes('__MACOSX/')) return false;
      const cleanName = path.basename(entry.entryName);
      if (cleanName.startsWith('._') || cleanName.startsWith('.')) return false;
      const ext = path.extname(entry.entryName).toLowerCase();
      return allowedExtensions.includes(ext);
    });

    const UPLOAD_CONCURRENCY = 6;
    for (let i = 0; i < validEntries.length; i += UPLOAD_CONCURRENCY) {
      const batch = validEntries.slice(i, i + UPLOAD_CONCURRENCY);
      const uploadedBatch = await Promise.all(
        batch.map(async (entry) => {
          const ext = path.extname(entry.entryName).toLowerCase();
          const cleanName = path.basename(entry.entryName);
          let dataBuf = entry.getData();
          let finalName = cleanName;
          let mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.pdf' ? 'application/pdf' : 'image/jpeg';

          if (ext === '.heic' || ext === '.heif') {
            try {
              const sharp = (await import('sharp')).default;
              dataBuf = await sharp(dataBuf).jpeg({ quality: 92 }).toBuffer();
              finalName = cleanName.replace(/\.(heic|heif)$/i, '.jpg');
              mimeType = 'image/jpeg';
            } catch {
              mimeType = ext === '.heif' ? 'image/heif' : 'image/heic';
            }
          }

          const fileHash = crypto.createHash('md5').update(dataBuf).digest('hex');
          const destName = `zip_${Date.now()}_${finalName}`;

          const stored = await uploadDocumentFile(dataBuf, destName, mimeType);
          return {
            filePath: stored.isCloud ? stored.publicUrl : stored.storagePath,
            imageUrl: stored.publicUrl,
            originalName: cleanName,
            fileHash
          };
        })
      );
      extractedFiles.push(...uploadedBatch);
    }

    if (extractedFiles.length === 0) {
      return NextResponse.json({ error: 'No valid image files found inside the ZIP archive.' }, { status: 400 });
    }

    queue.enqueue(extractedFiles);

    return NextResponse.json({
      message: `Unzipped and enqueued ${extractedFiles.length} images from archive. Duplicate declarations will auto-merge cleanly.`,
      count: extractedFiles.length,
      status: queue.getStatus()
    });
  } catch (err: any) {
    console.error('ZIP extraction error:', err);
    return NextResponse.json({ error: `Failed to process ZIP archive: ${err.message}` }, { status: 500 });
  }
}
