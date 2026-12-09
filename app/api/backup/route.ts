import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import * as db from '@/lib/db';

export const dynamic = 'force-dynamic';

const BACKUP_ROLES = ['DEV', 'DC', 'ASC', 'LRS', 'IC'];

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized: Session required.' }, { status: 401 });
  }
  if (!BACKUP_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Forbidden: Backup access restricted.' }, { status: 403 });
  }

  const records = await db.getFreshRecords();
  const statisticsRecords = await db.getStatisticsRecords(records);
  const settings = db.getSettings();

  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    records,
    statisticsRecords,
    settings: {
      geminiModel: settings.geminiModel,
      autoVerifyThreshold: settings.autoVerifyThreshold,
      workerConcurrency: settings.workerConcurrency,
      consignorConsigneeMode: settings.consignorConsigneeMode,
      preserveLeadingZeros: settings.preserveLeadingZeros,
    },
  };

  const dateTag = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="lrsys-backup-${dateTag}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized: Session required.' }, { status: 401 });
  }
  if (!BACKUP_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Forbidden: Restore access restricted.' }, { status: 403 });
  }

  try {
    const body = await request.json();
    if (!body || (!Array.isArray(body.records) && !Array.isArray(body.statisticsRecords))) {
      return NextResponse.json({ error: 'Invalid backup JSON format.' }, { status: 400 });
    }

    const result = await db.restoreBackupData({
      records: body.records,
      statisticsRecords: body.statisticsRecords,
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to restore backup.' }, { status: 500 });
  }
}
