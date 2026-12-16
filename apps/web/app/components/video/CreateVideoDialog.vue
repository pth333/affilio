<script setup lang="ts">
import type { ScriptListItemView } from '~/api/script';
import { PLATFORM_LABEL } from '~/types';

const props = defineProps<{ open: boolean; preset: { channelId?: string; productId?: string; mode?: 'batch' } }>();
const emit = defineEmits<{ close: []; created: [count: number, showVideos?: boolean, batchId?: string] }>();

type Tab = 'existing' | 'ai';

/** Giới hạn số video tạo một lần để không dồn quá nhiều workflow cùng lúc. */
const MAX_SCRIPTS = 20;
const MAX_NARRATION_BYTES = 10 * 1024 * 1024;

const { activeChannels, status: channelStatus, refresh: refreshChannels } = useChannels();
const filterChannel = useChannelFilter();
const channelOptions = computed(() => [
  { value: '', label: 'Không gán kênh' },
  ...activeChannels.value.map((channel) => ({ value: channel.id, label: channel.name, description: PLATFORM_LABEL[channel.platform] })),
]);
const channelChoice = ref<string | null>(null);
const channelId = computed({
  get: () => channelChoice.value ?? activeChannels.value.find((channel) => channel.id === filterChannel.value)?.id ?? '',
  set: (id: string) => { channelChoice.value = id; },
});
const tab = ref<Tab>('existing');
const scripts = ref<ScriptListItemView[]>([]);
const loadingScripts = ref(false);
const keyword = ref('');
const selectedIds = ref<string[]>([]);
const expandedProductId = ref<string | null>(null);
const submitting = ref(false);
const aiBusy = ref(false);
const narrationFile = ref<File | null>(null);
const narrationError = ref('');
const narrationPreview = ref('');

function narrationFormat(file: File): 'mp3' | 'wav' | 'm4a' | null {
  const ext = file.name.split('.').pop()?.toLowerCase();
  return ext === 'mp3' || ext === 'wav' || ext === 'm4a' ? ext : null;
}

function chooseNarration(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  narrationError.value = !narrationFormat(file) ? 'Chọn tệp MP3, WAV hoặc M4A.'
    : !file.size || file.size > MAX_NARRATION_BYTES ? 'Tệp lời thoại phải có nội dung và tối đa 10 MB.' : '';
  if (!narrationError.value) narrationFile.value = file;
}

function clearNarration(): void {
  narrationFile.value = null;
  narrationError.value = '';
}

watch(narrationFile, (file, _, onCleanup) => {
  narrationPreview.value = file ? URL.createObjectURL(file) : '';
  if (narrationPreview.value) {
    const url = narrationPreview.value;
    onCleanup(() => URL.revokeObjectURL(url));
  }
});

const busy = computed(() => submitting.value || aiBusy.value);
const selectedChannel = computed(() => activeChannels.value.find((channel) => channel.id === channelId.value));
const channelUnavailable = computed(() => Boolean(channelId.value && !selectedChannel.value));
const reachedLimit = computed(() => selectedIds.value.length >= (narrationFile.value ? 1 : MAX_SCRIPTS));
const scriptGroups = computed(() => {
  const query = keyword.value.trim().toLowerCase();
  const groups = new Map<string, { product: ScriptListItemView; scripts: ScriptListItemView[]; selectedCount: number }>();
  for (const item of scripts.value) {
    let group = groups.get(item.productId);
    if (!group) {
      group = { product: item, scripts: [], selectedCount: 0 };
      groups.set(item.productId, group);
    }
    if (selectedIds.value.includes(item.id)) group.selectedCount++;
    const searchFields = [item.productName, item.templateName, item.openingNarration, item.id];
    if (!query || searchFields.some((value) => value?.toLowerCase().includes(query))) group.scripts.push(item);
  }
  return [...groups.values()].filter((group) => group.scripts.length > 0);
});

function toggleScript(id: string): void {
  if (selectedIds.value.includes(id)) selectedIds.value = selectedIds.value.filter((item) => item !== id);
  else if (!reachedLimit.value) selectedIds.value = [...selectedIds.value, id];
}

async function loadScripts(): Promise<void> {
  loadingScripts.value = true;
  try {
    const page = await scriptApi.getScripts({ status: 'ready', limit: 100 });
    scripts.value = page.items;
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    loadingScripts.value = false;
  }
}

