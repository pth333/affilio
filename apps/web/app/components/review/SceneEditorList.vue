<script setup lang="ts">
// Danh sách cảnh cho phép sửa tay từng cảnh hoặc nhờ AI viết lại; thao tác đi qua store.
import { storeToRefs } from 'pinia';
import { useReviewStore } from '~/stores/review';
import type { Scene } from '~/types';
import { MOTION_LABEL, MOTION_OPTIONS } from '~/utils/helpers';

const props = defineProps<{
  versionId: string;
  scenes: Scene[];
  canReview: boolean;
  busy: boolean;
  /** sceneId → URL media để hiện ảnh của cảnh. */
  sceneImages?: Record<string, string>;
  /** sceneId → URL clip nguồn của cảnh `video` (để phát thay ảnh). */
  sceneVideos?: Record<string, string>;
  /** sceneId → hiệu ứng mặc định của template đã chọn cho video. */
  motionDefaults?: Record<string, string>;
}>();

const store = useReviewStore();
const { savingSceneId, revisingSceneId, regeneratingSceneId, uploadingSceneId } = storeToRefs(store);

/** Giá trị đặc biệt của select: giữ hiệu ứng theo template thay vì chọn hiệu ứng riêng. */
const TEMPLATE_MOTION = 'template';

const narrationDraft = ref<Record<string, string>>({});
const motionDraft = ref<Record<string, string>>({});
const reviseInstruction = ref<Record<string, string>>({});
const openRevise = ref<Record<string, boolean>>({});
const promptScene = ref<Scene | null>(null);
const promptDraft = ref('');

const items = computed(() => buildSceneTimeline(props.scenes));

const emit = defineEmits<{ preview: [sceneId: string] }>();

/** Ảnh của cảnh (ảnh sản phẩm thật hoặc ảnh AI đã sinh), null nếu chưa có. */
function sceneImage(scene: Scene): string | null {
  return props.sceneImages?.[scene.id] ?? null;
}

/** Clip nguồn của cảnh `video` (người dùng tải lên / clip AI đã có asset). */
function sceneVideo(scene: Scene): string | null {
  return props.sceneVideos?.[scene.id] ?? null;
}

/** Tải clip thật cho một cảnh; cảnh chuyển sang nguồn `video` và giữ nguyên tiếng của clip. */
const uploadingVideoId = ref<string | null>(null);

async function pickVideo(scene: Scene, event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || uploadingVideoId.value) return;
  uploadingVideoId.value = scene.id;
  try {
    if (await store.uploadSceneVideo(scene.id, file)) emit('preview', scene.id);
  } finally {
    uploadingVideoId.value = null;
  }
}

/** Hiệu ứng mặc định của template cho cảnh này (không có template/khai báo = không hiệu ứng). */
function defaultMotion(scene: Scene): string {
  return props.motionDefaults?.[scene.id] ?? 'static';
}

/** Hiệu ứng thực sự ghi vào spec khi lưu: "Theo mẫu" → đúng giá trị mặc định của template. */
function resolvedMotion(scene: Scene): string {
  const value = motionDraft.value[scene.id] ?? TEMPLATE_MOTION;
  return value === TEMPLATE_MOTION ? defaultMotion(scene) : value;
}

/** Option hiệu ứng của từng cảnh: "Theo mẫu" hiện đúng hiệu ứng template. */
function motionOptionsFor(scene: Scene): { value: string; label: string }[] {
  const fallback = defaultMotion(scene);
  return [
    { value: TEMPLATE_MOTION, label: `Theo mẫu — ${MOTION_LABEL[fallback] ?? fallback}` },
    ...MOTION_OPTIONS.map((option) => ({ value: option, label: MOTION_LABEL[option] ?? option })),
  ];
}

/** Nạp lại bản nháp khi sang phiên bản mới; cùng phiên bản thì giữ nguyên chữ người dùng đang gõ. */
function resetDrafts(): void {
  const drafts: Record<string, string> = {};
  const motions: Record<string, string> = {};
  const opens: Record<string, boolean> = {};
  for (const scene of props.scenes) {
    drafts[scene.id] = scene.narration;
    // Cảnh đang dùng đúng hiệu ứng mặc định thì hiện "Theo mẫu" thay vì một hiệu ứng cụ thể.
    motions[scene.id] = scene.visual.motion === defaultMotion(scene) ? TEMPLATE_MOTION : scene.visual.motion;
    opens[scene.id] = false;
  }
  narrationDraft.value = drafts;
  motionDraft.value = motions;
  reviseInstruction.value = {};
  openRevise.value = opens;
}

