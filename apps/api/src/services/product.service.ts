import type { Db } from '@affilio/core';
import {
  archiveProduct as archiveProductRow,
  insertProduct,
  listProducts,
  updateProduct as updateProductRow,
  type Product,
} from '#src/repositories/product.repository.ts';
import { listProductImageSummaries } from '#src/repositories/product-image.repository.ts';
import type { UpdateProductInput } from '#src/product.schemas.ts';
import type { CreateProductInput } from '#src/schemas.ts';
import { notFound, toPage, type Page } from '#src/shared.ts';
import { mediaUrl } from '#src/services/product-image.service.ts';

/**
 * Tầng nghiệp vụ của sản phẩm. Nhận tham số đã validate từ controller, gọi repository,
 * ném AppError khi vi phạm quy tắc. Không biết gì về HTTP.
 */

export interface ProductListItem extends Product {
  /** URL ảnh chính; null khi sản phẩm chưa có ảnh. */
  imageUrl: string | null;
  primaryImageId: string | null;
  imageCount: number;
}

export interface ListProductsParams {
  workspaceId: string;
  limit: number;
  cursor?: string | undefined;
}

export async function listProductPage(db: Db, params: ListProductsParams): Promise<Page<ProductListItem>> {
  const rows = await listProducts(db, params);
  const images = await listProductImageSummaries(db, {
    workspaceId: params.workspaceId,
    productIds: rows.slice(0, params.limit).map((row) => row.id),
  });

  const byProduct = new Map<string, typeof images>();
  for (const image of images) {
    const list = byProduct.get(image.productId) ?? [];
    list.push(image);
    byProduct.set(image.productId, list);
  }

  const items = rows.map((row): ProductListItem => {
    const productImages = byProduct.get(row.id) ?? [];
    const primary = productImages.find((image) => image.isPrimary) ?? productImages[0];
    return {
      ...row,
      imageUrl: primary ? mediaUrl(primary.storageKey) : null,
      primaryImageId: primary?.imageId ?? null,
      imageCount: productImages.length,
    };
  });

  return toPage(items, params.limit);
}

export async function createProduct(db: Db, params: { workspaceId: string } & CreateProductInput): Promise<Product> {
  const { workspaceId, ...values } = params;
  return insertProduct(db, { workspaceId, ...values });
}

export async function updateProduct(
  db: Db,
  params: { workspaceId: string; productId: string; input: UpdateProductInput },
): Promise<Product> {
  const row = await updateProductRow(db, {
    workspaceId: params.workspaceId,
    productId: params.productId,
    values: params.input,
  });
  if (!row) throw notFound('Không tìm thấy sản phẩm');
  return row;
}

export async function archiveProduct(
  db: Db,
  params: { workspaceId: string; productId: string },
): Promise<void> {
  const row = await archiveProductRow(db, params);
  if (!row) throw notFound('Không tìm thấy sản phẩm');
}
