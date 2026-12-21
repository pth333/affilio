<script setup lang="ts">
import type { ScriptTemplate } from '~/types';

const props = defineProps<{
  fixedTemplate?: Pick<ScriptTemplate, 'id' | 'name'>;
  forVideo?: boolean;
  forBatch?: boolean;
  channelId?: string;
  productId?: string;
  submitDisabled?: boolean;
}>();
const emit = defineEmits<{ cancel: []; submitted: [count: number, batchId?: string]; 'update:busy': [boolean] }>();

const { products, ensureApiProductId } = useProductLibrary();

/** Khớp giới hạn `productIds.max(20)` của API kịch bản. */
const MAX_PRODUCTS = 20;

const templates = ref<ScriptTemplate[]>([]);
const templateId = ref('');
const fromIdea = ref(false);
const idea = ref('');
const loadingTemplates = ref(false);
const keyword = ref('');
const selectedIds = ref<string[]>(props.productId ? [props.productId] : []);
const batchName = ref('');
const submitting = ref(false);
let batchRequestId: string | undefined;

watch(submitting, (value) => emit('update:busy', value));

const template = computed(() => props.fixedTemplate ?? templates.value.find((item) => item.id === templateId.value) ?? null);
const hasBrief = computed(() => fromIdea.value ? Boolean(idea.value.trim()) : Boolean(template.value));
const selectedProducts = computed(() => products.value.filter((item) => selectedIds.value.includes(item.id)));
const reachedLimit = computed(() => selectedIds.value.length >= MAX_PRODUCTS);
const resultLabel = computed(() => props.forVideo ? 'video' : 'kịch bản');
const isVideoBatch = computed(() => props.forVideo && (props.forBatch || selectedProducts.value.length > 1));

const filteredProducts = computed(() => {
  const query = keyword.value.trim().toLowerCase();
  if (!query) return products.value;
  return products.value.filter((item) => `${item.name} ${item.brand} ${item.category}`.toLowerCase().includes(query));
});

function toggleProduct(id: string): void {
  if (selectedIds.value.includes(id)) selectedIds.value = selectedIds.value.filter((item) => item !== id);
  else if (!reachedLimit.value) selectedIds.value = [...selectedIds.value, id];
}

async function loadTemplates(): Promise<void> {
  loadingTemplates.value = true;
  try {
    const { items } = await templateApi.getTemplates();
    templates.value = items;
    templateId.value = items[0]?.id ?? '';
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    loadingTemplates.value = false;
  }
}

onMounted(() => {
  if (!props.fixedTemplate) void loadTemplates();
});

async function requestVideos(productIds: string[], templateId: string): Promise<void> {
  const [productId] = productIds;
  if (!productId) return;
  const channelId = props.channelId;
  if (!isVideoBatch.value) {
    await videoApi.createVideo({ productId, templateId, channelId });
    emit('submitted', 1);
    return;
  }

  batchRequestId ??= crypto.randomUUID();
  batchName.value = batchName.value.trim() || `Lô video ${formatDateTime(new Date())}`;
  const result = await videoBatchApi.create({ requestId: batchRequestId, name: batchName.value, productIds, templateId, channelId });
  if (result.started) message.success(`Đã gửi lô ${productIds.length} video. Bản xem trước sẽ vào Hộp thư duyệt.`);
  else message.warning('Đã lưu lô video. Dịch vụ xử lý chưa nhận lô, bạn có thể khởi chạy lại tại màn Lô video.');
  batchRequestId = undefined;
  emit('submitted', productIds.length, result.id);
}

