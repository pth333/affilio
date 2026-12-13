// Endpoint sản phẩm — đổi đường dẫn chỉ cần sửa ở file này. Nuxt tự import `productApi`.
// Lỗi tự hiện bằng message.error; truyền config { silent: true } nếu muốn tự xử lý ở chỗ gọi.
import type { AxiosRequestConfig } from 'axios';
import type { Page, PageParams, Product, ProductImage } from '~/types';
import { http } from '~/utils/http';
import { dataUrlBytes, dataUrlMime, tryPresignUpload, type PresignResponse } from '~/utils/upload';

export interface ProductListParams extends PageParams {
  cursor?: string;
  q?: string;
  category?: string;
}

export interface ProductBody {
  name: string;
  brand?: string;
  price?: number;
  affiliateUrl: string;
  description?: string;
  category?: string;
}

/** Sửa hồ sơ: gửi trường nào sửa trường đó. */
export type UpdateProductBody = Partial<ProductBody>;

const PRODUCTS = '/products';

export const productApi = {
  getProducts: (params: ProductListParams = {}, config?: AxiosRequestConfig) =>
    http.get<Page<Product>>(PRODUCTS, { ...config, params }),
  getCategories: (config?: AxiosRequestConfig) => http.get<{ items: string[] }>(`${PRODUCTS}/categories`, config),
  createProduct: (body: ProductBody, config?: AxiosRequestConfig) => http.post<Product>(PRODUCTS, body, config),
  updateProduct: (id: string, body: UpdateProductBody, config?: AxiosRequestConfig) =>
    http.patch<void>(`${PRODUCTS}/${id}`, body, config),
  /** Lưu trữ mềm: sản phẩm biến khỏi thư viện, dữ liệu cũ vẫn giữ. */
  archiveProduct: (id: string, config?: AxiosRequestConfig) => http.delete<void>(`${PRODUCTS}/${id}`, config),
  getImages: (id: string, config?: AxiosRequestConfig) =>
    http.get<{ items: ProductImage[] }>(`${PRODUCTS}/${id}/images`, config),
  /** Upload ảnh: presign (browser → R2) trước, fallback về base64 relay khi local/lỗi. */
  uploadImage: async (
    id: string,
    body: { dataUrl: string; alt?: string; isPrimary?: boolean },
    config?: AxiosRequestConfig,
  ): Promise<ProductImage> => {
    const confirmBody = {
      ...(body.alt !== undefined ? { alt: body.alt } : {}),
      ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
    };
    let uploaded: ProductImage | null = null;
    const done = await tryPresignUpload(
      body.dataUrl,
      () =>
        http.post<PresignResponse>(
          `${PRODUCTS}/${id}/images/presign`,
          { contentType: dataUrlMime(body.dataUrl), sizeBytes: dataUrlBytes(body.dataUrl) },
          config,
        ),
      async (presign) => {
        uploaded = await http.post<ProductImage>(`${PRODUCTS}/${id}/images/confirm`, { key: presign.key, ...confirmBody }, config);
      },
    );
    if (done && uploaded) return uploaded;
    return http.post<ProductImage>(`${PRODUCTS}/${id}/images`, body, config);
  },
  deleteImage: (id: string, imageId: string, config?: AxiosRequestConfig) =>
    http.delete<void>(`${PRODUCTS}/${id}/images/${imageId}`, config),
};
