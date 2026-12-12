<script setup lang="ts">
// Danh sách video từ API (/api/videos), gồm cả video đang chờ AI viết kịch bản.
// Bảng dùng UTable (Nuxt UI) với giao diện chung ở utils/helpers.ts (TABLE_UI).
// Lỗi request đã được http interceptor báo bằng message.error.
import type { TableColumn } from '@nuxt/ui';
import type { VideoListItemView } from '~/api/video';
import { useApprovalWatch } from '~/composables/useApprovalWatch';
import { useReviewStore } from '~/stores/review';
import { useVideoCreateStore } from '~/stores/videoCreate';
import { STATUS_LABEL, type VideoStatus } from '~/types';
import { videoErrorMessage } from '~/utils/helpers';

definePageMeta({ title: 'Video' });

/** Approved/rendering chỉ nằm trong Hộp thư duyệt; video vào mục Video khi đã render xong. */
const HIDDEN_IN_VIDEO: readonly VideoStatus[] = ['approved', 'rendering'];
const FILTERABLE_STATUSES: readonly VideoStatus[] = [
  'pending_review', 'ready', 'published', 'rejected_auto', 'rejected', 'needs_changes', 'failed',
];
const statusOptions = [
  { value: '', label: 'Tất cả trạng thái' },
  ...FILTERABLE_STATUSES.map((status) => ({ value: status, label: STATUS_LABEL[status] })),
];

// Bộ lọc status lấy từ URL (?status=...); select chỉ ghi URL, watch bên dưới tự áp lại và tải.
const route = useRoute();
const router = useRouter();
const channelFilter = useChannelFilter();

function statusFromQuery(value: unknown): VideoStatus | '' {
  const parsed = parseVideoStatusQuery(value);
  return parsed && FILTERABLE_STATUSES.includes(parsed) ? parsed : '';
}

