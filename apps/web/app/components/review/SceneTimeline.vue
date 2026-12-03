<script setup lang="ts">
// Dải clip cảnh kiểu editor: ảnh cảnh + thời lượng, bấm để đổi cảnh trên preview, có nút upload ảnh.
import type { Scene } from '~/types';

const props = defineProps<{
  scenes: Scene[];
  sceneImages?: Record<string, string>;
  activeSceneId?: string | null;
  canUpload?: boolean;
  uploadingSceneId?: string | null;
}>();
const emit = defineEmits<{ select: [sceneId: string]; upload: [sceneId: string, file: File] }>();

const TONES = ['bg-primary text-white', 'bg-primary/75 text-white', 'bg-primary/50 text-white', 'bg-primary/30 text-fg'];

const items = computed(() => buildSceneTimeline(props.scenes));

function tone(index: number): string {
  return TONES[index % TONES.length] ?? '';
}

function onUpload(event: Event, sceneId: string): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) emit('upload', sceneId, file);
  input.value = '';
}
</script>

<template>
  <div>
    <div class="mb-2 flex items-center justify-between gap-2">
      <p class="text-[0.78rem] font-semibold tracking-[0.06em] text-white/55 uppercase">Timeline</p>
      <span class="text-[0.78rem] text-white/40">{{ items.length }} đoạn</span>
    </div>
    <div class="flex gap-2 overflow-x-auto rounded-xl border border-white/10 bg-black/35 p-2" aria-label="Dòng thời gian các cảnh">
      <div
        v-for="item in items"
        :key="item.scene.id"
        class="relative h-16 w-24 shrink-0 overflow-hidden rounded-md border text-left transition"
        :class="item.scene.id === activeSceneId ? 'border-primary ring-2 ring-primary/40' : 'border-white/10 hover:border-white/30'"
      >
        <button
          type="button"
          class="absolute inset-0"
          :aria-label="`Xem cảnh ${item.index + 1}`"
          :title="`${SCENE_ROLE_LABEL[item.scene.role] ?? item.scene.role} · ${formatTimecode(item.start)}–${formatTimecode(item.start + item.seconds)}`"
          @click="emit('select', item.scene.id)"
        >
          <img
            v-if="sceneImages?.[item.scene.id]"
            :src="sceneImages[item.scene.id]"
            :alt="`Cảnh ${item.index + 1}`"
            class="absolute inset-0 size-full object-cover opacity-85"
          />
          <span v-else class="absolute inset-0" :class="tone(item.index)" />
          <span class="absolute top-1 left-1 rounded bg-black/65 px-1 text-[0.66rem] font-semibold text-white">
            {{ item.index + 1 }}
          </span>
          <span class="absolute right-1 bottom-1 rounded bg-black/65 px-1 text-[0.64rem] text-white">
            {{ formatTimecode(item.seconds) }}
          </span>
        </button>

        <label
          v-if="canUpload"
          class="absolute top-1 right-1 z-10 grid size-6 cursor-pointer place-items-center rounded bg-black/65 text-white transition-colors hover:bg-primary"
          title="Tải ảnh cho cảnh này"
        >
          <AppIcon :name="uploadingSceneId === item.scene.id ? 'rotate-ccw' : 'image'" :size="13" :class="uploadingSceneId === item.scene.id ? 'animate-spin' : ''" />
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            class="sr-only"
            :disabled="uploadingSceneId === item.scene.id"
            @change="onUpload($event, item.scene.id)"
          />
        </label>
      </div>
    </div>
    <p class="mt-2 text-[0.8rem] text-white/40">Bấm một đoạn để xem cảnh đó; bấm biểu tượng ảnh để upload ảnh riêng cho cảnh.</p>
  </div>
</template>
