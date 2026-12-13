<script setup lang="ts">
// Popup tạo sản phẩm: thông tin cơ bản, ảnh sản phẩm và clip quay từ điện thoại (kéo thả).
// Sản phẩm được thêm thẳng vào thư viện dùng chung (composables/useProductLibrary.ts).
import { PRODUCT_CATEGORIES } from '~/data/mock';
import type { LibraryProduct } from '~/types';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [LibraryProduct] }>();

const { addProduct, addClips } = useProductLibrary(false);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_CLIP_BYTES = 200 * 1024 * 1024;

interface ProductForm {
  name: string;
  brand: string;
  category: string;
  price: number | null;
  affiliateUrl: string;
  description: string;
  /** Data URL các ảnh sản phẩm; ảnh đầu tiên là ảnh chính. */
  imageUrls: string[];
}

/** Form trống; tách hàm để reset về đúng giá trị mặc định. */
function createEmptyForm(): ProductForm {
  return {
    name: '',
    brand: '',
    category: PRODUCT_CATEGORIES[0] ?? 'Công nghệ',
    price: null,
    affiliateUrl: '',
    description: '',
    imageUrls: [],
  };
}

const form = ref<ProductForm>(createEmptyForm());
const categoryOptions = PRODUCT_CATEGORIES.map((category) => ({ value: category, label: category }));
const clips = ref<{ key: string; file: File }[]>([]);
const draggingImage = ref(false);
const draggingClip = ref(false);
const saving = ref(false);
const readingImages = ref(false);
const imageInput = ref<HTMLInputElement | null>(null);
const clipInput = ref<HTMLInputElement | null>(null);

const canSubmit = computed(
  () =>
    form.value.name.trim().length > 0 &&
    /^https?:\/\/\S+$/i.test(form.value.affiliateUrl.trim()) &&
    !readingImages.value &&
    !saving.value,
);

function resetForm(): void {
  form.value = createEmptyForm();
  clips.value = [];
}

function removeImage(index: number): void {
  form.value.imageUrls.splice(index, 1);
}

// ── Ảnh sản phẩm: chọn/kéo thả nhiều ảnh, ảnh đầu tiên là ảnh chính.
async function applyImageFiles(files: FileList | null | undefined): Promise<void> {
  if (!files || files.length === 0) return;
  const all = Array.from(files);
  const images = all.filter(isImageFile);
  if (images.length < all.length) {
    message.warning(`Đã bỏ qua ${all.length - images.length} tệp không phải ảnh.`);
  }
  const accepted = images.filter((file) => file.size <= MAX_IMAGE_BYTES);
  if (accepted.length < images.length) {
    message.warning(`Đã bỏ qua ${images.length - accepted.length} ảnh lớn hơn 5 MB.`);
  }
  if (accepted.length === 0) return;

  readingImages.value = true;
  try {
    const results = await Promise.all(
      accepted.map(async (file) => {
        try {
          return await readFileAsDataUrl(file);
        } catch {
          return null;
        }
      }),
    );
    const dataUrls = results.filter((item): item is string => Boolean(item));
    form.value.imageUrls = [...form.value.imageUrls, ...dataUrls];
    if (dataUrls.length < accepted.length) {
      message.error('Một số ảnh không đọc được. Hãy chọn ảnh khác.');
    }
  } finally {
    readingImages.value = false;
  }
}

function handleImageChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  void applyImageFiles(input.files);
  input.value = '';
}

function handleImageDrop(event: DragEvent): void {
  draggingImage.value = false;
  void applyImageFiles(event.dataTransfer?.files);
}

// ── Clip từ điện thoại
function addClipFiles(files: FileList | null | undefined): void {
  if (!files || files.length === 0) return;
  const all = Array.from(files);
  const videos = all.filter(isVideoFile);
  if (videos.length < all.length) {
    message.warning(`Đã bỏ qua ${all.length - videos.length} tệp không phải video.`);
  }
  const accepted = videos.filter((file) => file.size <= MAX_CLIP_BYTES);
  if (accepted.length < videos.length) {
    message.warning(`Đã bỏ qua ${videos.length - accepted.length} clip lớn hơn 200 MB.`);
  }
  clips.value = [...clips.value, ...accepted.map((file) => ({ key: crypto.randomUUID(), file }))];
}

function handleClipChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  addClipFiles(input.files);
  input.value = '';
}

function handleClipDrop(event: DragEvent): void {
  draggingClip.value = false;
  addClipFiles(event.dataTransfer?.files);
}

function removeClip(key: string): void {
  clips.value = clips.value.filter((clip) => clip.key !== key);
}

/** Tạo trên API (kèm ảnh), sau đó gắn clip tạm ở client; lỗi request đã được interceptor báo. */
async function createProduct(): Promise<void> {
  if (!canSubmit.value) {
    message.warning('Nhập tên sản phẩm và link affiliate hợp lệ (bắt đầu bằng http).');
    return;
  }
  saving.value = true;
  try {
    const product = await addProduct({
      name: form.value.name,
      brand: form.value.brand,
      category: form.value.category,
      price: Number(form.value.price) || 0,
      affiliateUrl: form.value.affiliateUrl,
      description: form.value.description,
      imageDataUrls: form.value.imageUrls,
    });
    if (clips.value.length > 0) addClips(product.id, clips.value.map((clip) => clip.file));

    message.success(`Đã thêm “${product.name}” vào thư viện`);
    emit('created', product);
    resetForm();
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
    :width="700"
    :busy="saving"
    eyebrow="Sản phẩm mới"
    title="Tạo sản phẩm"
    description="Thông tin càng đầy đủ, AI càng viết kịch bản sát sản phẩm."
    @close="emit('close')"
  >
    <div class="space-y-5">
      <div class="grid gap-4 sm:grid-cols-2">
        <label class="block sm:col-span-2">
          <span class="form-label">Tên sản phẩm</span>
          <input v-model="form.name" class="field w-full" maxlength="200" placeholder="VD: Quạt mini để bàn Jisulife" :disabled="saving" />
        </label>

        <label class="block">
          <span class="form-label">Thương hiệu</span>
          <input v-model="form.brand" class="field w-full" maxlength="100" placeholder="VD: Jisulife" :disabled="saving" />
        </label>

        <label class="block">
          <span class="form-label">Danh mục</span>
          <AppSelect v-model="form.category" :options="categoryOptions" class="w-full" :disabled="saving" />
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
          <input v-model="form.affiliateUrl" type="url" class="field w-full" placeholder="https://s.shopee.vn/…" :disabled="saving" />
          <span class="form-hint">Link sản phẩm trên sàn - dùng để gắn vào caption khi đăng.</span>
        </label>

        <label class="block sm:col-span-2">
          <span class="form-label">Mô tả sản phẩm</span>
          <textarea
            v-model="form.description"
            class="field min-h-[76px] w-full"
            maxlength="5000"
            placeholder="Chất liệu, kích thước, điểm nổi bật… càng cụ thể AI càng viết sát sản phẩm."
            :disabled="saving"
          />
          <span class="form-hint">Tuỳ chọn - nhưng nên có để AI viết kịch bản đúng lợi ích sản phẩm.</span>
        </label>
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        <!-- Ảnh sản phẩm -->
        <div>
          <p class="form-label">Ảnh sản phẩm</p>
          <div
            class="rounded-xl border-2 border-dashed p-3.5 transition-colors"
            :class="draggingImage ? 'border-primary bg-primary-soft/60' : 'border-line bg-surface-2'"
            @dragover.prevent="draggingImage = true"
            @dragleave.prevent="draggingImage = false"
            @drop.prevent="handleImageDrop"
          >
            <div class="flex flex-wrap gap-2">
              <div
                v-for="(url, index) in form.imageUrls"
                :key="`${index}-${url.slice(0, 40)}`"
                class="relative size-20 overflow-hidden rounded-xl border border-line bg-surface"
              >
                <img :src="url" :alt="`Ảnh sản phẩm ${index + 1}`" class="size-full object-cover" />
                <span
                  v-if="index === 0"
                  class="absolute bottom-1 left-1 rounded bg-black/65 px-1 py-0.5 text-[0.65rem] font-medium text-white"
                >
                  Ảnh chính
                </span>
                <button
                  type="button"
                  class="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-black/60 text-white transition-colors hover:bg-bad"
                  :aria-label="`Xoá ảnh ${index + 1}`"
                  :disabled="saving"
                  @click.stop="removeImage(index)"
                >
                  <AppIcon name="x" :size="13" />
                </button>
              </div>

              <label
                class="grid size-20 cursor-pointer place-items-center rounded-xl border border-dashed border-line bg-surface-2 text-muted transition-colors hover:border-primary hover:text-primary"
                :class="{ 'pointer-events-none opacity-60': readingImages || saving }"
              >
                <span class="grid place-items-center gap-1">
                  <AppIcon
                    :name="readingImages ? 'rotate-ccw' : 'plus'"
                    :size="20"
                    :class="readingImages ? 'animate-spin' : ''"
                  />
                  <span class="text-[0.7rem]">{{ readingImages ? 'Đang đọc' : 'Thêm ảnh' }}</span>
                </span>
                <input
                  ref="imageInput"
                  type="file"
                  accept="image/*"
                  multiple
                  class="sr-only"
                  :disabled="readingImages || saving"
                  @change="handleImageChange"
                />
              </label>
            </div>

            <p class="mt-2.5 text-[0.8rem] leading-snug text-muted">
              Kéo thả nhiều ảnh hoặc bấm “Thêm ảnh” · JPG, PNG, WebP · tối đa 5 MB/ảnh.
              <span class="block">Ảnh đầu tiên là ảnh chính của sản phẩm.</span>
            </p>
          </div>
        </div>

        <!-- Clip từ điện thoại -->
        <div>
          <p class="form-label">Clip từ điện thoại</p>
          <div
            class="dropzone cursor-pointer"
            :class="draggingClip ? 'dropzone-active' : ''"
            @click="clipInput?.click()"
            @dragover.prevent="draggingClip = true"
            @dragleave.prevent="draggingClip = false"
            @drop.prevent="handleClipDrop"
          >
            <span class="mx-auto mb-2 grid size-11 place-items-center rounded-xl bg-primary-soft text-primary">
              <AppIcon name="smartphone" :size="22" />
            </span>
            <p class="font-medium">Kéo thả clip điện thoại vào đây</p>
            <p class="mt-1 text-[0.85rem] text-muted">hoặc bấm để chọn nhiều clip · MP4, MOV, WebM</p>
            <input ref="clipInput" type="file" accept="video/*" multiple class="sr-only" @click.stop @change="handleClipChange" />
          </div>

          <ul v-if="clips.length > 0" class="mt-2 space-y-2">
            <li v-for="clip in clips" :key="clip.key" class="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2">
              <AppIcon name="film" :size="16" class="text-muted" />
              <span class="min-w-0 flex-1 truncate text-[0.88rem]">{{ clip.file.name }}</span>
              <span class="shrink-0 text-[0.8rem] text-muted tabular-nums">{{ formatFileSize(clip.file.size) }}</span>
              <button
                type="button"
                class="icon-btn size-7 text-muted hover:text-bad"
                :aria-label="`Xoá ${clip.file.name}`"
                @click="removeClip(clip.key)"
              >
                <AppIcon name="x" :size="15" />
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-[0.85rem] text-muted">
          {{
            clips.length > 0
              ? `${clips.length} clip sẽ được gắn vào sản phẩm`
              : 'Clip là tuỳ chọn - có clip thật giúp video tự nhiên hơn.'
          }}
        </p>
        <div class="flex gap-2">
          <button type="button" class="btn" :disabled="saving" @click="emit('close')">Hủy</button>
          <button type="button" class="btn btn-primary" :disabled="saving" @click="createProduct">
            <AppIcon :name="saving ? 'rotate-ccw' : 'plus'" :size="16" :class="saving ? 'animate-spin' : ''" />
            {{ saving ? 'Đang tạo…' : 'Tạo sản phẩm' }}
          </button>
        </div>
      </div>
    </template>
  </AppModal>
</template>
