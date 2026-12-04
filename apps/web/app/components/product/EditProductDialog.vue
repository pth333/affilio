<script setup lang="ts">
// Popup sửa sản phẩm: hồ sơ cơ bản + ảnh chính. Lưu bằng PATCH /products/:id, ảnh tải lên /products/:id/images.
import { PRODUCT_CATEGORIES } from '~/data/mock';
import type { LibraryProduct, ProductImage } from '~/types';

const props = defineProps<{ open: boolean; product: LibraryProduct | null }>();
const emit = defineEmits<{ close: []; saved: [] }>();

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

interface ProductForm {
  name: string;
  brand: string;
  category: string;
  price: number | null;
  affiliateUrl: string;
  description: string;
}

const form = ref<ProductForm>(createEmptyForm());
const images = ref<ProductImage[]>([]);
const newImageDataUrl = ref<string | null>(null);
const loadingImages = ref(false);
const saving = ref(false);
const draggingImage = ref(false);

function createEmptyForm(): ProductForm {
  return { name: '', brand: '', category: PRODUCT_CATEGORIES[0] ?? 'Công nghệ', price: null, affiliateUrl: '', description: '' };
}

const primaryImage = computed(() => images.value.find((image) => image.isPrimary) ?? images.value[0] ?? null);
const previewUrl = computed(() => newImageDataUrl.value ?? primaryImage.value?.url ?? props.product?.imageUrl ?? null);
const canSubmit = computed(
  () =>
    form.value.name.trim().length > 0 &&
    /^https?:\/\/\S+$/i.test(form.value.affiliateUrl.trim()) &&
    !saving.value,
);

async function loadImages(productId: string): Promise<void> {
  loadingImages.value = true;
  try {
    const { items } = await productApi.getImages(productId);
    images.value = items;
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    loadingImages.value = false;
  }
}

// Mỗi lần mở popup: nạp lại hồ sơ từ sản phẩm đang chọn và danh sách ảnh thật.
watch(
  () => [props.open, props.product?.id] as const,
  ([open]) => {
    if (!open || !props.product) return;
    form.value = {
      name: props.product.name,
      brand: props.product.brand,
      category: props.product.category,
      price: props.product.price,
      affiliateUrl: props.product.affiliateUrl,
      description: props.product.description ?? '',
    };
    images.value = [];
    newImageDataUrl.value = null;
    void loadImages(props.product.id);
  },
  { immediate: true },
);

async function applyImageFile(file: File | null | undefined): Promise<void> {
  if (!file) return;
  if (!isImageFile(file)) {
    message.warning('Chỉ nhận tệp ảnh (JPG, PNG, WebP).');
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    message.warning('Ảnh tối đa 5 MB. Hãy chọn ảnh nhỏ hơn.');
    return;
  }
  try {
    newImageDataUrl.value = await readFileAsDataUrl(file);
  } catch {
    message.error('Không đọc được ảnh. Hãy chọn ảnh khác.');
  }
}

function handleImageChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  void applyImageFile(input.files?.[0]);
  input.value = '';
}

function handleImageDrop(event: DragEvent): void {
  draggingImage.value = false;
  void applyImageFile(event.dataTransfer?.files?.[0]);
}

function clearNewImage(): void {
  newImageDataUrl.value = null;
}

/** Xoá ảnh đang dùng khỏi sản phẩm ngay trên API; ảnh mới chọn (chưa lưu) chỉ cần bỏ chọn. */
async function removeCurrentImage(): Promise<void> {
  if (newImageDataUrl.value) {
    clearNewImage();
    return;
  }
  const target = primaryImage.value;
  if (!target || !props.product) return;
  const confirmed = await askConfirm({
    title: 'Xoá ảnh sản phẩm',
    message: 'Ảnh này sẽ bị gỡ khỏi sản phẩm. Bạn có thể tải ảnh khác thay thế.',
    confirmLabel: 'Xoá ảnh',
    tone: 'bad',
  });
  if (!confirmed) return;
  try {
    await productApi.deleteImage(props.product.id, target.id);
    images.value = images.value.filter((image) => image.id !== target.id);
    message.success('Đã xoá ảnh khỏi sản phẩm.');
  } catch {
    // interceptor đã hiện thông báo lỗi
  }
}

