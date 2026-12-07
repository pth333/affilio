<script setup lang="ts">
// Sân khấu xem trước kiểu editor: khung ngoài cố định, khung nội dung đổi theo tỉ lệ xuất.
// Có mp4 render xong thì phát video; chưa có thì hiện ảnh của cảnh đang chọn.
import type { OutputSize, Scene, SceneTiming } from '~/types';
import { OUTPUT_SIZE_RATIO, fitAspect } from '~/utils/editor';

const props = defineProps<{
  productName: string;
  scenes: Scene[];
  sceneImages?: Record<string, string>;
  /** sceneId → URL clip nguồn; cảnh clip phát ngay bằng video thay vì ảnh bìa. */
  sceneVideos?: Record<string, string>;
  outputSize: OutputSize;
  activeSceneId?: string | null;
  /** Tăng mỗi lần bấm timeline (kể cả cảnh đang chọn) để buộc seek lại. */
  seekToken?: number;
  /** URL mp4 của bản render (preview hoặc final) để phát trong khung. */
  videoUrl?: string | null;
  /** Mốc thời gian thực tế trong mp4; có thì timeline/seek khớp chính xác với video. */
  sceneTimings?: SceneTiming[] | null;
}>();

const timeline = computed(() => buildSceneTimeline(props.scenes, props.sceneTimings));
const totalSeconds = computed(() => timeline.value.reduce((sum, item) => sum + item.seconds, 0));
const gradient = computed(() => `linear-gradient(160deg, ${pickAccentColor(props.productName)}, #241a16 85%)`);
const activeIndex = computed(() => {
  const index = props.scenes.findIndex((scene) => scene.id === props.activeSceneId);
  return index >= 0 ? index : 0;
});
const activeScene = computed(() => props.scenes[activeIndex.value] ?? props.scenes[0]);
const videoRef = ref<HTMLVideoElement | null>(null);
const stageRef = ref<HTMLElement | null>(null);
const stageSize = ref({ width: 0, height: 0 });
let stageObserver: ResizeObserver | null = null;
/** Bỏ qua một lần seek khi activeSceneId vừa được đồng bộ từ chính video đang phát. */
let skipNextSeek = false;
/** Đang seek do code/browser: chặn timeupdate cập nhật highlight lung tung giữa chừng. */
let programmaticSeek = false;

const emit = defineEmits<{ 'scene-change': [sceneId: string] }>();

/** Khung ngoài cố định; chỉ khung nội dung đổi kích thước theo tỉ lệ xuất. */
const contentStyle = computed(() => {
  const ratio = OUTPUT_SIZE_RATIO[props.outputSize];
  if (stageSize.value.width > 0 && stageSize.value.height > 0) {
    const fitted = fitAspect(stageSize.value.width, stageSize.value.height, ratio);
    return { width: `${fitted.width}px`, height: `${fitted.height}px` };
  }
  return { aspectRatio: String(ratio), width: '100%', maxHeight: '100%' };
});

onMounted(() => {
  if (!stageRef.value) return;
  const rect = stageRef.value.getBoundingClientRect();
  stageSize.value = { width: rect.width, height: rect.height };
  stageObserver = new ResizeObserver(([entry]) => {
    stageSize.value = {
      width: entry?.contentRect.width ?? 0,
      height: entry?.contentRect.height ?? 0,
    };
  });
  stageObserver.observe(stageRef.value);
});

onBeforeUnmount(() => {
  stageObserver?.disconnect();
  stageObserver = null;
});

/** Ảnh của cảnh đang chọn → đổi timeline là đổi khung hình ngay. */
const coverUrl = computed<string | null>(() => {
  const scene = activeScene.value;
  return scene ? (props.sceneImages?.[scene.id] ?? null) : null;
});

/** Clip nguồn của cảnh đang chọn (cảnh `video`) — phát thay ảnh bìa khi chưa có bản render. */
const coverVideoUrl = computed<string | null>(() => {
  const scene = activeScene.value;
  return scene ? (props.sceneVideos?.[scene.id] ?? null) : null;
});

/**
 * Nhảy video mp4 tới đúng mốc bắt đầu của cảnh đang chọn.
 * Cộng một epsilon nhỏ vì frame ở đúng ranh giới vẫn có thể là frame cuối của cảnh trước.
 */
const SEEK_EPSILON_SECONDS = 0.12;

function seekToActiveScene(): void {
  const video = videoRef.value;
  if (!video || !props.videoUrl) return;
  const item = timeline.value[activeIndex.value];
  if (!item) return;
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
  const sceneEnd = item.start + item.seconds;
  const target = Math.min(item.start + SEEK_EPSILON_SECONDS, Math.max(0, sceneEnd - 0.02));
  const position = duration ? Math.min(target, Math.max(0, duration - 0.05)) : target;
  if (Math.abs(video.currentTime - position) < 0.02) return;
  try {
    // Chưa có metadata thì vẫn thử đặt; nếu browser từ chối, loadedmetadata sẽ gọi lại.
    programmaticSeek = true;
    video.currentTime = position;
    requestAnimationFrame(() => {
      programmaticSeek = false;
    });
  } catch {
    programmaticSeek = false;
    // Bỏ qua; sự kiện loadedmetadata bên dưới sẽ seek lại khi video sẵn sàng.
  }
}

