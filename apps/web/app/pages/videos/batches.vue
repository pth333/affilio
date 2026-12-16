<script setup lang="ts">
import type { VideoBatchDetail, VideoBatchItem, VideoBatchSummary } from '~/api/videoBatch';
import { useVideoCreateStore } from '~/stores/videoCreate';
import { STATUS_LABEL, type VideoStatus } from '~/types';
import { createLatestRequest } from '~/utils/latestRequest';

definePageMeta({ title: 'Lô video' });

const BATCH_LABEL: Record<VideoBatchSummary['status'], string> = {
  open: 'Chờ khởi chạy',
  running: 'Đang xử lý',
  done: 'Đã xử lý xong',
  cancelled: 'Đã hủy',
};
const PREVIEW_REVIEW_STATUSES = new Set<VideoStatus>([
  'pending_review', 'approved', 'rendering', 'ready', 'published', 'rejected', 'needs_changes', 'revising',
]);

const route = useRoute();
const createVideo = useVideoCreateStore();
const selectedBatch = computed(() => typeof route.query.batch === 'string' ? route.query.batch : '');
const page = useRoutePage();
const { items, pagination, loading, failed, refresh } = useServerPage(
  page, (page, silent) => videoBatchApi.list({ page, limit: 15 }, { silent }),
);
const detail = shallowRef<VideoBatchDetail | null>(null);
const detailLoading = ref(false);
const detailFailed = ref(false);
const starting = ref(false);
const request = createLatestRequest();

function itemState(item: VideoBatchItem): VideoBatchItem['status'] {
  if (!item.videoId) return 'failed';
  if (item.status === 'done' || item.status === 'failed') return item.status;
  if (item.videoStatus === 'failed' || item.videoStatus === 'rejected_auto') return 'failed';
  if (item.videoStatus && PREVIEW_REVIEW_STATUSES.has(item.videoStatus)) return 'done';
  return item.videoStatus === 'queued' ? 'queued' : 'running';
}

const progress = computed(() => {
  const counts = { queued: 0, running: 0, done: 0, failed: 0 };
  for (const item of detail.value?.items ?? []) counts[itemState(item)]++;
  return counts;
});

async function refreshDetail(): Promise<void> {
  const latest = request.begin();
  const id = selectedBatch.value;
  detailLoading.value = Boolean(id);
  if (!id) return;
  try {
    const current = await videoBatchApi.detail(id, { silent: true });
    if (!latest()) return;
    detail.value = current;
    detailFailed.value = false;
  } catch {
    if (latest()) detailFailed.value = true;
  } finally {
    if (latest()) detailLoading.value = false;
  }
}

watch(selectedBatch, () => {
  detail.value = null;
  detailFailed.value = false;
  void refreshDetail();
}, { immediate: true });

async function startBatch(id: string): Promise<void> {
  if (starting.value) return;
  starting.value = true;
  try {
    const result = await videoBatchApi.start(id);
    if (result.started) message.success('Đã gửi lô vào hàng chờ xử lý.');
    else message.warning('Dịch vụ xử lý chưa nhận lô. Bạn có thể thử lại sau.');
    await Promise.all([refresh(true), refreshDetail()]);
  } catch {
    // Interceptor đã báo lỗi.
  } finally {
    starting.value = false;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  timer = setInterval(() => {
    if (document.hidden) return;
    if (!loading.value && items.value.some((item) => item.status === 'open' || item.status === 'running')) void refresh(true);
    if (!detailLoading.value && (detail.value?.status === 'open' || detail.value?.status === 'running')) void refreshDetail();
  }, 5_000);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  request.invalidate();
});
</script>

<template>
  <PageHeader title="Lô video" description="Theo dõi từng video từ khi chờ xử lý đến khi có bản xem trước để duyệt.">
    <template #actions>
      <NuxtLink to="/videos" class="btn">Danh sách video</NuxtLink>
      <button class="btn btn-primary" type="button" @click="createVideo.show({ mode: 'batch' })">
        <AppIcon name="plus" :size="17" /> Tạo lô video
      </button>
    </template>
  </PageHeader>

  <div class="grid items-start gap-5 lg:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]">
    <section class="card overflow-hidden">
      <h2 class="border-b border-line px-5 py-4 font-semibold">Danh sách lô</h2>
      <p v-if="failed" class="p-5 text-muted" role="alert">
        Không tải được danh sách lô. <button type="button" class="text-primary underline" @click="refresh()">Thử lại</button>
      </p>
      <p v-else-if="!items.length" class="p-5 text-muted">{{ loading ? 'Đang tải danh sách…' : 'Chưa có lô video.' }}</p>
      <ul v-else class="divide-y divide-line">
        <li v-for="item in items" :key="item.id">
          <NuxtLink :to="{ query: { ...route.query, batch: item.id } }" class="block px-5 py-3 hover:bg-hover"
            :class="{ 'bg-hover': selectedBatch === item.id }"
            :aria-current="selectedBatch === item.id ? 'true' : undefined">
            <span class="block break-words font-medium">{{ item.name }}</span>
            <span class="text-sm text-muted">{{ item.total }} video · {{ BATCH_LABEL[item.status] }}</span>
            <span class="block text-xs text-muted">{{ formatDateTime(item.createdAt) }}</span>
          </NuxtLink>
        </li>
      </ul>
      <AppPagination :pagination="pagination" :disabled="loading || failed" @change="page = $event" />
    </section>

    <section class="card overflow-hidden">
      <p v-if="detailFailed && !detail" class="p-5 text-muted" role="alert">
        Không tải được chi tiết lô. <button type="button" class="text-primary underline" @click="refreshDetail()">Thử lại</button>
      </p>
      <p v-else-if="!detail" class="p-5 text-muted">{{ selectedBatch ? 'Đang tải chi tiết…' : 'Chọn một lô để xem tiến độ.' }}</p>
      <template v-else>
        <div class="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 class="break-words font-semibold">{{ detail.name }}</h2>
            <p class="text-sm text-muted">
              {{ BATCH_LABEL[detail.status] }} · {{ progress.done }} có bản xem trước · {{ progress.failed }} lỗi hoặc không đạt
              <template v-if="progress.queued || progress.running"> · {{ progress.queued }} đang chờ · {{ progress.running }} đang xử lý</template>
            </p>
          </div>
          <button v-if="detail.status === 'open'" type="button" class="btn btn-sm" :disabled="starting" @click="startBatch(detail.id)">Khởi chạy lô</button>
        </div>
        <p v-if="detailFailed" class="px-5 py-2 text-sm text-muted" role="status">Chưa cập nhật được tiến độ mới nhất.</p>
        <ul class="divide-y divide-line">
          <li v-for="item in detail.items" :key="item.productId" class="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <div>
              <p class="font-medium">{{ item.productName }}</p>
              <p class="text-sm text-muted">
                {{ item.videoStatus ? STATUS_LABEL[item.videoStatus] : 'Video đã bị xóa' }}
                <template v-if="item.status === 'failed' && item.videoStatus && !['failed', 'rejected_auto'].includes(item.videoStatus)"> · Không dựng được bản xem trước trong lô</template>
              </p>
              <p v-if="itemState(item) === 'failed' && item.failedReason" class="text-sm text-muted">{{ videoErrorMessage(item.failedReason) }}</p>
            </div>
            <NuxtLink v-if="item.videoId" :to="`/videos/${item.videoId}`" class="btn btn-sm">Xem video</NuxtLink>
          </li>
        </ul>
      </template>
    </section>
  </div>
</template>