const statusVideo = ref<VideoStatus | ''>(statusFromQuery(route.query.status));
const items = ref<VideoListItemView[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const loadFailed = ref(false);
const retryingId = ref<string | null>(null);
let latestRequest = 0;

const { watchApproval } = useApprovalWatch();
const reviewStore = useReviewStore();
const videoCreate = useVideoCreateStore();

/** Ẩn video đang duyệt/render khỏi mục Video; chúng vẫn hiện trong Hộp thư duyệt tới khi ready. */
const visibleItems = computed(() => items.value.filter((video) => !HIDDEN_IN_VIDEO.includes(video.status)));

const columns: TableColumn<VideoListItemView>[] = [
  { accessorKey: 'productName', header: 'Sản phẩm' },
  { accessorKey: 'status', header: 'Trạng thái', meta: { class: { th: 'w-52', td: 'w-52' } } },
  {
    accessorKey: 'updatedAt',
    header: 'Cập nhật',
    meta: { class: { th: 'hidden w-44 sm:table-cell', td: 'hidden w-44 text-muted sm:table-cell' } },
  },
  { id: 'actions', header: 'Hành động', meta: { class: { th: 'w-28 text-right', td: 'w-28 text-right' } } },
];

async function loadVideos(reset = true, silent = false): Promise<void> {
  const request = ++latestRequest;
  loading.value = true;
  loadFailed.value = false;
  try {
    const page = await videoApi.getVideos(
      { status: statusVideo.value || undefined, channelId: channelFilter.value || undefined,
        cursor: reset ? undefined : (cursor.value ?? undefined), limit: 30 },
      { silent },
    );
    if (request !== latestRequest) return;
    items.value = reset ? page.items : [...items.value, ...page.items];
    cursor.value = page.nextCursor;
  } catch (err) {
    if (request === latestRequest) loadFailed.value = true;
    if (silent) console.warn('[videos] làm mới ngầm thất bại', err);
  } finally {
    if (request === latestRequest) loading.value = false;
  }
}

/** Đổi bộ lọc chỉ ghi lên URL; watch bên dưới là nơi duy nhất áp lại bộ lọc và tải danh sách. */
function applyStatus(value: VideoStatus | ''): void {
  void router.replace({ query: { ...route.query, status: value } });
}

function onStatusChange(value: string | number): void {
  applyStatus(statusFromQuery(value));
}

/** Video nháp mới đang ở trạng thái "chờ xử lý": bỏ lọc để người dùng thấy ngay kết quả. */
function handleVideoCreated(): void {
  if (statusVideo.value === '') void loadVideos();
  else applyStatus('');
}

/**
 * Tạo lại video lỗi:
 * - Còn phiên bản → duyệt lại để Temporal render lại bản cuối.
 * - Chưa có phiên bản (lỗi ở bước viết kịch bản) → tạo video mới từ cùng sản phẩm.
 */
async function retryVideo(item: VideoListItemView): Promise<void> {
  if (retryingId.value) return;
  retryingId.value = item.id;
  // Phản hồi ngay ở cột trạng thái: đổi sang "Đang tạo lại…" thay vì chờ API/SSE.
  const previousStatus = item.status;
  item.status = 'queued';
  try {
    if (item.currentVersionId) {
      await videoApi.submitReview(item.id, { versionId: item.currentVersionId, decision: 'approve' });
      watchApproval(item.id, item.productName);
      message.success(`Đã gửi tạo lại video cho “${item.productName}” - đang render lại bản cuối.`);
    } else {
      const created = await videoApi.createVideo({ productId: item.productId, templateId: item.templateId ?? undefined, channelId: item.channelId ?? undefined });
      watchApproval(created.video.id, item.productName);
      message.success(`Đã tạo video mới cho “${item.productName}” - AI đang viết kịch bản.`);
    }
    // Bỏ lọc để thấy video vừa tạo/đang render; nếu đang xem tất cả thì tải lại tại chỗ.
    if (statusVideo.value === '') await loadVideos(true, true);
    else applyStatus('');
    await reviewStore.refreshInbox();
    // Giữ spinner tới khi SSE/list cập nhật trạng thái thật (hoặc tối đa 20 giây).
    setTimeout(() => {
      if (retryingId.value === item.id) retryingId.value = null;
    }, 20_000);
  } catch {
    // Lỗi: trả trạng thái cũ để người dùng thấy vẫn là video lỗi và thử lại được.
    item.status = previousStatus;
    retryingId.value = null;
  }
}

// URL là nguồn duy nhất: mở trang, back/forward hay đổi bộ lọc đều đi qua đúng một watch này.
watch(
  [() => route.query.status, channelFilter],
  ([value]) => {
    statusVideo.value = statusFromQuery(value);
    items.value = [];
    cursor.value = null;
    void loadVideos();
  },
);

// Popup tạo video dùng chung toàn app: khi tạo xong thì tải lại/bỏ lọc để thấy video mới.
watch(
  () => videoCreate.createdCount,
  (count, previous) => {
    if (count > previous) handleVideoCreated();
  },
);

// SSE: video đổi trạng thái (tạo nháp, render, duyệt…) thì làm mới danh sách — không polling.
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleRefresh(): void {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void loadVideos(true, true);
  }, 500);
}

useRealtimeEvents((event) => {
  if (event.type === 'video') scheduleRefresh();
});

