import { Injectable } from '@nestjs/common';
import type { catalogQuerySchema, CatalogSort, DatasetSummary, Page } from '@corpus/shared';
import type { z } from 'zod';
import { type Cursor, decodeCursor, toPage } from '../common/cursor.js';
import { likeLiteral } from '../common/search.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { datasetInclude, type DatasetWithRelations, toSummary } from './dataset.mappers.js';

type CatalogQuery = z.output<typeof catalogQuerySchema>;

/**
 * Each sort is a (column, id) pair walked with a keyset cursor: the next page
 * starts strictly after the last row of the previous one, so pages stay stable
 * while listings are being added and never slow down with depth.
 */
const SORTS: Record<
  CatalogSort,
  { column: 'publishedAt' | 'salesCount' | 'priceStars'; direction: 'asc' | 'desc' }
> = {
  newest: { column: 'publishedAt', direction: 'desc' },
  popular: { column: 'salesCount', direction: 'desc' },
  price_asc: { column: 'priceStars', direction: 'asc' },
  price_desc: { column: 'priceStars', direction: 'desc' },
};

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: CatalogQuery): Promise<Page<DatasetSummary>> {
    const sort = SORTS[query.sort];
    const cursor = decodeCursor(query.cursor);

    const filters: Prisma.DatasetWhereInput[] = [{ status: 'published' }];
    if (query.modality) filters.push({ modality: query.modality });
    if (query.language) filters.push({ languages: { has: query.language } });
    if (query.license) filters.push({ license: query.license });
    if (query.free !== undefined) {
      filters.push({ priceStars: query.free ? 0 : { gt: 0 } });
    }
    if (query.q) {
      filters.push({
        OR: [
          { title: { contains: likeLiteral(query.q), mode: 'insensitive' } },
          { summary: { contains: likeLiteral(query.q), mode: 'insensitive' } },
          { tags: { has: query.q.toLowerCase() } },
        ],
      });
    }
    if (cursor) filters.push(this.after(sort, cursor));

    const rows = await this.prisma.dataset.findMany({
      where: { AND: filters },
      orderBy: [{ [sort.column]: sort.direction }, { id: sort.direction }],
      take: query.limit + 1,
      include: datasetInclude,
    });

    return toPage(
      rows,
      query.limit,
      (row: DatasetWithRelations) => ({
        k: sort.column === 'publishedAt' ? (row.publishedAt?.toISOString() ?? null) : row[sort.column],
        id: row.id,
      }),
      toSummary,
    );
  }

  /** Rows strictly after the cursor in the given sort order. */
  private after(
    sort: (typeof SORTS)[CatalogSort],
    cursor: Cursor,
  ): Prisma.DatasetWhereInput {
    const op = sort.direction === 'desc' ? 'lt' : 'gt';
    const key = sort.column === 'publishedAt' ? new Date(String(cursor.k)) : Number(cursor.k);
    return {
      OR: [
        { [sort.column]: { [op]: key } },
        { [sort.column]: key, id: { [op]: cursor.id } },
      ],
    };
  }
}