/** Video đang phát tới cảnh khác → báo lên page để timeline đổi highlight theo. */
function syncSceneFromPlayback(): void {
  const video = videoRef.value;
  if (!video || !props.videoUrl || video.seeking || programmaticSeek) return;
  const current = video.currentTime;
  const item =
    timeline.value.find((entry) => current >= entry.start && current < entry.start + entry.seconds) ??
    timeline.value.at(-1);
  if (!item || item.scene.id === props.activeSceneId) return;

  skipNextSeek = true;
  emit('scene-change', item.scene.id);
  // Nếu page không đổi (ví dụ cảnh đã active), mở lại seek cho lần bấm sau.
  requestAnimationFrame(() => {
    skipNextSeek = false;
  });
}

/** Seek (cả code lẫn tua tay) xong mới đồng bộ highlight theo đúng cảnh đích. */
function handleVideoSeeked(): void {
  programmaticSeek = false;
  syncSceneFromPlayback();
}

watch(
  () => [props.activeSceneId, props.videoUrl, props.seekToken] as const,
  async () => {
    if (skipNextSeek) {
      skipNextSeek = false;
      return;
    }
    await nextTick();
    seekToActiveScene();
  },
);
</script>

<template>
  <div class="rounded-2xl bg-[#0b0b0b] p-4 sm:p-6">
    <div
      ref="stageRef"
      class="relative flex w-full items-center justify-center overflow-hidden rounded-lg bg-[#0b0b0b]"
      :style="{ height: 'clamp(260px, calc(100dvh - 520px), 620px)' }"
    >
      <div
        class="relative overflow-hidden rounded-md bg-black text-white shadow-2xl ring-1 ring-white/10"
        :style="contentStyle"
      >
        <video
          v-if="videoUrl"
          ref="videoRef"
          :src="videoUrl"
          class="absolute inset-0 size-full object-contain"
          controls
          playsinline
          loop
          @loadedmetadata="seekToActiveScene"
          @timeupdate="syncSceneFromPlayback"
          @seeked="handleVideoSeeked"
        />
        <video
          v-if="coverVideoUrl && !videoUrl"
          :key="coverVideoUrl"
          :src="coverVideoUrl"
          class="absolute inset-0 size-full object-cover"
          muted
          loop
          autoplay
          playsinline
        />
        <img
          v-if="!videoUrl && !coverVideoUrl && coverUrl"
          :src="coverUrl"
          alt="Khung hình cảnh đầu"
          class="absolute inset-0 size-full object-cover"
        />
        <div v-if="!videoUrl && !coverVideoUrl && !coverUrl" class="absolute inset-0" :style="{ background: gradient }" />

        <div v-if="!videoUrl" class="absolute inset-x-3 top-3 flex items-center justify-between text-[0.72rem] opacity-80">
          <span class="truncate">{{ productName }}</span>
          <AppIcon name="volume-2" :size="13" />
        </div>
        <button
          v-if="!videoUrl"
          class="absolute top-1/2 left-1/2 grid size-12 -translate-1/2 place-items-center rounded-full bg-white/20 backdrop-blur"
          aria-label="Phát thử"
          @click="message.info('Video mp4 sẽ có sau khi worker render xong; hiện hiển thị ảnh của cảnh.')"
        >
          <AppIcon name="play" :size="20" />
        </button>
        <span
          v-if="!videoUrl"
          class="absolute bottom-3 left-3 rounded-md bg-white px-2 py-1 text-[0.75rem] font-bold text-[#2c211c]"
        >
          {{ scenes.length }} cảnh · {{ formatTimecode(totalSeconds) }}
        </span>
        <span
          v-if="activeScene && !videoUrl"
          class="absolute right-3 bottom-3 max-w-[55%] truncate rounded-md bg-black/65 px-2 py-1 text-[0.7rem] text-white"
        >
          Cảnh {{ activeIndex + 1 }} · {{ SCENE_ROLE_LABEL[activeScene.role] ?? activeScene.role }}
        </span>
        <span
          v-if="activeScene && videoUrl"
          class="pointer-events-none absolute top-3 left-3 rounded-md bg-black/65 px-2 py-1 text-[0.7rem] text-white"
        >
          Cảnh {{ activeIndex + 1 }} · {{ SCENE_ROLE_LABEL[activeScene.role] ?? activeScene.role }}
        </span>
      </div>
    </div>

    <p v-if="activeScene" class="mx-auto mt-3 line-clamp-2 max-w-[620px] text-center text-[0.8rem] leading-snug text-white/60">
      Cảnh {{ activeIndex + 1 }} · {{ SCENE_ROLE_LABEL[activeScene.role] ?? activeScene.role }} — {{ activeScene.narration }}
    </p>

    <div v-if="$slots.timeline" class="mt-3 border-t border-white/10 pt-3">
      <slot name="timeline" />
    </div>
  </div>
</template>