watch(
  () => props.open,
  (open) => {
    clearNarration();
    if (!open) return;
    tab.value = props.preset.productId || props.preset.mode === 'batch' ? 'ai' : 'existing';
    channelChoice.value = props.preset.channelId ?? null;
    void refreshChannels({ dedupe: 'defer' });
    keyword.value = '';
    selectedIds.value = [];
    expandedProductId.value = null;
    if (props.preset.mode !== 'batch') void loadScripts();
  },
  { immediate: true },
);

async function submit(): Promise<void> {
  const chosen = scripts.value.filter((item) => selectedIds.value.includes(item.id));
  if (chosen.length === 0 || submitting.value || channelUnavailable.value) return;
  const recording = narrationFile.value;
  const format = recording && narrationFormat(recording);
  if (recording && (!format || chosen.length !== 1)) return;
  submitting.value = true;
  try {
    const narration = recording && format
      ? { format, base64: (await readFileAsDataUrl(recording)).split(',')[1] ?? '' }
      : undefined;
    // Tự báo lỗi gộp (silent) thay vì để interceptor bắn từng toast một.
    const results = await Promise.allSettled(
      chosen.map((item) => {
        if (!item.currentVersionId) return Promise.reject(new Error('Kịch bản chưa có phiên bản'));
        return scriptApi.createVideo(item.id, {
          versionId: item.currentVersionId, channelId: selectedChannel.value?.id, ...(narration ? { narration } : {}),
        }, { silent: true, ...(narration ? { timeout: 120_000 } : {}) });
      }),
    );
    const failures = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return [];
      const error = getErrorMessage(result.reason);
      if (recording) return [error];
      const item = chosen[index];
      return [`${item?.productName ?? ''} · ${item?.id.slice(-8) ?? ''}: ${error}`];
    });
    const created = results.length - failures.length;
    if (failures.length === 0) {
      message.success(`Đã tạo ${created} video - AI đang dựng preview, xong sẽ vào Hộp thư duyệt.`);
    } else if (recording) {
      narrationError.value = failures.join(' · ');
    } else {
      console.warn('[create-video] một số kịch bản tạo video lỗi', failures);
      message.warning(`Tạo được ${created}/${results.length} video. Lỗi: ${failures.join(' · ')}`);
    }
    if (created > 0) {
      emit('created', created);
      emit('close');
    } else {
      // Giữ popup mở để người dùng bỏ chọn kịch bản lỗi; tải lại vì có thể kịch bản vừa đổi phiên bản.
      await loadScripts();
    }
  } catch (error) {
    narrationError.value = getErrorMessage(error);
  } finally {
    submitting.value = false;
  }
}

function handleAiSubmitted(count: number, batchId?: string): void {
  emit('created', count, true, batchId);
  emit('close');
}
</script>

