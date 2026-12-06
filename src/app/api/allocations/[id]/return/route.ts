import { prisma } from '@/services/prisma';
import { ReturnAssetSchema } from '@/utils/schemas';
import { returnAsset, requestReturn, declineReturn } from '@/services/allocations';
import { requireWriteAuth } from '@/services/guards';
import { NextRequest, NextResponse } from 'next/server';

// Return an asset with its condition check-in. An Admin or Asset Manager
// completes the return (also approving a pending request). The holder, or the
// Department Head of the holding department, files a return REQUEST instead,
// which a manager then approves or declines (DELETE).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const guard = await requireWriteAuth();
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const allocationId = Number(id);
  if (!Number.isInteger(allocationId) || allocationId <= 0) {
    return NextResponse.json({ error: 'invalid_id', message: 'Invalid allocation id' }, { status: 400 });
  }

  try {
    const existing = await prisma.allocation.findUnique({
      where: { id: allocationId },
      select: { holderId: true, holderDeptId: true, holder: { select: { departmentId: true } } },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Allocation not found' }, { status: 404 });
    }

    const isManager = user.role === 'ADMIN' || user.role === 'ASSET_MANAGER';
    const isHolder = existing.holderId === user.userId;
    const isDeptHeadOfHolder =
      user.role === 'DEPARTMENT_HEAD' &&
      user.departmentId !== null &&
      (existing.holderDeptId === user.departmentId ||
        existing.holder?.departmentId === user.departmentId);

    if (!isManager && !isHolder && !isDeptHeadOfHolder) {
      return NextResponse.json(
        { error: 'forbidden', message: 'Only the holder or a manager can return this asset' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const data = ReturnAssetSchema.parse(body);

    if (!isManager) {
      const requested = await requestReturn(allocationId, data.condition, data.returnNotes, {
        action: 'return_requested',
        actorId: user.userId,
        resourceType: 'Allocation',
        resourceId: allocationId,
        changes: { condition: data.condition },
      });
      if (!requested.success) {
        return NextResponse.json({ error: requested.error }, { status: 409 });
      }
      return NextResponse.json({ success: true, requested: true, allocation: requested.allocation }, { status: 202 });
    }

    const result = await returnAsset(allocationId, data.condition, data.returnNotes, user.userId, {
      action: 'asset_returned',
      actorId: user.userId,
      resourceType: 'Allocation',
      resourceId: allocationId,
      changes: { condition: data.condition },
    });

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json(
      { success: true, allocation: result.allocation },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error returning asset:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to return asset' },
      { status: 400 }
    );
  }
}

// Decline a pending return request (the holder keeps the asset).
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const guard = await requireWriteAuth();
  if (!guard.ok) return guard.response;
  const { user } = guard;

  if (user.role !== 'ADMIN' && user.role !== 'ASSET_MANAGER') {
    return NextResponse.json(
      { error: 'forbidden', message: 'Only an Asset Manager can decline a return request' },
      { status: 403 }
    );
  }
  const allocationId = Number(id);
  if (!Number.isInteger(allocationId) || allocationId <= 0) {
    return NextResponse.json({ error: 'invalid_id', message: 'Invalid allocation id' }, { status: 400 });
  }

  const result = await declineReturn(allocationId, {
    action: 'return_declined',
    actorId: user.userId,
    resourceType: 'Allocation',
    resourceId: allocationId,
  });
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 409 });
  }
  return NextResponse.json({ success: true, allocation: result.allocation });
}
