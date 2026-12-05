import { NextRequest, NextResponse } from 'next/server';
import * as db from '@/lib/db';
import { getServerSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Unflag or re-flag a single CusDec record (available to any authenticated user).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized: Session required.' }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const unflagged = body.unflagged !== undefined ? Boolean(body.unflagged) : true;
  const actor = session.fullName || session.username || session.role || 'Officer';

  const updated = await db.setRecordTallyUnflagged(id, unflagged, actor);
  if (!updated) {
    return NextResponse.json({ error: 'Declaration record not found' }, { status: 404 });
  }

  return NextResponse.json({
    message: unflagged
      ? 'Declaration unflagged cleanly.'
      : 'Declaration flag restored cleanly.',
    record: updated,
  });
}