watch(() => props.versionId, resetDrafts, { immediate: true });

function isDirty(scene: Scene): boolean {
  return (narrationDraft.value[scene.id] ?? '') !== scene.narration || resolvedMotion(scene) !== scene.visual.motion;
}

function canAskAi(_scene: Scene): boolean {
  // Cảnh đã sửa tay vẫn nhờ AI được: người dùng chủ động bấm thì AI mới ghi đè.
  return props.canReview && !props.busy;
}

async function save(scene: Scene): Promise<void> {
  const narration = narrationDraft.value[scene.id] ?? '';
  const ok = await store.saveScene(scene, narration, resolvedMotion(scene));
  if (!ok) return;

  // Với cảnh ảnh AI: lưu lời thoại xong gọi AI tạo ảnh mới dựa trên kịch bản vừa sửa.
  if (scene.visual.type === 'ai_image') {
    const latest = store.detail?.version?.spec.scenes.find((item) => item.id === scene.id) ?? scene;
    await store.regenerateSceneImage(latest, buildSceneImagePrompt(narration, latest.visual.prompt));
  }
  emit('preview', scene.id);
}

async function revise(scene: Scene): Promise<void> {
  const ok = await store.reviseScene(scene, reviseInstruction.value[scene.id] ?? '');
  if (ok) {
    openRevise.value[scene.id] = false;
    emit('preview', scene.id);
  }
}

/** Mở popup nhập prompt để tạo lại ảnh khi ảnh AI hiện tại chưa ưng ý. */
function openImagePrompt(scene: Scene): void {
  if (!canRegenerateImage(scene)) return;
  promptScene.value = scene;
  promptDraft.value = scene.visual.prompt ?? '';
}

async function submitImagePrompt(): Promise<void> {
  const scene = promptScene.value;
  const prompt = promptDraft.value.trim();
  if (!scene || prompt.length < 3 || regeneratingSceneId.value) return;
  const ok = await store.regenerateSceneImage(scene, prompt);
  if (ok) {
    promptScene.value = null;
    emit('preview', scene.id);
  }
}

