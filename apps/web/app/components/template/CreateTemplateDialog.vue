<script setup lang="ts">
// Popup "Tạo mẫu": khai báo khung cảnh cho một định dạng kịch bản riêng của workspace.
// Gửi xong đóng popup và báo trang tải lại danh sách; template là append-only nên chưa có sửa trực tiếp.
import type { ScriptTemplate } from '~/types';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [] }>();

/** Một cảnh trong trình soạn: vai trò + gợi ý nội dung + hiệu ứng riêng (rỗng = theo mẫu). */
interface DraftScene {
  role: string;
  brief: string;
  motion: string;
}

/** Khớp `scenes.max(12)` của schema template bên core. */
const MAX_SCENES = 12;
const DEFAULT_TONE = 'thân thiện, thuyết phục, không cam kết quá đà';

const name = ref('');
const tone = ref(DEFAULT_TONE);
const maxSentences = ref(2);
const motion = ref('static');
const voiceName = ref<string>(TEMPLATE_VOICES[0].name);
const scenes = ref<DraftScene[]>([]);
const busy = ref(false);

const voice = computed(() => TEMPLATE_VOICES.find((item) => item.name === voiceName.value) ?? TEMPLATE_VOICES[0]);
const roleOptions = Object.keys(SCENE_ROLE_LABEL).map((role) => ({ value: role, label: SCENE_ROLE_LABEL[role] ?? role }));
const sceneMotionOptions = [
  { value: '', label: 'Theo mẫu' },
  ...MOTION_OPTIONS.map((option) => ({ value: option, label: MOTION_LABEL[option] ?? option })),
];
const motionOptions = MOTION_OPTIONS.map((option) => ({ value: option, label: MOTION_LABEL[option] ?? option }));
const sentenceOptions = [1, 2, 3, 4].map((count) => ({ value: count, label: `${count} câu` }));
const voiceOptions = TEMPLATE_VOICES.map((item) => ({ value: item.name, label: item.label }));
const canSubmit = computed(
  () =>
    name.value.trim().length > 0 &&
    scenes.value.length > 0 &&
    scenes.value.every((scene) => Boolean(scene.role)) &&
    !busy.value,
);

function reset(): void {
  name.value = '';
  tone.value = DEFAULT_TONE;
  maxSentences.value = 2;
  motion.value = 'static';
  voiceName.value = TEMPLATE_VOICES[0].name;
  scenes.value = DEFAULT_TEMPLATE_SCENES.map((scene) => ({ ...scene }));
}

// Mount lại mỗi lần mở nên reset sạch để không lẫn dữ liệu của lần tạo trước.
watch(
  () => props.open,
  (open) => {
    if (open) reset();
  },
);

function addScene(): void {
  if (scenes.value.length >= MAX_SCENES) return;
  scenes.value = [...scenes.value, { role: 'benefit', brief: '', motion: '' }];
}

