// Thư viện sản phẩm dùng chung cho màn Sản phẩm và các popup tạo video/kịch bản.
// Dữ liệu đọc từ API /products; clip quay tay vẫn tạm giữ ở client vì chưa có API lưu clip sản phẩm.
import type { LibraryProduct, Product, ProductClip } from '~/types';

const products = ref<LibraryProduct[]>([]);
const loading = ref(false);
const loaded = ref(false);
/** Clip kéo-thả trong phiên làm việc; chưa có backend nên không bền qua lần tải trang. */
const localClips = shallowReactive(new Map<string, ProductClip[]>());
/** Lần tải đầu tiên dùng chung, tránh mỗi popup gọi API một lần. */
let initialLoad: Promise<void> | null = null;
let refreshId = 0;

function fallbackBrand(name: string): string {
  return name.split(/\s+/).at(-1) ?? name;
}

export function toLibraryProduct(product: Product): LibraryProduct {
  const clips = localClips.get(product.id) ?? [];
  return {
    id: product.id,
    name: product.name,
    brand: product.brand?.trim() || fallbackBrand(product.name),
    category: product.category ?? 'Khác',
    price: product.price ?? 0,
    affiliateUrl: product.affiliateUrl,
    hasClip: clips.length > 0,
    color: pickAccentColor(product.name),
    description: product.description,
    imageUrl: product.imageUrl ?? null,
    aiScriptStatus: product.aiScriptStatus ?? null,
    clips,
  };
}

/** Nạp danh mục cho bộ chọn sản phẩm và gợi ý theo kênh. */
async function refresh({ silent = false }: { silent?: boolean } = {}): Promise<void> {
  const requestId = ++refreshId;
  loading.value = true;
  try {
    const items: Product[] = [];
    let cursor: string | undefined;
    do {
      const result = await productApi.getProducts({ limit: 100, cursor }, { silent });
      items.push(...result.items);
      cursor = result.nextCursor ?? undefined;
    } while (cursor && requestId === refreshId);
    if (requestId === refreshId) {
      products.value = items.map(toLibraryProduct);
      loaded.value = true;
    }
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    if (requestId === refreshId) loading.value = false;
  }
}

/** Nạp lần đầu khi có component dùng thư viện (SPA: chỉ chạy ở client). */
function ensureLoaded(): void {
  if (!import.meta.client || loaded.value || initialLoad) return;
  initialLoad = refresh().finally(() => {
    initialLoad = null;
  });
}

export interface NewLibraryProduct {
  name: string;
  brand?: string;
  category: string;
  price: number;
  affiliateUrl: string;
  description?: string;
  /** Data URL các ảnh vừa chọn; ảnh đầu tiên là ảnh chính. */
  imageDataUrls?: string[];
}

export function localProductClipCount(): number {
  return [...localClips.values()].reduce((total, clips) => total + clips.length, 0);
}

/** Thông tin tối thiểu để lấy id API của sản phẩm (giữ tên hàm cho nơi gọi cũ). */
export type ApiProductSyncInput = Pick<LibraryProduct, 'id'>;

export function useProductLibrary(load = true) {
  if (load) ensureLoaded();

  /** Tạo sản phẩm trên API (kèm ảnh nếu có) rồi thêm lên đầu thư viện. */
  async function addProduct(input: NewLibraryProduct): Promise<LibraryProduct> {
    const created = await productApi.createProduct({
      name: input.name.trim(),
      brand: input.brand?.trim() || undefined,
      price: input.price,
      affiliateUrl: input.affiliateUrl.trim(),
      category: input.category,
      description: input.description?.trim() || undefined,
    });
    let imageUrl: string | null = null;
    const imageDataUrls = input.imageDataUrls ?? [];
    for (const [index, dataUrl] of imageDataUrls.entries()) {
      const image = await productApi.uploadImage(created.id, {
        dataUrl,
        isPrimary: index === 0,
      });
      if (index === 0) imageUrl = image.url;
    }
    const product = toLibraryProduct({ ...created, imageUrl });
    products.value = [product, ...products.value];
    if (loading.value) void refresh({ silent: true });
    return product;
  }

  /** Gắn clip vừa kéo thả vào sản phẩm; trả về số clip đã thêm (chưa lưu lên API). */
  function addClips(productId: string, files: File[]): number {
    const product = products.value.find((item) => item.id === productId);
    if (!product) return 0;
    const clips: ProductClip[] = files.map((file) => ({
      id: `clip-${crypto.randomUUID()}`,
      name: file.name,
      size: file.size,
      url: URL.createObjectURL(file),
    }));
    const merged = [...(localClips.get(productId) ?? []), ...clips];
    localClips.set(productId, merged);
    product.clips = merged;
    product.hasClip = merged.length > 0;
    return clips.length;
  }

  /** Sản phẩm trong thư viện đều là bản ghi API nên id dùng được ngay để tạo video/kịch bản. */
  async function ensureApiProductId(product: ApiProductSyncInput): Promise<string> {
    return product.id;
  }

  return { products, loading, loaded, refresh, ensureLoaded, addProduct, addClips, ensureApiProductId };
}
