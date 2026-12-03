<script setup lang="ts">
// Danh sách cảnh cho phép sửa tay từng cảnh hoặc nhờ AI viết lại; thao tác đi qua store.
import { storeToRefs } from 'pinia';
import { useReviewStore } from '~/stores/review';
import type { Scene } from '~/types';

const props = defineProps<{
  versionId: string;
  scenes: Scene[];
  canReview: boolean;
  busy: boolean;
  /** sceneId → URL media để hiện ảnh của cảnh. */
  sceneImages?: Record<string, string>;
}>();

const store = useReviewStore();
const { savingSceneId, revisingSceneId, regeneratingSceneId } = storeToRefs(store);

const narrationDraft = ref<Record<string, string>>({});
const reviseInstruction = ref<Record<string, string>>({});
const openRevise = ref<Record<string, boolean>>({});
/** Prompt ảnh AI của từng cảnh (chỉ cảnh `ai_image` mới dùng). */
const imagePrompt = ref<Record<string, string>>({});

const items = computed(() => buildSceneTimeline(props.scenes));

/** Ảnh của cảnh (ảnh sản phẩm thật hoặc ảnh AI đã sinh), null nếu chưa có. */
function sceneImage(scene: Scene): string | null {
  return props.sceneImages?.[scene.id] ?? null;
}

/** Nạp lại bản nháp khi sang phiên bản mới; cùng phiên bản thì giữ nguyên chữ người dùng đang gõ. */
function resetDrafts(): void {
  const drafts: Record<string, string> = {};
  const opens: Record<string, boolean> = {};
  const prompts: Record<string, string> = {};
  for (const scene of props.scenes) {
    drafts[scene.id] = scene.narration;
    opens[scene.id] = false;
    prompts[scene.id] = scene.visual.prompt ?? '';
  }
  narrationDraft.value = drafts;
  reviseInstruction.value = {};
  openRevise.value = opens;
  imagePrompt.value = prompts;
}

watch(() => props.versionId, resetDrafts, { immediate: true });

function isDirty(scene: Scene): boolean {
  return (narrationDraft.value[scene.id] ?? '') !== scene.narration;
}

function canAskAi(_scene: Scene): boolean {
  // Cảnh đã sửa tay vẫn nhờ AI được: người dùng chủ động bấm thì AI mới ghi đè.
  return props.canReview && !props.busy;
}

async function save(scene: Scene): Promise<void> {
  await store.saveScene(scene, narrationDraft.value[scene.id] ?? '');
}

async function revise(scene: Scene): Promise<void> {
  const ok = await store.reviseScene(scene, reviseInstruction.value[scene.id] ?? '');
  if (ok) openRevise.value[scene.id] = false;
}

/** Sinh lại ảnh AI của riêng cảnh này từ prompt mới; lời thoại và cảnh khác giữ nguyên. */
async function regenerateImage(scene: Scene): Promise<void> {
  await store.regenerateSceneImage(scene, imagePrompt.value[scene.id] ?? '');
}

function canRegenerateImage(scene: Scene): boolean {
  return (
    props.canReview &&
    !props.busy &&
    scene.visual.type === 'ai_image' &&
    (imagePrompt.value[scene.id] ?? '').trim().length >= 3
  );
}
</script>

<template>
  <ul class="mt-5 space-y-3">
    <li v-for="item in items" :id="`scene-${item.scene.id}`" :key="item.scene.id" class="rounded-xl border border-line p-3.5">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="badge bg-primary-soft text-primary-strong">
          {{ item.index + 1 }} · {{ SCENE_ROLE_LABEL[item.scene.role] ?? item.scene.role }}
        </span>
        <span v-if="item.scene.lock" class="badge bg-hover text-muted"><AppIcon name="lock" :size="12" /> Đã sửa tay</span>
        <span class="ml-auto text-[0.8rem] text-muted tabular-nums">
          {{ formatTimecode(item.start) }} – {{ formatTimecode(item.start + item.seconds) }}
        </span>
      </div>

      <div class="flex gap-3">
        <img
          v-if="sceneImage(item.scene)"
          :src="sceneImage(item.scene) ?? ''"
          :alt="`Ảnh cảnh ${item.index + 1}`"
          class="size-16 shrink-0 rounded-lg border border-line object-cover"
          loading="lazy"
        />
        <textarea
          v-model="narrationDraft[item.scene.id]"
          rows="2"
          maxlength="400"
          class="field h-auto min-w-0 flex-1 py-2 leading-snug"
          :disabled="!canReview || busy"
        />
      </div>

      <div class="mt-2 flex flex-wrap items-center gap-2">
        <button class="btn btn-sm btn-primary" :disabled="!canReview || busy || !isDirty(item.scene)" @click="save(item.scene)">
          <AppIcon
            :name="savingSceneId === item.scene.id ? 'rotate-ccw' : 'check'"
            :size="15"
            :class="savingSceneId === item.scene.id ? 'animate-spin' : ''"
          />
          Lưu cảnh
        </button>
        <button class="btn btn-sm" :disabled="!canAskAi(item.scene)" @click="openRevise[item.scene.id] = !openRevise[item.scene.id]">
          <AppIcon name="sparkles" :size="15" /> Nhờ AI sửa
        </button>
        <span v-if="item.scene.lock" class="text-[0.8rem] text-muted">
          Cảnh đã sửa tay — AI chỉ ghi đè khi bạn bấm “Nhờ AI sửa”.
        </span>
      </div>

      <div v-if="openRevise[item.scene.id]" class="mt-2 flex flex-wrap gap-2">
        <input
          v-model="reviseInstruction[item.scene.id]"
          class="field min-w-0 flex-1"
          maxlength="1000"
          placeholder="Ví dụ: ngắn hơn, nhấn mạnh giá 289K…"
        />
        <button class="btn btn-sm btn-primary" :disabled="busy" @click="revise(item.scene)">
          <AppIcon
            :name="revisingSceneId === item.scene.id ? 'rotate-ccw' : 'sparkles'"
            :size="15"
            :class="revisingSceneId === item.scene.id ? 'animate-spin' : ''"
          />
          Gửi AI
        </button>
      </div>

      <div v-if="item.scene.visual.type === 'ai_image'" class="mt-2 space-y-2 rounded-lg bg-hover/60 p-2.5">
        <label class="block text-[0.78rem] font-semibold text-muted" :for="`prompt-${item.scene.id}`">
          Prompt ảnh AI
        </label>
        <textarea
          :id="`prompt-${item.scene.id}`"
          v-model="imagePrompt[item.scene.id]"
          rows="2"
          maxlength="1024"
          class="field h-auto w-full py-2 text-[0.85rem] leading-snug"
          :disabled="!canReview || busy"
        />
        <div class="flex flex-wrap items-center gap-2">
          <button class="btn btn-sm btn-primary" :disabled="!canRegenerateImage(item.scene)" @click="regenerateImage(item.scene)">
            <AppIcon
              :name="regeneratingSceneId === item.scene.id ? 'rotate-ccw' : 'sparkles'"
              :size="15"
              :class="regeneratingSceneId === item.scene.id ? 'animate-spin' : ''"
            />
            Tạo lại ảnh
          </button>
          <span class="text-[0.78rem] text-muted">Chỉ ảnh cảnh này đổi; lời thoại và cảnh khác giữ nguyên.</span>
        </div>
      </div>
    </li>
  </ul>
</template>
