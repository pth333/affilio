import { and, desc, eq, ilike, isNull, likePattern, lt, newId, product, sql } from '@affilio/core';
import type { Executor } from '@affilio/core';
import type { ProductListQuery } from '#src/schemas.ts';

/**
 * Tầng repository của sản phẩm: chỉ truy vấn DB, không chứa nghiệp vụ và không biết HTTP.
 */

export type Product = typeof product.$inferSelect;

export type ListProductsInput = ProductListQuery & { workspaceId: string };

const productCategory = sql<string>`coalesce(${product.category}, 'Khác')`;
const productSearchText = sql`concat(${product.name}, ' ',
  coalesce(nullif(trim(${product.brand}), ''), regexp_replace(${product.name}, '^.*[[:space:]]', '')))`;

function productFilters({ workspaceId, q, category }: ListProductsInput) {
  return and(
    eq(product.workspaceId, workspaceId),
    isNull(product.archivedAt),
    category ? eq(productCategory, category) : undefined,
    q ? ilike(productSearchText, likePattern(q)) : undefined,
  );
}

export function countProducts(db: Executor, params: ListProductsInput) {
  return db.$count(product, productFilters(params));
}

export async function listProductCategories(db: Executor, workspaceId: string): Promise<string[]> {
  const rows = await db.selectDistinct({ category: productCategory }).from(product)
    .where(and(eq(product.workspaceId, workspaceId), isNull(product.archivedAt)))
    .orderBy(productCategory);
  return rows.map((row) => row.category);
}

/** Lấy `limit + 1` dòng để tầng service biết còn trang sau; bỏ qua sản phẩm đã lưu trữ. */
export async function listProducts(db: Executor, params: ListProductsInput, offset?: number): Promise<Product[]> {
  return db
    .select()
    .from(product)
    .where(and(productFilters(params), offset === undefined && params.cursor ? lt(product.id, params.cursor) : undefined))
    .orderBy(desc(product.id))
    .limit(offset === undefined ? params.limit + 1 : params.limit)
    .offset(offset ?? 0);
}

export async function findProduct(
  db: Executor,
  { workspaceId, productId }: { workspaceId: string; productId: string },
): Promise<Product | undefined> {
  const [row] = await db
    .select()
    .from(product)
    .where(and(eq(product.id, productId), eq(product.workspaceId, workspaceId), isNull(product.archivedAt)));
  return row;
}

export interface NewProductInput {
  workspaceId: string;
  name: string;
  brand?: string | null;
  price?: number;
  affiliateUrl: string;
  sourceUrl?: string | null;
  description?: string | null;
  category?: string | null;
}

export async function insertProduct(db: Executor, input: NewProductInput): Promise<Product> {
  const [row] = await db
    .insert(product)
    .values({
      id: newId('product'),
      workspaceId: input.workspaceId,
      name: input.name,
      brand: input.brand ?? null,
      price: input.price ?? 0,
      affiliateUrl: input.affiliateUrl,
      sourceUrl: input.sourceUrl ?? null,
      description: input.description ?? null,
      category: input.category ?? null,
    })
    .returning();
  if (!row) throw new Error('không tạo được product');
  return row;
}

export interface UpdateProductValues {
  name?: string;
  brand?: string;
  price?: number;
  affiliateUrl?: string;
  sourceUrl?: string;
  description?: string;
  category?: string;
}

/** Cập nhật hồ sơ sản phẩm đang hoạt động; trả undefined khi không tìm thấy. */
export async function updateProduct(
  db: Executor,
  { workspaceId, productId, values }: { workspaceId: string; productId: string; values: UpdateProductValues },
): Promise<Product | undefined> {
  const [row] = await db
    .update(product)
    .set(values)
    .where(and(eq(product.id, productId), eq(product.workspaceId, workspaceId), isNull(product.archivedAt)))
    .returning();
  return row;
}

/** Lưu trữ mềm: đánh dấu `archived_at`, giữ dữ liệu để video/kịch bản cũ đọc lại được. */
export async function archiveProduct(
  db: Executor,
  { workspaceId, productId }: { workspaceId: string; productId: string },
): Promise<Product | undefined> {
  const [row] = await db
    .update(product)
    .set({ archivedAt: new Date() })
    .where(and(eq(product.id, productId), eq(product.workspaceId, workspaceId), isNull(product.archivedAt)))
    .returning();
  return row;
}
