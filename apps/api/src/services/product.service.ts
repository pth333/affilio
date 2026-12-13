import type { Db, ScriptStatus } from '@affilio/core';
import {
  archiveProduct as archiveProductRow,
  insertProduct,
  countProducts,
  listProducts,
  listProductCategories,
  updateProduct as updateProductRow,
  type Product,
} from '#src/repositories/product.repository.ts';
import { productAiScriptStatusMap } from '#src/repositories/script.repository.ts';
import { primaryImageUrlMap } from '#src/services/product-image.service.ts';
import type { CreateProductInput, ProductListQuery, UpdateProductInput } from '#src/schemas.ts';
import { notFound, readListPage, type Page } from '#src/shared.ts';

/**
 * Tầng nghiệp vụ của sản phẩm. Nhận tham số đã validate từ controller, gọi repository,
 * ném AppError khi vi phạm quy tắc. Không biết gì về HTTP.
 */

/** Sản phẩm trong danh sách kèm URL ảnh chính để bảng có thumbnail. */
export interface ProductListItem extends Product {
  imageUrl: string | null;
  aiScriptStatus: ScriptStatus | null;
}

export type ListProductsParams = ProductListQuery & { workspaceId: string };

export function getProductCategories(db: Db, workspaceId: string) {
  return listProductCategories(db, workspaceId);
}

export async function listProductPage(db: Db, params: ListProductsParams): Promise<Page<ProductListItem>> {
  const page = await readListPage(params, () => countProducts(db, params),
    (offset) => listProducts(db, params, offset));
  const productIds = page.items.map((item) => item.id);
  const [imageUrls, scriptStatuses] = await Promise.all([
    primaryImageUrlMap(db, productIds),
    productAiScriptStatusMap(db, params.workspaceId, productIds),
  ]);
  const items = page.items.map((item) => ({
    ...item,
    imageUrl: imageUrls.get(item.id) ?? null,
    aiScriptStatus: scriptStatuses.get(item.id) ?? null,
  }));
  return { ...page, items };
}

export async function createProduct(db: Db, params: { workspaceId: string } & CreateProductInput): Promise<Product> {
  const { workspaceId, ...values } = params;
  return insertProduct(db, { workspaceId, ...values });
}

/** Sửa hồ sơ sản phẩm đang hoạt động; 404 khi sản phẩm không tồn tại hoặc đã lưu trữ. */
export async function updateProduct(
  db: Db,
  { workspaceId, productId, input }: { workspaceId: string; productId: string; input: UpdateProductInput },
): Promise<Product> {
  const updated = await updateProductRow(db, { workspaceId, productId, values: input });
  if (!updated) throw notFound('Không tìm thấy sản phẩm');
  return updated;
}

/** Lưu trữ mềm sản phẩm: biến khỏi danh sách nhưng giữ để kịch bản/video cũ còn đọc được. */
export async function archiveProduct(
  db: Db,
  { workspaceId, productId }: { workspaceId: string; productId: string },
): Promise<void> {
  const archived = await archiveProductRow(db, { workspaceId, productId });
  if (!archived) throw notFound('Không tìm thấy sản phẩm');
}