async function save(): Promise<void> {
  if (!canSubmit.value || !props.product) return;
  saving.value = true;
  try {
    await productApi.updateProduct(props.product.id, {
      name: form.value.name.trim(),
      brand: form.value.brand.trim() || undefined,
      price: Number(form.value.price) || 0,
      affiliateUrl: form.value.affiliateUrl.trim(),
      category: form.value.category,
      description: form.value.description.trim() || undefined,
    });
    if (newImageDataUrl.value) {
      const oldPrimary = primaryImage.value;
      if (oldPrimary) await productApi.deleteImage(props.product.id, oldPrimary.id, { silent: true }).catch(() => undefined);
      await productApi.uploadImage(props.product.id, { dataUrl: newImageDataUrl.value, isPrimary: true });
    }
    message.success(`Đã lưu “${form.value.name.trim()}”.`);
    emit('saved');
    emit('close');
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal
    :open="props.open"
    :busy="saving"
    :width="700"
    eyebrow="Sản phẩm"
    title="Sửa sản phẩm"
    description="Cập nhật thông tin để AI viết kịch bản sát sản phẩm hơn."
    @close="emit('close')"
  >
    <div class="space-y-5">
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block sm:col-span-2">
          <span class="form-label">Tên sản phẩm</span>
          <input v-model="form.name" class="field w-full" maxlength="200" :disabled="saving" />
        </label>

        <label class="block">
          <span class="form-label">Thương hiệu</span>
          <input v-model="form.brand" class="field w-full" maxlength="100" placeholder="VD: Jisulife" :disabled="saving" />
        </label>

        <label class="block">
          <span class="form-label">Danh mục</span>
          <select v-model="form.category" class="field w-full" :disabled="saving">
            <option v-for="category in PRODUCT_CATEGORIES" :key="category" :value="category">{{ category }}</option>
          </select>
        </label>

        <label class="block">
          <span class="form-label">Giá</span>
          <span class="relative block">
            <input
              v-model.number="form.price"
              type="number"
              min="0"
              step="1000"
              class="field w-full pr-8 tabular-nums"
              placeholder="289000"
              :disabled="saving"
            />
            <span class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted">đ</span>
          </span>
        </label>

        <label class="block">
          <span class="form-label">Link affiliate</span>
          <input v-model="form.affiliateUrl" type="url" class="field w-full" :disabled="saving" />
        </label>

        <label class="block sm:col-span-2">
          <span class="form-label">Mô tả</span>
          <textarea v-model="form.description" class="field min-h-[76px] w-full" maxlength="5000" :disabled="saving" />
        </label>
      </div>

      <div>
        <p class="form-label">Ảnh sản phẩm</p>
        <div
          class="flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed p-3.5 transition-colors"
          :class="draggingImage ? 'border-primary bg-primary-soft/60' : 'border-line bg-surface-2'"
          @dragover.prevent="draggingImage = true"
          @dragleave.prevent="draggingImage = false"
          @drop.prevent="handleImageDrop"
        >
          <label class="grid size-24 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-line bg-surface">
            <img v-if="previewUrl" :src="previewUrl" alt="Ảnh sản phẩm" class="size-full object-cover" />
            <span v-else class="grid place-items-center gap-1 text-muted">
              <AppIcon name="image" :size="24" />
              <span class="text-[0.75rem]">Chọn ảnh</span>
            </span>
            <input type="file" accept="image/*" class="sr-only" :disabled="saving" @change="handleImageChange" />
          </label>

          <div class="min-w-0 flex-1 text-[0.85rem]">
            <p class="font-medium">
              {{ newImageDataUrl ? 'Ảnh mới sẽ thay ảnh chính khi bấm Lưu' : 'Kéo thả ảnh vào đây hoặc bấm vào khung để chọn' }}
            </p>
            <p class="mt-1 text-muted">
              JPG, PNG, WebP · tối đa 5 MB
              <span v-if="loadingImages"> · đang tải ảnh…</span>
            </p>
            <button
              v-if="previewUrl"
              type="button"
              class="mt-2 inline-flex items-center gap-1 font-medium text-bad hover:underline"
              :disabled="saving"
              @click="removeCurrentImage"
            >
              <AppIcon name="trash-2" :size="14" /> Xoá ảnh
            </button>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <button type="button" class="btn" :disabled="saving" @click="emit('close')">Huỷ</button>
        <button type="button" class="btn btn-primary" :disabled="!canSubmit" @click="save">
          <AppIcon name="check" :size="16" /> {{ saving ? 'Đang lưu…' : 'Lưu thay đổi' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
