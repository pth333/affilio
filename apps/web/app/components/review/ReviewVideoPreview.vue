<script setup lang="ts">
// Sân khấu xem trước kiểu editor: khung đen lớn, khung hình đổi kích thước theo tỉ lệ xuất.
// Có mp4 render xong thì phát video; chưa có thì hiện ảnh của cảnh đang chọn.
import type { OutputSize, Scene } from '~/types';
import { OUTPUT_SIZE_ASPECT, OUTPUT_SIZE_MAX_WIDTH } from '~/utils/editor';

const props = defineProps<{
  productName: string;
  scenes: Scene[];
  sceneImages?: Record<string, string>;
  outputSize: OutputSize;
  activeSceneId?: string | null;
  /** URL mp4 của bản render (preview hoặc final) để phát trong khung. */
  videoUrl?: string | null;
}>();

const totalSeconds = computed(() => props.scenes.reduce((sum, scene) => sum + estimateSceneSeconds(scene), 0));
const gradient = computed(() => `linear-gradient(160deg, ${pickAccentColor(props.productName)}, #241a16 85%)`);
const aspect = computed(() => OUTPUT_SIZE_ASPECT[props.outputSize]);
const canvasWidth = computed(() => OUTPUT_SIZE_MAX_WIDTH[props.outputSize]);
const activeIndex = computed(() => {
  const index = props.scenes.findIndex((scene) => scene.id === props.activeSceneId);
  return index >= 0 ? index : 0;
});
const activeScene = computed(() => props.scenes[activeIndex.value] ?? props.scenes[0]);

/** Ảnh của cảnh đang chọn → đổi timeline là đổi khung hình ngay. */
const coverUrl = computed<string | null>(() => {
  const scene = activeScene.value;
  return scene ? (props.sceneImages?.[scene.id] ?? null) : null;
});
</script>

<template>
  <div class="rounded-2xl bg-[#0b0b0b] p-4 sm:p-6">
    <div class="flex items-center justify-center">
      <div
        class="relative overflow-hidden rounded-lg bg-black text-white shadow-2xl"
        :style="{ width: canvasWidth, aspectRatio: aspect }"
      >
        <video
          v-if="videoUrl"
          :src="videoUrl"
          class="absolute inset-0 size-full object-contain"
          controls
          playsinline
          loop
        />
        <img
          v-else-if="coverUrl"
          :src="coverUrl"
          alt="Khung hình cảnh đầu"
          class="absolute inset-0 size-full object-cover"
        />
        <div v-else class="absolute inset-0" :style="{ background: gradient }" />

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
