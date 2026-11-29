import { NextRequest, NextResponse } from 'next/server';
import * as db from '@/lib/db';
import { getServerSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Unflag or re-flag a single CusDec record.
 * Strictly restricted to Inspector of Customs (IC) role.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized: Session required.' }, { status: 401 });
  }
  if (session.role !== 'IC') {
    return NextResponse.json(
      { error: 'Forbidden: Only Inspector of Customs (IC) role can unflag or re-flag CusDec entries.' },
      { status: 403 }
    );
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const unflagged = body.unflagged !== undefined ? Boolean(body.unflagged) : true;
  const actor = session.fullName || session.username || 'IC Officer';

  const updated = await db.setRecordTallyUnflagged(id, unflagged, actor);
  if (!updated) {
    return NextResponse.json({ error: 'Declaration record not found' }, { status: 404 });
  }

  return NextResponse.json({
    message: unflagged
      ? 'Declaration unflagged cleanly by IC officer.'
      : 'Declaration flag restored cleanly.',
    record: updated,
  });
}