async function submit(): Promise<void> {
  const formatId = template.value?.id;
  if (selectedProducts.value.length === 0 || !hasBrief.value || submitting.value || props.submitDisabled) return;
  submitting.value = true;
  try {
    if (props.forVideo) {
      if (!formatId) return;
      await requestVideos(selectedProducts.value.map(({ id }) => id), formatId);
      return;
    }
    const productIds = await Promise.all(selectedProducts.value.map((item) => ensureApiProductId(item)));
    const { items } = await scriptApi.requestAi(fromIdea.value
      ? { productIds, idea: idea.value.trim() }
      : { productIds, templateId: formatId! });
    const started = items.filter((item) => item.workflowId !== null).length;
    if (started < items.length) {
      message.warning(
        `Đã giao ${started}/${items.length} kịch bản; số còn lại lỗi khi khởi chạy - bấm “AI viết lại” ở mục Kịch bản.`,
      );
    } else {
      message.success(
        `AI đang viết ${items.length} kịch bản ở nền. Xong sẽ hiện ở mục Kịch bản - sau đó chuyển sang màn Video nếu muốn tạo video.`,
      );
    }
    emit('submitted', items.length);
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <section>
      <div class="flex items-baseline justify-between gap-2">
        <p class="form-label mb-0">Sản phẩm</p>
        <button v-if="selectedIds.length" type="button"
          class="text-[0.82rem] font-semibold text-primary hover:underline" :disabled="submitting"
          @click="selectedIds = []">
          Bỏ chọn ({{ selectedIds.length }})
        </button>
      </div>
      <p class="mb-2 text-[0.82rem] text-muted">
        Chọn tối đa {{ MAX_PRODUCTS }} sản phẩm. Mỗi sản phẩm sẽ có một {{ resultLabel }} riêng.
      </p>
      <div class="relative mb-2">
        <AppIcon name="search" :size="16"
          class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input v-model="keyword" class="field w-full pl-9" type="search"
          placeholder="Tìm theo tên, thương hiệu, danh mục…" />
      </div>
      <ul class="max-h-[260px] space-y-2 overflow-y-auto pr-1">
        <li v-for="item in filteredProducts" :key="item.id">
          <label class="flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors" :class="selectedIds.includes(item.id) ? 'border-primary bg-primary-soft/60' : 'border-line hover:border-primary/40 hover:bg-hover'
            ">
            <input class="size-5 shrink-0 accent-(--primary)" type="checkbox" :checked="selectedIds.includes(item.id)"
              :disabled="submitting || (reachedLimit && !selectedIds.includes(item.id))"
              @change="toggleProduct(item.id)" />
            <ProductThumb :name="item.name" :color="item.color" :image-url="item.imageUrl ?? null" :size="44" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ item.name }}</span>
              <span class="block truncate text-[0.82rem] text-muted">{{ item.category }} · {{ item.brand }}</span>
            </span>
            <span class="shrink-0 font-semibold tabular-nums">{{ formatCurrency(item.price) }}</span>
          </label>
        </li>
        <li v-if="filteredProducts.length === 0"
          class="rounded-xl border border-dashed border-line px-4 py-8 text-center text-muted">
          Không tìm thấy sản phẩm phù hợp.
          <NuxtLink to="/products" @click="emit('cancel')" class="font-semibold text-primary hover:underline">Thêm sản
            phẩm</NuxtLink>
        </li>
      </ul>
    </section>

    <section v-if="isVideoBatch">
      <label class="form-label" for="video-batch-name">Tên lô video</label>
      <input id="video-batch-name" v-model="batchName" class="field w-full" maxlength="120"
        placeholder="Để trống để dùng ngày giờ tạo" :disabled="submitting" />
    </section>

    <fieldset v-if="!props.fixedTemplate && !props.forVideo" :disabled="submitting">
      <legend class="form-label">Cách viết kịch bản</legend>
      <div class="flex flex-wrap gap-4 text-sm">
        <label class="flex cursor-pointer items-center gap-2">
          <input v-model="fromIdea" type="radio" :value="false" /> Theo định dạng
        </label>
        <label class="flex cursor-pointer items-center gap-2">
          <input v-model="fromIdea" type="radio" :value="true" /> Từ ý tưởng
        </label>
      </div>
    </fieldset>

    <section v-if="fromIdea">
      <label class="form-label" for="story-idea">Ý tưởng câu chuyện</label>
      <textarea id="story-idea" v-model="idea" class="field w-full" rows="4" maxlength="1500" :disabled="submitting"
        placeholder="Ví dụ: Sắp đến Giáng sinh. Kể một câu chuyện vui về món quà bị gửi nhầm." />
      <p class="form-hint">Chỉ cần một chủ đề. AI sẽ nghĩ nhân vật, tình huống và cách đưa từng sản phẩm vào câu chuyện.</p>
    </section>
    <section v-else-if="!props.fixedTemplate">
      <p class="form-label">Định dạng kịch bản</p>
      <p v-if="loadingTemplates" class="text-[0.85rem] text-muted">Đang tải định dạng…</p>
      <p v-else-if="templates.length === 0" class="text-[0.85rem] text-muted">Chưa có định dạng nào - kiểm tra API
        `/api/templates`.</p>
      <div v-else class="grid gap-2 sm:grid-cols-2">
        <button v-for="item in templates" :key="item.id" type="button"
          class="rounded-xl border p-3 text-left transition-colors" :class="templateId === item.id
              ? 'border-primary bg-primary-soft/60 ring-2 ring-primary/20'
              : 'border-line hover:border-primary/40 hover:bg-hover'
            " :aria-pressed="templateId === item.id" :disabled="submitting" @click="templateId = item.id">
          <span class="block text-[0.92rem] leading-snug font-semibold">{{ item.name }}</span>
          <span class="mt-1 block text-[0.78rem] leading-snug text-muted">{{ templateOutline(item) }}</span>
          <span class="mt-1 block text-[0.75rem] text-muted">{{ item.content.tone }}</span>
        </button>
      </div>
    </section>

    <div class="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <p class="text-[0.88rem] text-muted">
        <template v-if="fromIdea">
          {{ selectedIds.length ? `${selectedIds.length} kịch bản từ ý tưởng` : 'Chọn ít nhất một sản phẩm.' }}
        </template>
        <template v-else-if="selectedIds.length && template">
          {{ selectedIds.length }} {{ resultLabel }}
          <template v-if="!props.fixedTemplate">theo định dạng <strong class="text-fg">{{ template.name }}</strong></template>
        </template>
        <template v-else>{{ props.fixedTemplate ? 'Chọn ít nhất một sản phẩm.' : 'Chọn ít nhất một sản phẩm và một định dạng.' }}</template>
      </p>
      <div class="flex gap-2">
        <button type="button" class="btn" :disabled="submitting" @click="emit('cancel')">Huỷ</button>
        <button type="button" class="btn btn-primary" :disabled="submitting || selectedProducts.length === 0 || !hasBrief || submitDisabled"
          @click="submit">
          <AppIcon name="sparkles" :size="16" :class="submitting ? 'animate-pulse' : ''" />
          {{ submitting ? 'Đang gửi…' : `${isVideoBatch ? 'Tạo lô video' : props.forVideo ? 'Tạo video' : 'Gửi AI viết kịch bản'} (${selectedIds.length})` }}
        </button>
      </div>
    </div>
  </div>
</template>