<template>
  <AppModal
    :open="props.open"
    :busy="busy"
    :width="820"
    eyebrow="Video mới"
    :title="preset.mode === 'batch' ? 'Tạo lô video' : 'Tạo video'"
    :description="preset.mode === 'batch' ? 'Chọn sản phẩm và một định dạng chung để AI viết kịch bản và dựng bản xem trước.' : 'Chọn kịch bản có sẵn hoặc giao AI viết và dựng bản xem trước.'"
    @close="emit('close')"
  >
    <div class="space-y-5">
      <!-- Kênh đăng video -->
      <section>
        <label class="form-label" for="video-channel">Kênh sáng tạo</label>
        <AppSelect
          v-model="channelId"
          button-id="video-channel"
          aria-label="Kênh sáng tạo"
          :options="channelOptions"
          :disabled="busy"
          class="w-full"
          button-class="h-11 font-medium"
        />
        <p v-if="selectedChannel" class="form-hint flex flex-wrap items-center gap-x-2 gap-y-1">
          <AppIcon name="layers" :size="14" class="text-primary" />
          <span>{{ [selectedChannel.account, selectedChannel.category, selectedChannel.series, selectedChannel.tone].filter(Boolean).join(' · ') || PLATFORM_LABEL[selectedChannel.platform] }}</span>
          <span v-if="selectedChannel.followers !== null">· {{ formatNumber(selectedChannel.followers) }} người theo dõi</span>
        </p>
        <p v-else-if="channelStatus === 'error'" class="form-hint" role="alert">
          Không tải được danh sách kênh. <button type="button" class="text-primary underline" @click="refreshChannels()">Thử lại</button>
        </p>
        <p v-else-if="channelStatus !== 'success'" class="form-hint" role="status">Đang tải kênh…</p>
        <p v-else-if="channelUnavailable" class="form-hint">Kênh đã chọn không còn hoạt động. Hãy chọn kênh khác.</p>
        <p v-else-if="activeChannels.length === 0" class="form-hint">Chưa có kênh đang hoạt động.</p>
      </section>

      <div v-if="preset.mode !== 'batch'" class="flex gap-1 rounded-xl bg-hover p-1" role="tablist">
        <button
          type="button"
          role="tab"
          class="flex-1 rounded-lg px-3 py-2 text-[0.9rem] font-semibold transition-colors"
          :class="tab === 'existing' ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg'"
          :aria-selected="tab === 'existing'"
          :disabled="busy"
          @click="tab = 'existing'"
        >
          Từ kịch bản có sẵn
        </button>
        <button
          type="button"
          role="tab"
          class="flex-1 rounded-lg px-3 py-2 text-[0.9rem] font-semibold transition-colors"
          :class="tab === 'ai' ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg'"
          :aria-selected="tab === 'ai'"
          :disabled="busy"
          @click="tab = 'ai'"
        >
          AI viết kịch bản mới
        </button>
      </div>

      <!-- Từ kịch bản có sẵn -->
      <section v-if="tab === 'existing'">
        <div class="flex items-baseline justify-between gap-2">
          <p class="form-label mb-0">Kịch bản sẵn sàng</p>
          <button
            v-if="selectedIds.length"
            type="button"
            class="text-[0.82rem] font-semibold text-primary hover:underline"
            :disabled="submitting"
            @click="selectedIds = []"
          >
            Bỏ chọn ({{ selectedIds.length }})
          </button>
        </div>
        <p class="mb-2 text-[0.82rem] text-muted">Chọn tối đa {{ MAX_SCRIPTS }} kịch bản. Mỗi kịch bản sẽ tạo một video.</p>
        <div class="relative mb-2">
          <AppIcon name="search" :size="16" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input v-model="keyword" class="field w-full pl-9" type="search" placeholder="Tìm theo sản phẩm, định dạng hoặc câu mở đầu…" />
        </div>
        <p v-if="loadingScripts && scripts.length === 0" class="py-6 text-center text-[0.85rem] text-muted">Đang tải kịch bản…</p>
        <ul v-else class="max-h-[340px] space-y-2 overflow-y-auto pr-1">
          <li
            v-for="{ product, scripts: productScripts, selectedCount } in scriptGroups"
            :key="product.productId"
            class="overflow-hidden rounded-xl border border-line"
          >
            <button
              type="button"
              class="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
              :aria-expanded="expandedProductId === product.productId"
              :aria-controls="`video-scripts-${product.productId}`"
              @click="expandedProductId = expandedProductId === product.productId ? null : product.productId"
            >
              <ProductThumb
                :name="product.productName"
                :color="pickAccentColor(product.productName)"
                :image-url="product.productImageUrl ?? null"
                :size="32"
              />
              <span class="min-w-0 flex-1">
                <span class="block font-semibold">{{ product.productName }}</span>
                <span class="block text-[0.8rem] text-muted">{{ productScripts.length }} kịch bản</span>
              </span>
              <span v-if="selectedCount" class="shrink-0 text-[0.8rem] font-semibold text-primary">Đã chọn {{ selectedCount }}</span>
              <AppIcon
                name="chevron-down"
                :size="16"
                class="shrink-0 text-muted transition-transform"
                :class="{ 'rotate-180': expandedProductId === product.productId }"
              />
            </button>
            <ul
              v-show="expandedProductId === product.productId"
              :id="`video-scripts-${product.productId}`"
              class="space-y-2 border-t border-line p-2"
            >
              <li v-for="item in productScripts" :key="item.id">
                <label
                  class="flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors"
                  :class="selectedIds.includes(item.id) ? 'border-primary bg-primary-soft/60' : 'border-line hover:border-primary/40 hover:bg-hover'"
                >
                  <input
                    class="mt-0.5 size-5 shrink-0 accent-(--primary)"
                    type="checkbox"
                    :checked="selectedIds.includes(item.id)"
                    :disabled="submitting || (reachedLimit && !selectedIds.includes(item.id))"
                    @change="toggleScript(item.id)"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block font-medium">{{ item.templateName ?? 'Kịch bản' }}</span>
                    <span v-if="item.openingNarration" class="mt-1 line-clamp-2 text-[0.9rem]" :title="item.openingNarration">
                      “{{ item.openingNarration }}”
                    </span>
                    <span class="mt-1 flex flex-wrap gap-x-2 text-[0.78rem] text-muted">
                      <span>{{ item.origin === 'ai' ? 'AI viết' : 'Tự viết' }}</span>
                      <span>Tạo lúc {{ formatDateTime(item.createdAt) }}</span>
                      <span>{{ item.videoCount }} video</span>
                      <span :title="item.id">Mã {{ item.id.slice(-8) }}</span>
                    </span>
                  </span>
                  <span v-if="isNewScript(item)" class="badge bg-primary text-white">Mới</span>
                </label>
              </li>
            </ul>
          </li>
          <li v-if="scriptGroups.length === 0" class="rounded-xl border border-dashed border-line px-4 py-8 text-center text-muted">
            {{ scripts.length === 0 ? 'Chưa có kịch bản nào sẵn sàng.' : 'Không tìm thấy kịch bản phù hợp.' }}
            <button type="button" class="font-semibold text-primary hover:underline" @click="tab = 'ai'">Giao AI viết</button>
            hoặc
            <NuxtLink to="/scripts" class="font-semibold text-primary hover:underline">tự viết ở mục Kịch bản</NuxtLink>.
          </li>
        </ul>

        <div class="mt-4 space-y-2 border-t border-line pt-4">
          <label for="video-recorded-narration" class="form-label mb-0">Giọng đọc của tôi <span class="font-normal text-muted">(tuỳ chọn)</span></label>
          <p id="video-recorded-narration-hint" class="text-[0.82rem] text-muted">
            Chọn một kịch bản và tải bản thu đọc toàn bộ lời thoại theo thứ tự cảnh. MP3, WAV hoặc M4A, tối đa 10 MB và 3 phút.
          </p>
          <input id="video-recorded-narration" type="file" accept=".mp3,.wav,.m4a" aria-describedby="video-recorded-narration-hint"
            class="block w-full text-sm file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-2 disabled:opacity-50"
            :disabled="busy || selectedIds.length > 1" @change="chooseNarration" />
          <div v-if="narrationFile" class="flex items-center gap-2 text-sm">
            <span class="min-w-0 flex-1 truncate" :title="narrationFile.name">{{ narrationFile.name }}</span>
            <button type="button" class="btn btn-sm" :disabled="busy" @click="clearNarration">Bỏ bản thu</button>
          </div>
          <audio v-if="narrationPreview" :src="narrationPreview" controls preload="metadata" class="w-full" aria-label="Nghe thử bản thu lời thoại" />
          <p v-if="narrationError" class="text-sm text-bad" role="alert">{{ narrationError }}</p>
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p class="text-[0.88rem] text-muted">
            {{ selectedIds.length ? `${selectedIds.length} video sẽ được tạo.` : 'Chọn ít nhất một kịch bản.' }}
          </p>
          <div class="flex gap-2">
            <button type="button" class="btn" :disabled="submitting" @click="emit('close')">Huỷ</button>
            <button type="button" class="btn btn-primary" :disabled="submitting || selectedIds.length === 0 || channelUnavailable" @click="submit">
              <AppIcon
                :name="submitting ? 'rotate-ccw' : 'film'"
                :size="16"
                :class="submitting ? 'animate-spin' : ''"
              />
              {{ submitting ? 'Đang tạo video…' : `Tạo video (${selectedIds.length})` }}
            </button>
          </div>
        </div>
      </section>

      <!-- AI viết kịch bản mới -->
      <AiScriptForm v-else-if="open" v-model:busy="aiBusy" for-video :for-batch="preset.mode === 'batch'"
        :channel-id="selectedChannel?.id" :product-id="preset.productId"
        :submit-disabled="channelUnavailable" @cancel="emit('close')" @submitted="handleAiSubmitted" />
    </div>
  </AppModal>
</template>
