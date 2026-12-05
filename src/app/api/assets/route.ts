import { prisma, Prisma } from '@/services/prisma';
import { CreateAssetSchema } from '@/utils/schemas';
import { checkCustomValues, type CustomField } from '@/utils/customFields';
import { NextRequest, NextResponse } from 'next/server';
import { AssetStatus } from '@prisma/client';
import { requireAuth, requireWriteAuth } from '@/services/guards';
import { readJson, validationError } from '@/utils/http';
import { parsePagination, paginated } from '@/utils/pagination';
import { nextAssetTag, syncAssetTagSequence } from '@/services/assetTag';
import { departmentProblem } from '@/services/assetLifecycle';
import { assetsVisibleTo } from '@/services/assetAccess';

const VALID_ASSET_STATUSES = Object.values(AssetStatus);
const ci = (v: string) => ({ contains: v, mode: 'insensitive' as const });

export async function POST(req: NextRequest) {
  const guard = await requireWriteAuth('ADMIN', 'ASSET_MANAGER');
  if (!guard.ok) return guard.response;

  const json = await readJson(req);
  if (!json.ok) return json.response;
  const parsed = CreateAssetSchema.safeParse(json.body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;

  try {
    const category = await prisma.assetCategory.findUnique({ where: { id: data.categoryId } });
    if (!category) {
      return NextResponse.json(
        { error: 'validation_error', message: 'Category not found', field: 'categoryId' },
        { status: 400 }
      );
    }

    const custom = checkCustomValues(category.customFields as CustomField[], data.customValues);
    if (!custom.ok) {
      return NextResponse.json(
        { error: 'validation_error', message: custom.message, field: 'customValues' },
        { status: 400 }
      );
    }

    if (data.departmentId) {
      const problem = await departmentProblem(prisma, data.departmentId);
      if (problem) {
        return NextResponse.json(
          { error: 'validation_error', message: problem, field: 'departmentId' },
          { status: 400 }
        );
      }
    }

    let asset = null;
    let resynced = false;
    for (let attempt = 0; attempt < 5 && !asset; attempt++) {
      const assetTag = await nextAssetTag();
      try {
        asset = await prisma.asset.create({
          data: {
            assetTag,
            name: data.name,
            categoryId: data.categoryId,
            serialNumber: data.serialNumber || null,
            acquisitionDate: data.acquisitionDate ?? null,
            acquisitionCost: data.acquisitionCost,
            condition: data.condition,
            location: data.location,
            isBookable: data.isBookable,
            photoUrl: data.photoUrl,
            notes: data.notes,
            departmentId: data.departmentId ?? null,
            customValues: custom.values,
            status: 'AVAILABLE',
          },
          include: {
            category: { select: { name: true } },
            department: { select: { id: true, name: true } },
          },
        });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        // Unique violation: a duplicate serial is a real conflict. A taken tag means
        // an asset was added with a chosen tag (seed, import): move the sequence
        // past the existing tags once, then try again.
        if (String(e.meta?.target ?? '').includes('serialNumber')) {
          return NextResponse.json(
            { error: 'serial_taken', message: 'An asset with this serial number already exists', field: 'serialNumber' },
            { status: 409 }
          );
        }
        if (!resynced) {
          resynced = true;
          await syncAssetTagSequence();
        }
      }
    }
    if (!asset) {
      return NextResponse.json(
        { error: 'tag_conflict', message: 'Could not generate a unique asset tag, please retry' },
        { status: 409 }
      );
    }

    return NextResponse.json(asset, { status: 201 });
  } catch (error) {
    console.error('Error creating asset:', error);
    return NextResponse.json(
      { error: 'server_error', message: 'Failed to create asset' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const guard = await requireAuth();
  if (!guard.ok) return guard.response;

  try {
    const { searchParams } = new URL(req.url);
    const tag = searchParams.get('tag');
    const serial = searchParams.get('serial');
    const name = searchParams.get('name');
    const categoryParam = searchParams.get('categoryId');
    const departmentParam = searchParams.get('departmentId');
    const statusParam = searchParams.get('status');
    const location = searchParams.get('location');
    // Free-text search across tag, name, serial number and location.
    const q = searchParams.get('q')?.trim();

    if (statusParam && !VALID_ASSET_STATUSES.includes(statusParam as AssetStatus)) {
      return NextResponse.json(
        { error: 'validation_error', message: `status must be one of ${VALID_ASSET_STATUSES.join(', ')}`, field: 'status' },
        { status: 400 }
      );
    }
    const categoryId = categoryParam ? Number(categoryParam) : null;
    if (categoryParam && (!Number.isInteger(categoryId) || categoryId! <= 0)) {
      return NextResponse.json(
        { error: 'validation_error', message: 'categoryId must be a positive integer', field: 'categoryId' },
        { status: 400 }
      );
    }

    const departmentId = departmentParam ? Number(departmentParam) : null;
    if (departmentParam && (!Number.isInteger(departmentId) || departmentId! <= 0)) {
      return NextResponse.json(
        { error: 'validation_error', message: 'departmentId must be a positive integer', field: 'departmentId' },
        { status: 400 }
      );
    }

    const paging = parsePagination(searchParams);
    if (!paging.ok) return paging.response;
    const { skip, take } = paging.page;

    const filters: Prisma.AssetWhereInput = {
      ...(tag && { assetTag: ci(tag) }),
      ...(serial && { serialNumber: ci(serial) }),
      ...(name && { name: ci(name) }),
      ...(categoryId && { categoryId }),
      ...(departmentId && { departmentId }),
      ...(statusParam && { status: statusParam as AssetStatus }),
      ...(location && { location: ci(location) }),
      ...(q && {
        OR: [{ assetTag: ci(q) }, { name: ci(q) }, { serialNumber: ci(q) }, { location: ci(q) }],
      }),
    };

    // Only what this person may see; their filters narrow that and never widen it.
    const where: Prisma.AssetWhereInput = { AND: [assetsVisibleTo(guard.user), filters] };

    const [assets, total] = await Promise.all([
      prisma.asset.findMany({
        where,
        include: {
          category: { select: { name: true } },
          department: { select: { id: true, name: true } },
          allocations: {
            where: { status: 'ACTIVE' },
            take: 1,
            include: { holder: { select: { id: true, firstName: true, lastName: true } } },
          },
        },
        // id breaks ties, so rows never jump between pages.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      prisma.asset.count({ where }),
    ]);

    const formatted = assets.map((asset: (typeof assets)[number]) => ({
      ...asset,
      currentHolder: asset.allocations[0]?.holder || null,
      allocations: undefined,
    }));

    return paginated(formatted, total, paging.page);
  } catch (error) {
    console.error('Error fetching assets:', error);
    return NextResponse.json({ error: 'Failed to fetch assets' }, { status: 500 });
  }
}