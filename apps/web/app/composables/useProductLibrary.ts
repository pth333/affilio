// Thư viện sản phẩm dùng chung cho màn Sản phẩm và các popup tạo kịch bản/video.
// Dữ liệu lấy từ API; ảnh chính được backend join sẵn trong endpoint danh sách.
import type { LibraryProduct } from '~/types';
import type { ProductRecord } from '~/api/product';

/** Dòng thư viện có thêm thông tin ảnh để màn Sản phẩm hiển thị/sửa. */
export interface LibraryProductRow extends LibraryProduct {
  description: string | null;
  imageCount: number;
  primaryImageId: string | null;
}

export interface NewLibraryProduct {
  name: string;
  category: string;
  affiliateUrl: string;
  description?: string;
  imageUrl?: string | null;
}

export interface UpdateLibraryProduct {
  name?: string;
  category?: string | null;
  affiliateUrl?: string;
  description?: string | null;
}

/** Thông tin tối thiểu để lấy id API của sản phẩm (nhận được cả object chỉ đọc). */
export type ApiProductSyncInput = Pick<LibraryProduct, 'id' | 'name' | 'brand' | 'category' | 'affiliateUrl'>;

const products = ref<LibraryProductRow[]>([]);
const loading = ref(false);
const loaded = ref(false);
let loadPromise: Promise<void> | null = null;

/** Tên thương hiệu suy ra từ tên sản phẩm khi API chưa có trường riêng. */
function deriveBrand(name: string): string {
  return name.trim().split(/\s+/).at(-1) ?? name;
}

function toRow(product: ProductRecord): LibraryProductRow {
  return {
    id: product.id,
    name: product.name,
    brand: deriveBrand(product.name),
    category: product.category ?? 'Khác',
    price: 0,
    affiliateUrl: product.affiliateUrl,
    hasClip: false,
    color: pickAccentColor(product.name),
    imageUrl: product.imageUrl ?? null,
    clips: [],
    description: product.description,
    imageCount: product.imageCount ?? (product.imageUrl ? 1 : 0),
    primaryImageId: product.primaryImageId ?? null,
  };
}

export function useProductLibrary() {
  async function refresh(): Promise<void> {
    loading.value = true;
    try {
      const page = await productApi.getProducts({ limit: 100 });
      products.value = page.items.map(toRow);
      loaded.value = true;
    } catch {
      // interceptor đã hiện thông báo lỗi; giữ danh sách hiện tại
    } finally {
      loading.value = false;
    }
  }

  /** Tải một lần; nhiều component dùng chung sẽ nhận cùng promise. */
  async function ensureLoaded(): Promise<void> {
    if (loaded.value) return;
    if (loadPromise) return loadPromise;
    loadPromise = refresh().finally(() => {
      loadPromise = null;
    });
    return loadPromise;
  }

  async function createProduct(input: NewLibraryProduct): Promise<LibraryProductRow> {
    const created = await productApi.createProduct({
      name: input.name.trim(),
      affiliateUrl: input.affiliateUrl.trim(),
      category: input.category || undefined,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    });
    if (input.imageUrl) {
      try {
        await productApi.uploadProductImage(created.id, { dataUrl: input.imageUrl, isPrimary: true }, { silent: true });
      } catch {
        message.warning('Sản phẩm đã được tạo nhưng ảnh chưa tải lên được. Mở “Sửa” để thử lại ảnh.');
      }
    }
    await refresh();
    return products.value.find((item) => item.id === created.id) ?? toRow(created);
  }

  async function updateProduct(
    id: string,
    input: UpdateLibraryProduct,
    imageUrl?: string | null,
  ): Promise<LibraryProductRow | null> {
    await productApi.updateProduct(id, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.affiliateUrl !== undefined ? { affiliateUrl: input.affiliateUrl.trim() } : {}),
      ...(input.category !== undefined ? { category: input.category?.trim() || null } : {}),
      ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
    });
    if (imageUrl) {
      try {
        await productApi.uploadProductImage(id, { dataUrl: imageUrl, isPrimary: true }, { silent: true });
      } catch {
        message.warning('Thông tin đã lưu nhưng ảnh mới chưa tải lên được. Thử lại trong “Sửa sản phẩm”.');
      }
    }
    await refresh();
    return products.value.find((item) => item.id === id) ?? null;
  }

  async function archiveProduct(id: string): Promise<void> {
    await productApi.archiveProduct(id);
    products.value = products.value.filter((item) => item.id !== id);
  }

  async function deleteImage(productId: string, imageId: string): Promise<void> {
    await productApi.deleteProductImage(productId, imageId);
    await refresh();
  }

  /** Sản phẩm thư viện đã mang id API; giữ hàm để các form cũ không phải đổi luồng. */
  async function ensureApiProductId(product: ApiProductSyncInput): Promise<string> {
    await ensureLoaded();
    return product.id;
  }

  // Các form kịch bản/video dùng composable này ngay khi mở; tự tải một lần.
  void ensureLoaded();

  return {
    products,
    loading,
    refresh,
    ensureLoaded,
    createProduct,
    updateProduct,
    archiveProduct,
    deleteImage,
    ensureApiProductId,
  };
}
