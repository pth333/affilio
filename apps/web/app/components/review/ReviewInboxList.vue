<script setup lang="ts">
// Cột trái Hộp thư duyệt: video chờ duyệt + video lỗi (để duyệt lại), chọn để xem/sửa.
import type { VideoListItem } from '~/types';

defineProps<{
  videos: VideoListItem[];
  failedVideos: VideoListItem[];
  renderingVideos: VideoListItem[];
  selectedId: string;
  count: number;
  loading: boolean;
}>();
const emit = defineEmits<{ select: [id: string] }>();
</script>

<template>
  <aside class="card flex flex-col overflow-hidden">
    <div class="flex items-center justify-between border-b border-line px-4 py-3">
      <p class="font-semibold">Hộp thư</p>
      <span class="badge bg-primary-soft text-primary-strong">{{ count }}</span>
    </div>

    <div class="max-h-[640px] overflow-y-auto">
      <ul>
        <li v-for="video in videos" :key="video.id">
          <button
            class="flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors"
            :class="video.id === selectedId ? 'bg-primary-soft' : 'hover:bg-hover'"
            @click="emit('select', video.id)"
          >
            <ProductThumb :name="video.productName" :color="pickAccentColor(video.productName)" :size="38" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ video.productName }}</span>
              <span class="block truncate text-[0.82rem] text-muted">{{ formatDateTime(video.updatedAt) }}</span>
            </span>
          </button>
        </li>
        <li v-if="videos.length === 0" class="p-6 text-center text-muted">
          {{ loading ? 'Đang tải…' : 'Không có video chờ duyệt.' }}
        </li>
      </ul>

      <template v-if="renderingVideos.length">
        <div class="flex items-center gap-2 border-y border-line bg-primary-soft/40 px-4 py-2">
          <AppIcon name="rotate-ccw" :size="14" class="animate-spin text-primary" />
          <p class="text-[0.78rem] font-semibold tracking-[0.05em] text-primary-strong uppercase">Đang render</p>
          <span class="badge ml-auto bg-primary-soft text-primary-strong">{{ renderingVideos.length }}</span>
        </div>
        <ul>
          <li v-for="video in renderingVideos" :key="video.id">
            <button
              class="flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors"
              :class="video.id === selectedId ? 'bg-primary-soft' : 'hover:bg-hover'"
              @click="emit('select', video.id)"
            >
              <ProductThumb :name="video.productName" :color="pickAccentColor(video.productName)" :size="38" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ video.productName }}</span>
                <span class="block truncate text-[0.8rem] text-primary-strong">Đang render bản cuối…</span>
              </span>
            </button>
          </li>
        </ul>
      </template>

      <template v-if="failedVideos.length">
        <div class="flex items-center gap-2 border-y border-line bg-bad-soft/40 px-4 py-2">
          <AppIcon name="triangle-alert" :size="14" class="text-bad" />
          <p class="text-[0.78rem] font-semibold tracking-[0.05em] text-bad uppercase">Lỗi — duyệt lại</p>
          <span class="badge ml-auto bg-bad-soft text-bad">{{ failedVideos.length }}</span>
        </div>
        <ul>
          <li v-for="video in failedVideos" :key="video.id">
            <button
              class="flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors"
              :class="video.id === selectedId ? 'bg-primary-soft' : 'hover:bg-hover'"
              @click="emit('select', video.id)"
            >
              <ProductThumb :name="video.productName" :color="pickAccentColor(video.productName)" :size="38" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ video.productName }}</span>
                <span class="block truncate text-[0.8rem] text-bad" :title="video.failedReason ?? undefined">
                  {{ video.failedReason ?? 'Không rõ lỗi' }}
                </span>
              </span>
            </button>
          </li>
        </ul>
      </template>
    </div>
  </aside>
</template>