function removeScene(index: number): void {
  if (scenes.value.length <= 1) return;
  scenes.value = scenes.value.filter((_, position) => position !== index);
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  busy.value = true;
  try {
    const content: ScriptTemplate['content'] = {
      scenes: scenes.value.map((scene) => ({
        role: scene.role,
        ...(scene.brief.trim() ? { brief: scene.brief.trim() } : {}),
        ...(scene.motion ? { motion: scene.motion } : {}),
      })),
      tone: tone.value.trim() || DEFAULT_TONE,
      voice: { provider: voice.value.provider, name: voice.value.name, language: voice.value.language },
      maxSentencesPerScene: maxSentences.value,
      motion: motion.value,
    };
    await templateApi.createTemplate({ name: name.value.trim(), content });
    message.success(`Đã tạo định dạng “${name.value.trim()}”.`);
    emit('created');
    emit('close');
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppModal
    :open="props.open"
    :busy="busy"
    :width="760"
    eyebrow="Định dạng mới"
    title="Tạo định dạng kịch bản"
    description="Khai báo thứ tự cảnh và gợi ý nội dung; AI viết kịch bản theo đúng khung này. Định dạng đã tạo dùng được ngay."
    @close="emit('close')"
  >
    <div class="space-y-5">
      <div>
        <label class="form-label" for="template-name">Tên định dạng</label>
        <input id="template-name" v-model="name" class="field w-full" maxlength="80" placeholder="Vd: Review nhanh 3 lý do" />
        <p class="form-hint">Tên hiện ở màn Định dạng & mẫu và trong popup chọn định dạng khi AI viết kịch bản.</p>
      </div>

      <div>
        <p class="form-label">Khung cảnh</p>
        <p class="mb-2 text-[0.82rem] text-muted">
          Đúng thứ tự muốn có trong kịch bản — tối đa {{ MAX_SCENES }} cảnh. Cảnh demo/proof nên dùng ảnh sản phẩm thật.
        </p>
        <ul class="space-y-2">
          <li v-for="(scene, index) in scenes" :key="index" class="rounded-xl border border-line p-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[0.8rem] font-semibold text-muted">Cảnh {{ index + 1 }}</span>
              <button
                type="button"
                class="icon-btn size-7 text-muted hover:text-bad"
                :disabled="scenes.length <= 1 || busy"
                title="Xoá cảnh"
                aria-label="Xoá cảnh"
                @click="removeScene(index)"
              >
                <AppIcon name="trash-2" :size="15" />
              </button>
            </div>
            <div class="mt-2 grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)_150px]">
              <AppSelect
                v-model="scene.role"
                :options="roleOptions"
                class="w-full"
                aria-label="Vai trò cảnh"
                :disabled="busy"
              />
              <input
                v-model="scene.brief"
                class="field h-9 w-full"
                maxlength="140"
                placeholder="Gợi ý nội dung cho cảnh này"
                aria-label="Gợi ý nội dung cho cảnh"
                :disabled="busy"
              />
              <AppSelect
                v-model="scene.motion"
                :options="sceneMotionOptions"
                class="w-full"
                aria-label="Hiệu ứng riêng của cảnh"
                :disabled="busy"
              />
            </div>
          </li>
        </ul>
        <button type="button" class="btn btn-sm mt-2" :disabled="scenes.length >= MAX_SCENES || busy" @click="addScene">
          <AppIcon name="plus" :size="15" /> Thêm cảnh
        </button>
      </div>

      <div>
        <label class="form-label" for="template-tone">Giọng điệu</label>
        <textarea id="template-tone" v-model="tone" class="field min-h-[72px] w-full" maxlength="200" :disabled="busy" />
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        <div>
          <label class="form-label" for="template-sentences">Số câu tối đa mỗi cảnh</label>
          <AppSelect button-id="template-sentences" v-model="maxSentences" :options="sentenceOptions" class="w-full" :disabled="busy" />
        </div>
        <div>
          <label class="form-label" for="template-motion">Hiệu ứng mặc định</label>
          <AppSelect button-id="template-motion" v-model="motion" :options="motionOptions" class="w-full" :disabled="busy" />
        </div>
        <div class="sm:col-span-2">
          <label class="form-label" for="template-voice">Giọng đọc</label>
          <AppSelect button-id="template-voice" v-model="voiceName" :options="voiceOptions" class="w-full" :disabled="busy" />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <p class="mr-auto text-[0.82rem] text-muted">Tạo xong, định dạng xuất hiện ở tab “Mẫu của tôi”.</p>
        <button type="button" class="btn" :disabled="busy" @click="emit('close')">Huỷ</button>
        <button type="button" class="btn btn-primary" :disabled="!canSubmit" @click="submit">
          <AppIcon :name="busy ? 'rotate-ccw' : 'plus'" :size="16" :class="busy ? 'animate-spin' : ''" />
          {{ busy ? 'Đang tạo…' : 'Tạo mẫu' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
