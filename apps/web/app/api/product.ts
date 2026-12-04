// Endpoint sản phẩm — đổi đường dẫn chỉ cần sửa ở file này. Nuxt tự import `productApi`.
// Lỗi tự hiện bằng message.error; truyền config { silent: true } nếu muốn tự xử lý ở chỗ gọi.
import type { AxiosRequestConfig } from 'axios';
import type { Page } from '~/types';
import { http } from '~/utils/http';

export interface ProductListParams {
  cursor?: string;
  limit?: number;
}

/** Dòng sản phẩm API trả về; ảnh chính được join sẵn ở endpoint danh sách. */
export interface ProductRecord {
  id: string;
  name: string;
  affiliateUrl: string;
  description: string | null;
  category: string | null;
  /** Có ở endpoint danh sách; endpoint tạo/cập nhật có thể chưa trả. */
  imageUrl?: string | null;
  primaryImageId?: string | null;
  imageCount?: number;
  createdAt?: string;
}

export interface ProductImageItem {
  id: string;
  assetId: string;
  url: string;
  alt: string | null;
  position: number;
  isPrimary: boolean;
  mime: string;
}

export interface CreateProductBody {
  name: string;
  affiliateUrl: string;
  description?: string;
  category?: string;
}

export type UpdateProductBody = {
  name?: string;
  affiliateUrl?: string;
  description?: string | null;
  category?: string | null;
  sourceUrl?: string | null;
};

const PRODUCTS = '/products';

export const productApi = {
  getProducts: (params: ProductListParams = {}, config?: AxiosRequestConfig) =>
    http.get<Page<ProductRecord>>(PRODUCTS, { ...config, params }),
  createProduct: (body: CreateProductBody, config?: AxiosRequestConfig) =>
    http.post<ProductRecord>(PRODUCTS, body, config),
  updateProduct: (id: string, body: UpdateProductBody, config?: AxiosRequestConfig) =>
    http.patch<ProductRecord>(`${PRODUCTS}/${id}`, body, config),
  archiveProduct: (id: string, config?: AxiosRequestConfig) => http.delete<void>(`${PRODUCTS}/${id}`, config),

  getProductImages: (id: string, config?: AxiosRequestConfig) =>
    http.get<{ items: ProductImageItem[] }>(`${PRODUCTS}/${id}/images`, config),
  uploadProductImage: (
    id: string,
    body: { dataUrl: string; alt?: string; isPrimary?: boolean },
    config?: AxiosRequestConfig,
  ) => http.post<ProductImageItem>(`${PRODUCTS}/${id}/images`, body, config),
  deleteProductImage: (id: string, imageId: string, config?: AxiosRequestConfig) =>
    http.delete<void>(`${PRODUCTS}/${id}/images/${imageId}`, config),
};
