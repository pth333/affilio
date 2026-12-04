<script setup lang="ts">
// Popup sửa sản phẩm: cập nhật thông tin, thay ảnh chính hoặc xoá ảnh hiện tại.
// Ảnh mới được upload với isPrimary=true; API tự bỏ cờ ảnh chính của ảnh cũ.
import { PRODUCT_CATEGORIES } from '~/data/mock';
import type { LibraryProductRow } from '~/composables/useProductLibrary';

const props = defineProps<{ open: boolean; product: LibraryProductRow | null }>();
const emit = defineEmits<{ close: []; updated: [] }>();

const { updateProduct, deleteImage } = useProductLibrary();

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const name = ref('');
const category = ref('');
const affiliateUrl = ref('');
const description = ref('');
const newImage = ref<string | null>(null);
const removeCurrentImage = ref(false);
const submitting = ref(false);
const draggingImage = ref(false);

const categories = computed(() => {
  const values = [...PRODUCT_CATEGORIES];
  if (props.product?.category && !values.includes(props.product.category)) values.push(props.product.category);
  return values;
});

const currentImageUrl = computed(() => {
  if (newImage.value) return newImage.value;
  if (removeCurrentImage.value) return null;
  return props.product?.imageUrl ?? null;
});

const canSave = computed(
  () =>
    !submitting.value &&
    name.value.trim().length > 0 &&
    /^https?:\/\/\S+$/i.test(affiliateUrl.value.trim()),
);

function resetFromProduct(): void {
  name.value = props.product?.name ?? '';
  category.value = props.product?.category ?? PRODUCT_CATEGORIES[0] ?? 'Công nghệ';
  affiliateUrl.value = props.product?.affiliateUrl ?? '';
  description.value = props.product?.description ?? '';
  newImage.value = null;
  removeCurrentImage.value = false;
}

watch(
  () => [props.open, props.product?.id] as const,
  ([open]) => {
    if (open) resetFromProduct();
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
    newImage.value = await readFileAsDataUrl(file);
    removeCurrentImage.value = false;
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

function removeImage(): void {
  newImage.value = null;
  removeCurrentImage.value = true;
}

async function save(): Promise<void> {
  const product = props.product;
  if (!product || !canSave.value) return;
  submitting.value = true;
  try {
    if (removeCurrentImage.value && product.primaryImageId) {
      await deleteImage(product.id, product.primaryImageId);
    }
    await updateProduct(
      product.id,
      {
        name: name.value,
        category: category.value,
        affiliateUrl: affiliateUrl.value,
        description: description.value,
      },
      newImage.value,
    );
    message.success('Đã cập nhật sản phẩm.');
    emit('updated');
    emit('close');
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :open="props.open"
    :width="700"
    :busy="submitting"
    eyebrow="Sản phẩm"
    title="Sửa sản phẩm"
    description="Cập nhật thông tin và ảnh chính dùng cho thư viện/kịch bản."
    @close="emit('close')"
  >
    <div v-if="props.product" class="space-y-5">
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block sm:col-span-2">
          <span class="form-label">Tên sản phẩm</span>
          <input v-model="name" class="field w-full" maxlength="200" :disabled="submitting" />
        </label>

        <label class="block">
          <span class="form-label">Danh mục</span>
          <select v-model="category" class="field w-full" :disabled="submitting">
            <option v-for="item in categories" :key="item" :value="item">{{ item }}</option>
          </select>
        </label>

        <label class="block">
          <span class="form-label">Link affiliate</span>
          <input v-model="affiliateUrl" type="url" class="field w-full" :disabled="submitting" />
        </label>

        <label class="block sm:col-span-2">
          <span class="form-label">Mô tả <span class="font-normal text-muted">(tuỳ chọn)</span></span>
          <textarea
            v-model="description"
            rows="3"
            maxlength="5000"
            class="field h-auto w-full py-2 leading-snug"
            :disabled="submitting"
          />
        </label>
      </div>

      <div>
        <p class="form-label">Ảnh chính</p>
        <div
          class="flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed p-3.5 transition-colors"
          :class="draggingImage ? 'border-primary bg-primary-soft/60' : 'border-line bg-surface-2'"
          @dragover.prevent="draggingImage = true"
          @dragleave.prevent="draggingImage = false"
          @drop.prevent="handleImageDrop"
        >
          <label class="grid size-24 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-line bg-surface">
            <img v-if="currentImageUrl" :src="currentImageUrl" alt="Ảnh sản phẩm" class="size-full object-cover" />
            <span v-else class="grid place-items-center gap-1 text-muted">
              <AppIcon name="image" :size="24" />
              <span class="text-[0.75rem]">Chọn ảnh</span>
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              class="sr-only"
              :disabled="submitting"
              @change="handleImageChange"
            />
          </label>

          <div class="min-w-0 flex-1 text-[0.85rem]">
            <p class="font-medium">Kéo thả ảnh mới hoặc bấm vào khung để chọn</p>
            <p class="mt-1 text-muted">JPG, PNG, WebP · tối đa 5 MB</p>
            <button
              v-if="currentImageUrl || props.product.primaryImageId"
              type="button"
              class="mt-2 inline-flex items-center gap-1 font-medium text-bad hover:underline"
              :disabled="submitting"
              @click="removeImage"
            >
              <AppIcon name="trash-2" :size="14" /> Xoá ảnh
            </button>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn" :disabled="submitting" @click="emit('close')">Huỷ</button>
        <button type="button" class="btn btn-primary" :disabled="!canSave" @click="save">
          <AppIcon :name="submitting ? 'rotate-ccw' : 'check'" :size="16" :class="submitting ? 'animate-spin' : ''" />
          {{ submitting ? 'Đang lưu…' : 'Lưu thay đổi' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
