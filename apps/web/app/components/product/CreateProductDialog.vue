<script setup lang="ts">
// Popup tạo sản phẩm: thông tin cơ bản + ảnh sản phẩm (kéo thả hoặc chọn tệp).
// Sản phẩm được tạo qua API; ảnh được upload ngay sau khi có id.
import { PRODUCT_CATEGORIES } from '~/data/mock';
import type { LibraryProductRow } from '~/composables/useProductLibrary';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [LibraryProductRow] }>();

const { createProduct } = useProductLibrary();

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

interface ProductForm {
  name: string;
  category: string;
  affiliateUrl: string;
  description: string;
  imageUrl: string | null;
}

/** Form trống; tách hàm để reset về đúng giá trị mặc định. */
function createEmptyForm(): ProductForm {
  return {
    name: '',
    category: PRODUCT_CATEGORIES[0] ?? 'Công nghệ',
    affiliateUrl: '',
    description: '',
    imageUrl: null,
  };
}

const form = ref<ProductForm>(createEmptyForm());
const submitting = ref(false);
const draggingImage = ref(false);
const imageInput = ref<HTMLInputElement | null>(null);

const canSubmit = computed(
  () =>
    !submitting.value &&
    form.value.name.trim().length > 0 &&
    /^https?:\/\/\S+$/i.test(form.value.affiliateUrl.trim()),
);

function resetForm(): void {
  form.value = createEmptyForm();
}

function clearImage(): void {
  form.value.imageUrl = null;
}

// ── Ảnh sản phẩm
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
    form.value.imageUrl = await readFileAsDataUrl(file);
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

async function create(): Promise<void> {
  if (!canSubmit.value) {
    message.warning('Nhập tên sản phẩm và link affiliate hợp lệ (bắt đầu bằng http).');
    return;
  }
  submitting.value = true;
  try {
    const product = await createProduct({
      name: form.value.name,
      category: form.value.category,
      affiliateUrl: form.value.affiliateUrl,
      description: form.value.description,
      imageUrl: form.value.imageUrl,
    });
    message.success(`Đã thêm “${product.name}” vào thư viện`);
    emit('created', product);
    resetForm();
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
    eyebrow="Sản phẩm mới"
    title="Tạo sản phẩm"
    description="Thông tin càng đầy đủ, AI càng viết kịch bản sát sản phẩm."
    @close="emit('close')"
  >
    <div class="space-y-5">
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block sm:col-span-2">
          <span class="form-label">Tên sản phẩm</span>
          <input
            v-model="form.name"
            class="field w-full"
            maxlength="200"
            placeholder="VD: Quạt mini để bàn Jisulife"
            :disabled="submitting"
          />
        </label>

        <label class="block">
          <span class="form-label">Danh mục</span>
          <select v-model="form.category" class="field w-full" :disabled="submitting">
            <option v-for="category in PRODUCT_CATEGORIES" :key="category" :value="category">{{ category }}</option>
          </select>
        </label>

        <label class="block">
          <span class="form-label">Link affiliate</span>
          <input
            v-model="form.affiliateUrl"
            type="url"
            class="field w-full"
            placeholder="https://s.shopee.vn/…"
            :disabled="submitting"
          />
        </label>

        <label class="block sm:col-span-2">
          <span class="form-label">Mô tả <span class="font-normal text-muted">(tuỳ chọn)</span></span>
          <textarea
            v-model="form.description"
            rows="3"
            maxlength="5000"
            class="field h-auto w-full py-2 leading-snug"
            placeholder="Điểm nổi bật, lợi ích, đối tượng phù hợp…"
            :disabled="submitting"
          />
        </label>
      </div>

      <!-- Ảnh sản phẩm -->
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
            <img v-if="form.imageUrl" :src="form.imageUrl" alt="Ảnh sản phẩm" class="size-full object-cover" />
            <span v-else class="grid place-items-center gap-1 text-muted">
              <AppIcon name="image" :size="24" />
              <span class="text-[0.75rem]">Chọn ảnh</span>
            </span>
            <input
              ref="imageInput"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              class="sr-only"
              :disabled="submitting"
              @change="handleImageChange"
            />
          </label>

          <div class="min-w-0 flex-1 text-[0.85rem]">
            <p class="font-medium">Kéo thả ảnh vào đây hoặc bấm vào khung để chọn</p>
            <p class="mt-1 text-muted">JPG, PNG, WebP · tối đa 5 MB</p>
            <button
              v-if="form.imageUrl"
              type="button"
              class="mt-2 inline-flex items-center gap-1 font-medium text-bad hover:underline"
              :disabled="submitting"
              @click="clearImage"
            >
              <AppIcon name="trash-2" :size="14" /> Xoá ảnh
            </button>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-[0.85rem] text-muted">Ảnh sẽ được tải lên ngay sau khi tạo sản phẩm.</p>
        <div class="flex gap-2">
          <button type="button" class="btn" :disabled="submitting" @click="emit('close')">Huỷ</button>
          <button type="button" class="btn btn-primary" :disabled="!canSubmit" @click="create">
            <AppIcon :name="submitting ? 'rotate-ccw' : 'plus'" :size="16" :class="submitting ? 'animate-spin' : ''" />
            {{ submitting ? 'Đang tạo…' : 'Tạo sản phẩm' }}
          </button>
        </div>
      </div>
    </template>
  </AppModal>
</template>
