<script setup lang="ts">
// Cột trái Hộp thư duyệt: video chờ duyệt + video lỗi (để duyệt lại), chọn để xem/sửa.
import { FINAL_RENDER_STATUSES, VIDEO_STATUSES } from '#affilio-state';
import { STATUS_LABEL, type Pagination, type VideoListItem, type VideoStatus } from '~/types';
import type { InboxGroup } from '~/stores/review';
import { videoErrorMessage } from '~/utils/helpers';

const props = defineProps<{
  videos: VideoListItem[];
  failedVideos: VideoListItem[];
  renderingVideos: VideoListItem[];
  otherVideos: VideoListItem[];
  /** Bộ lọc mục "Trạng thái khác" (do trang giữ trong URL). */
  otherStatus: VideoStatus | '';
  selectedId: string;
  count: number;
  pagination: Partial<Record<InboxGroup, Pagination>>;
  loading: boolean;
  selectedIds: string[];
  allSelected: boolean;
  selectedCount: number;
  bulkBusy: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{
  select: [id: string];
  toggle: [id: string];
  'toggle-all': [];
  'approve-selected': [];
  'other-status-change': [status: VideoStatus | ''];
  'page-change': [group: InboxGroup, page: number];
}>();

/** Chỉ video chờ duyệt mới được "chọn tất cả"; video lỗi chọn riêng để duyệt lại. */
const bulkSelectableCount = computed(
  () => props.videos.filter((video) => video.currentVersionId).length,
);

const otherStatusOptions = VIDEO_STATUSES
  .filter((status) => status !== 'pending_review' && status !== 'failed' && !FINAL_RENDER_STATUSES.includes(status))
  .sort((a, b) => STATUS_LABEL[a].localeCompare(STATUS_LABEL[b], 'vi'));

const otherStatusSelectOptions = [
  { value: '', label: 'Tất cả trạng thái' },
  ...otherStatusOptions.map((status) => ({ value: status, label: STATUS_LABEL[status] })),
];

function onOtherStatusChange(value: string | number): void {
  emit('other-status-change', parseVideoStatusQuery(value));
}

/** Duyệt hàng loạt là thao tác nặng: xác nhận trước khi gửi. */
async function askApproveSelected(): Promise<void> {
  if (props.selectedCount === 0 || props.busy) return;
  const label = props.allSelected ? `tất cả ${props.selectedCount}` : `${props.selectedCount}`;
  const confirmed = await askConfirm({
    title: `Duyệt ${label} video?`,
    message: 'Video chờ duyệt sẽ render bản cuối, video lỗi sẽ được duyệt lại.',
    confirmLabel: 'Duyệt',
  });
  if (confirmed) emit('approve-selected');
}
</script>

<template>
  <aside class="card flex min-h-0 flex-col overflow-hidden">
    <div class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
      <p class="font-semibold">Hộp thư</p>
      <span class="badge bg-primary-soft text-primary-strong">{{ count }}</span>
    </div>

    <div v-if="bulkSelectableCount > 0 || selectedCount > 0" class="flex shrink-0 flex-col gap-2 border-b border-line bg-hover/30 px-4 py-3">
      <div class="flex items-center justify-between gap-2">
        <label class="flex cursor-pointer items-center gap-2 text-[0.82rem] font-medium">
          <input
            type="checkbox"
            class="size-4 accent-primary"
            :checked="allSelected"
            :indeterminate="selectedCount > 0 && !allSelected"
            :disabled="busy || bulkSelectableCount === 0"
            @change="emit('toggle-all')"
          />
          Chọn cả trang cần duyệt
        </label>
        <span class="text-[0.78rem] text-muted tabular-nums">{{ selectedCount }} đã chọn</span>
      </div>
      <button
        v-if="selectedCount > 0"
        class="btn btn-sm btn-primary w-full"
        :disabled="busy"
        @click="askApproveSelected"
      >
        <AppIcon :name="bulkBusy ? 'rotate-ccw' : 'check'" :size="15" :class="bulkBusy ? 'animate-spin' : ''" />
        {{ allSelected ? 'Duyệt tất cả' : 'Duyệt đã chọn' }} ({{ selectedCount }})
      </button>
    </div>

    <div class="min-h-0 overflow-y-auto overscroll-contain">
      <ul>
        <li
          v-for="video in videos"
          :key="video.id"
          class="flex items-start gap-2 border-b border-line"
          :class="
            video.id === selectedId
              ? 'bg-primary-soft'
              : selectedIds.includes(video.id)
                ? 'bg-primary-soft/30'
                : ''
          "
        >
          <input
            type="checkbox"
            class="mt-4 ml-4 size-4 shrink-0 accent-primary"
            :checked="selectedIds.includes(video.id)"
            :disabled="!video.currentVersionId || busy"
            :aria-label="`Chọn ${video.productName} để duyệt`"
            @change="emit('toggle', video.id)"
          />
          <button
            class="flex min-w-0 flex-1 items-start gap-3 px-2 py-3 text-left transition-colors hover:bg-hover"
            @click="emit('select', video.id)"
          >
            <ProductThumb
              :name="video.productName"
              :color="pickAccentColor(video.productName)"
              :image-url="video.productImageUrl ?? null"
              :size="38"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ video.productName }}</span>
              <span v-if="video.channelName" class="block truncate text-[0.78rem] text-muted">{{ video.channelName }}</span>
              <span class="block truncate text-[0.82rem] text-muted">{{ formatDateTime(video.updatedAt) }}</span>
            </span>
          </button>
        </li>
        <li v-if="videos.length === 0" class="p-6 text-center text-muted">
          {{ loading ? 'Đang tải…' : 'Không có video chờ duyệt.' }}
        </li>
      </ul>
      <AppPagination :pagination="pagination.pending" :disabled="loading || busy" label="Trang video chờ duyệt" @change="emit('page-change', 'pending', $event)" />

      <template v-if="renderingVideos.length">
        <div class="flex items-center gap-2 border-y border-line bg-primary-soft/40 px-4 py-2">
          <p class="text-[0.78rem] font-semibold tracking-[0.05em] text-primary-strong uppercase">Đang render</p>
          <span class="badge ml-auto bg-primary-soft text-primary-strong">{{ pagination.rendering?.total ?? renderingVideos.length }}</span>
        </div>
        <ul>
          <li v-for="video in renderingVideos" :key="video.id">
            <button
              class="flex w-full items-start gap-3 border-b border-line py-3 pr-4 pl-12 text-left transition-colors"
              :class="video.id === selectedId ? 'bg-primary-soft' : 'hover:bg-hover'"
              @click="emit('select', video.id)"
            >
              <ProductThumb
              :name="video.productName"
              :color="pickAccentColor(video.productName)"
              :image-url="video.productImageUrl ?? null"
              :size="38"
            />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ video.productName }}</span>
                <span v-if="video.channelName" class="block truncate text-[0.78rem] text-muted">{{ video.channelName }}</span>
                <span class="block truncate text-[0.8rem] text-primary-strong">Đang render bản cuối…</span>
              </span>
            </button>
          </li>
        </ul>
        <AppPagination :pagination="pagination.rendering" :disabled="loading" label="Trang video đang render" @change="emit('page-change', 'rendering', $event)" />
      </template>

      <template v-if="failedVideos.length">
        <div class="flex items-center gap-2 border-y border-line bg-bad-soft/40 px-4 py-2">
          <AppIcon name="triangle-alert" :size="14" class="text-bad" />
          <p class="text-[0.78rem] font-semibold tracking-[0.05em] text-bad uppercase">Lỗi - duyệt lại</p>
          <span class="badge ml-auto bg-bad-soft text-bad">{{ failedVideos.length }}</span>
        </div>
        <ul>
          <li
            v-for="video in failedVideos"
            :key="video.id"
            class="flex items-start gap-2 border-b border-line"
            :class="
              video.id === selectedId
                ? 'bg-primary-soft'
                : selectedIds.includes(video.id)
                  ? 'bg-primary-soft/30'
                  : ''
            "
          >
            <input
              type="checkbox"
              class="mt-4 ml-4 size-4 shrink-0 accent-primary"
              :checked="selectedIds.includes(video.id)"
              :disabled="!video.currentVersionId || busy"
              :title="video.currentVersionId ? 'Chọn để duyệt lại' : 'Video lỗi chưa có phiên bản để duyệt lại'"
              :aria-label="`Chọn ${video.productName} để duyệt lại`"
              @change="emit('toggle', video.id)"
            />
            <button
              class="flex min-w-0 flex-1 items-start gap-3 px-2 py-3 text-left transition-colors hover:bg-hover"
              @click="emit('select', video.id)"
            >
              <ProductThumb
              :name="video.productName"
              :color="pickAccentColor(video.productName)"
              :image-url="video.productImageUrl ?? null"
              :size="38"
            />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ video.productName }}</span>
                <span v-if="video.channelName" class="block truncate text-[0.78rem] text-muted">{{ video.channelName }}</span>
                <span class="block truncate text-[0.8rem] text-bad">
                  {{ videoErrorMessage(video.failedReason) }}
                </span>
              </span>
            </button>
          </li>
        </ul>
        <AppPagination :pagination="pagination.failed" :disabled="loading || busy" label="Trang video lỗi" @change="emit('page-change', 'failed', $event)" />
      </template>

      <template v-if="otherVideos.length || otherStatus">
        <div class="flex items-center gap-2 border-y border-line bg-hover/50 px-4 py-2">
          <AppIcon name="film" :size="14" class="text-muted" />
          <p class="text-[0.78rem] font-semibold tracking-[0.05em] text-muted uppercase">Trạng thái khác</p>
          <span class="badge ml-auto bg-hover text-muted">
            {{ pagination.other?.total ?? otherVideos.length }}
          </span>
        </div>
        <div class="border-b border-line bg-hover/20 px-4 py-2">
          <AppSelect
            :model-value="otherStatus"
            :options="otherStatusSelectOptions"
            class="w-full"
            button-class="h-8 text-[0.8rem]"
            aria-label="Lọc video theo trạng thái"
            @update:model-value="onOtherStatusChange"
          />
        </div>
        <ul>
          <li v-for="video in otherVideos" :key="video.id">
            <button
              class="flex w-full items-start gap-3 border-b border-line py-3 pr-4 pl-4 text-left transition-colors"
              :class="video.id === selectedId ? 'bg-primary-soft' : 'hover:bg-hover'"
              @click="emit('select', video.id)"
            >
              <ProductThumb
              :name="video.productName"
              :color="pickAccentColor(video.productName)"
              :image-url="video.productImageUrl ?? null"
              :size="38"
            />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ video.productName }}</span>
                <span v-if="video.channelName" class="block truncate text-[0.78rem] text-muted">{{ video.channelName }}</span>
                <span class="mt-1 flex flex-wrap items-center gap-1.5">
                  <StatusBadge :status="video.status" />
                  <span class="text-[0.78rem] text-muted">{{ formatDateTime(video.updatedAt) }}</span>
                </span>
              </span>
            </button>
          </li>
          <li v-if="otherVideos.length === 0" class="p-4 text-center text-[0.85rem] text-muted">
            Không có video ở trạng thái này.
          </li>
        </ul>
        <AppPagination :pagination="pagination.other" :disabled="loading" label="Trang video trạng thái khác" @change="emit('page-change', 'other', $event)" />
      </template>
    </div>
  </aside>
</template>