onMounted(() => {
  void loadVideos();
});
onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <PageHeader
    title="Video"
    description="Theo dõi video từ lúc chờ viết kịch bản đến khi bản xem trước sẵn sàng. Bản xem trước và video đang render có trong Hộp thư duyệt."
  >
    <template #actions>
      <button class="btn btn-primary" @click="videoCreate.show()">
        <AppIcon name="plus" :size="17" /> Tạo video
      </button>
    </template>
  </PageHeader>

  <section class="card overflow-hidden">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
      <div>
        <h2 class="text-[1.1rem] font-semibold">Danh sách video</h2>
        <p class="text-[0.85rem] text-muted">Trang này tự làm mới khi còn video đang xử lý.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <AppSelect
          :model-value="statusVideo"
          :options="statusOptions"
          class="min-w-[170px]"
          aria-label="Lọc trạng thái video"
          @update:model-value="onStatusChange"
        />
        <button class="btn btn-sm h-9" :disabled="loading" @click="loadVideos()">
          <AppIcon name="rotate-ccw" :size="15" /> Làm mới
        </button>
      </div>
    </div>

    <div v-if="loadFailed" class="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4" role="alert">
      <p class="text-bad">Không tải được danh sách video.</p>
      <button type="button" class="btn btn-sm" @click="loadVideos()">Thử lại</button>
    </div>

    <UTable
      v-if="!loadFailed || visibleItems.length"
      :data="visibleItems"
      :columns="columns"
      :ui="TABLE_UI"
      :loading="loading"
      :meta="{ class: { tr: 'hover:bg-hover' } }"
    >
      <template #productName-cell="{ row }">
        <div class="flex items-center gap-3">
          <ProductThumb
            :name="row.original.productName"
            :color="pickAccentColor(row.original.productName)"
            :image-url="row.original.productImageUrl ?? null"
            :size="38"
          />
          <div class="min-w-0">
            <NuxtLink :to="{ path: '/review', query: { video: row.original.id } }" class="font-medium hover:text-primary">
              {{ row.original.productName }}
            </NuxtLink>
            <div v-if="row.original.channelName" class="text-[0.8rem] text-muted">Kênh · {{ row.original.channelName }}</div>
            <div v-if="row.original.scriptId" class="text-[0.8rem] text-primary" :title="row.original.scriptId">
              Kịch bản {{ row.original.scriptId.slice(-8) }}
            </div>
            <div class="text-[0.8rem] text-muted">{{ row.original.id }}</div>
            <div v-if="row.original.failedReason" class="text-[0.85rem] text-bad">
              {{ row.original.failedStep === 'drafting' ? 'AI chưa viết được kịch bản. Bạn có thể thử tạo lại video.' : videoErrorMessage(row.original.failedReason) }}
            </div>
          </div>
        </div>
      </template>

      <template #status-cell="{ row }">
        <span v-if="retryingId === row.original.id" class="inline-flex items-center gap-1.5 text-[0.82rem] text-muted">
          <AppIcon name="rotate-ccw" :size="13" class="animate-spin" />
          Đang tạo lại…
        </span>
        <StatusBadge v-else :status="row.original.status" />
      </template>

      <template #updatedAt-cell="{ row }">
        {{ formatDateTime(row.original.updatedAt) }}
      </template>

      <template #actions-cell="{ row }">
        <div class="flex items-center justify-end gap-1">
          <button
            v-if="row.original.status === 'failed'"
            type="button"
            class="icon-btn size-8 text-warn hover:bg-warn-soft disabled:opacity-40"
            :title="row.original.currentVersionId ? 'Tạo lại video' : 'Tạo video mới từ sản phẩm này'"
            :aria-label="row.original.currentVersionId ? 'Tạo lại video' : 'Tạo video mới từ sản phẩm này'"
            :disabled="retryingId !== null"
            @click="retryVideo(row.original)"
          >
            <AppIcon
              name="rotate-ccw"
              :size="17"
              :class="retryingId === row.original.id ? 'animate-spin' : ''"
            />
          </button>
          <NuxtLink
            :to="{ path: '/review', query: { video: row.original.id } }"
            class="icon-btn size-8 text-primary hover:bg-primary-soft"
            :title="row.original.status === 'pending_review' || row.original.status === 'failed' ? 'Duyệt video' : 'Xem video'"
            :aria-label="row.original.status === 'pending_review' || row.original.status === 'failed' ? 'Duyệt video' : 'Xem video'"
          >
            <AppIcon name="inbox" :size="17" />
          </NuxtLink>
        </div>
      </template>

      <template #loading>
        <span class="inline-flex items-center gap-2 text-muted">
          <AppIcon name="rotate-ccw" :size="16" class="animate-spin" /> Đang tải…
        </span>
      </template>

      <template #empty>
        <div class="flex flex-col items-center gap-3 text-center">
          <span class="grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary">
            <AppIcon name="film" :size="26" />
          </span>
          <div>
            <p class="font-semibold text-fg">Chưa có video nào ở đây</p>
            <p class="mt-1 text-[0.9rem] text-muted">Chọn kịch bản có sẵn, hoặc giao AI viết kịch bản mới cho sản phẩm.</p>
          </div>
          <button class="btn btn-primary btn-sm" @click="videoCreate.show()">
            <AppIcon name="sparkles" :size="15" /> Tạo video
          </button>
        </div>
      </template>
    </UTable>

    <div v-if="cursor" class="border-t border-line px-5 py-3">
      <button class="btn btn-sm" :disabled="loading" @click="loadVideos(false)">Xem thêm</button>
    </div>
  </section>
</template>