function canRegenerateImage(scene: Scene): boolean {
  return props.canReview && !props.busy && scene.visual.type === 'ai_image';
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
        <video
          v-if="sceneVideo(item.scene)"
          :src="sceneVideo(item.scene) ?? ''"
          :aria-label="`Clip cảnh ${item.index + 1}`"
          class="size-16 shrink-0 rounded-lg border border-line object-cover"
          muted
          loop
          playsinline
          preload="metadata"
        />
        <img
          v-else-if="sceneImage(item.scene)"
          :src="sceneImage(item.scene) ?? ''"
          :alt="`Ảnh cảnh ${item.index + 1}`"
          class="size-16 shrink-0 rounded-lg border border-line object-cover"
          loading="lazy"
        />
        <div class="min-w-0 flex-1 space-y-2">
          <textarea
            v-model="narrationDraft[item.scene.id]"
            rows="4"
            maxlength="400"
            class="field h-auto w-full resize-y py-2 leading-snug"
            :disabled="!canReview || busy"
          />

          <div v-if="openRevise[item.scene.id]" class="flex flex-wrap gap-2">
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
              Gửi AI sửa
            </button>
          </div>
        </div>
      </div>

      <!-- Thanh thao tác luôn nằm cuối cảnh để các nút thẳng hàng. -->
      <div class="mt-3 space-y-2 border-t border-line pt-2.5">
        <label class="flex items-center gap-2 text-[0.8rem] text-muted">
          <span class="shrink-0">Hiệu ứng</span>
          <AppSelect
            :model-value="motionDraft[item.scene.id] ?? TEMPLATE_MOTION"
            :options="motionOptionsFor(item.scene)"
            class="min-w-0 flex-1"
            button-class="h-8 text-[0.8rem]"
            :disabled="!canReview || busy"
            :aria-label="`Hiệu ứng cảnh ${item.index + 1}`"
            @update:model-value="motionDraft[item.scene.id] = String($event)"
          />
        </label>

        <div class="flex flex-wrap items-center justify-end gap-1.5">
          <label
            class="btn btn-sm px-2 text-[0.8rem]"
            :class="{ 'pointer-events-none opacity-60': !canReview || busy }"
            title="Tải clip mp4/webm cho cảnh này — clip giữ nguyên tiếng của nó, không sinh TTS đè"
          >
            <AppIcon
              :name="uploadingSceneId === item.scene.id ? 'rotate-ccw' : 'film'"
              :size="15"
              :class="uploadingSceneId === item.scene.id ? 'animate-spin' : ''"
            />
            {{ item.scene.visual.type === 'video' ? 'Đổi clip' : 'Tải clip' }}
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              class="hidden"
              :disabled="!canReview || busy"
              @change="pickVideo(item.scene, $event)"
            />
          </label>
          <button
            class="btn btn-sm btn-primary px-2 text-[0.8rem]"
            :disabled="!canReview || busy || !isDirty(item.scene)"
            :title="
              item.scene.visual.type === 'ai_image'
                ? 'Lưu lời thoại rồi gọi AI tạo lại ảnh dựa trên kịch bản vừa sửa'
                : 'Lưu lời thoại và hiệu ứng của cảnh'
            "
            @click="save(item.scene)"
          >
            <AppIcon
              :name="
                savingSceneId === item.scene.id || regeneratingSceneId === item.scene.id
                  ? 'rotate-ccw'
                  : item.scene.visual.type === 'ai_image'
                    ? 'sparkles'
                    : 'check'
              "
              :size="15"
              :class="savingSceneId === item.scene.id || regeneratingSceneId === item.scene.id ? 'animate-spin' : ''"
            />
            {{ item.scene.visual.type === 'ai_image' ? 'Lưu & tạo ảnh AI' : 'Lưu cảnh' }}
          </button>
          <button
            class="btn btn-sm px-2 text-[0.8rem]"
            :disabled="!canAskAi(item.scene)"
            title="AI viết lại lời thoại của cảnh này"
            @click="openRevise[item.scene.id] = !openRevise[item.scene.id]"
          >
            <AppIcon name="sparkles" :size="15" /> AI sửa lời thoại
          </button>
          <button
            v-if="item.scene.visual.type === 'ai_image'"
            class="btn btn-sm px-2 text-[0.8rem]"
            :disabled="!canRegenerateImage(item.scene)"
            title="Nhập prompt mới để tạo lại ảnh AI khi ảnh hiện tại chưa ưng ý"
            @click="openImagePrompt(item.scene)"
          >
            <AppIcon
              :name="regeneratingSceneId === item.scene.id ? 'rotate-ccw' : 'image'"
              :size="15"
              :class="regeneratingSceneId === item.scene.id ? 'animate-spin' : ''"
            />
            Tạo lại ảnh
          </button>
        </div>

        <span v-if="item.scene.lock" class="block text-[0.8rem] text-muted">
          Cảnh đã sửa tay — AI chỉ ghi đè lời thoại khi bạn bấm “AI sửa lời thoại”.
        </span>
      </div>
    </li>
  </ul>

  <AppModal
    :open="promptScene !== null"
    title="Tạo lại ảnh AI"
    description="Nhập prompt mô tả ảnh mới. Lời thoại và các cảnh khác giữ nguyên."
    :width="560"
    :busy="regeneratingSceneId !== null"
    @close="promptScene = null"
  >
    <label class="block">
      <span class="form-label">Prompt ảnh</span>
      <textarea
        v-model="promptDraft"
        rows="5"
        maxlength="1024"
        class="field h-auto w-full py-2 leading-snug"
        placeholder="Ví dụ: cận cảnh tai nghe Baseus trên bàn gỗ, ánh sáng ấm, nền mờ…"
        :disabled="regeneratingSceneId !== null"
      />
    </label>
    <p class="mt-2 text-[0.8rem] text-muted">
      Prompt càng rõ bố cục/ánh sáng/chủ thể, ảnh càng đúng ý. {{ promptDraft.length }}/1024
    </p>

    <template #footer>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn" :disabled="regeneratingSceneId !== null" @click="promptScene = null">Huỷ</button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="regeneratingSceneId !== null || promptDraft.trim().length < 3"
          @click="submitImagePrompt"
        >
          <AppIcon
            :name="regeneratingSceneId !== null ? 'rotate-ccw' : 'sparkles'"
            :size="16"
            :class="regeneratingSceneId !== null ? 'animate-spin' : ''"
          />
          {{ regeneratingSceneId !== null ? 'Đang tạo…' : 'Tạo ảnh mới' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
