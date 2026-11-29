import { NextRequest, NextResponse } from 'next/server';
import * as db from '@/lib/db';
import { getServerSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Bulk unflag or re-flag multiple CusDec entries.
 * Strictly restricted to Inspector of Customs (IC) role.
 */
export async function POST(request: NextRequest) {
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

  const body = await request.json().catch(() => ({}));
  const ids = body.ids;
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return NextResponse.json({ error: 'Array of declaration ids is required.' }, { status: 400 });
  }

  const unflagged = body.unflagged !== undefined ? Boolean(body.unflagged) : true;
  const actor = session.fullName || session.username || 'IC Officer';
  const count = await db.setBulkTallyUnflagged(ids, unflagged, actor);

  return NextResponse.json({
    message: unflagged
      ? `Unflagged ${count} declaration(s).`
      : `Restored flags on ${count} declaration(s).`,
    count,
  });
}
