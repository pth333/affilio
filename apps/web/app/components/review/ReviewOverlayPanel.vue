<script setup lang="ts">
// Phase 1 của editor: một lớp chữ + một track nhạc, chọn font/màu/vị trí và thể loại nhạc.
// Video chính vẫn dựng từ kịch bản + AI; đây là các lớp phủ tuỳ chọn, lưu thành version mới.
import { useReviewStore } from '~/stores/review';
import {
  FONT_GROUPS,
  FONT_GROUP_LABEL,
  FONT_OPTIONS,
  FONT_STACK,
  MUSIC_GENRES,
  MUSIC_GENRE_LABEL,
  TEXT_COLOR_PRESETS,
  TEXT_POSITION_LABEL,
  TEXT_SIZE_OPTIONS,
  findMusicTrack,
  tracksForGenre,
  type MusicGenre,
} from '~/utils/editor';
import {
  TEXT_POSITIONS,
  type MusicTrackId,
  type TextFont,
  type TextPosition,
  type VideoEdit,
} from '~/types';

const props = defineProps<{
  versionId: string;
  edit: VideoEdit;
  /** Câu hook/đoạn đầu để gợi ý khi bật chữ. */
  defaultText: string;
  canReview: boolean;
  busy: boolean;
}>();

const store = useReviewStore();

const textEnabled = ref(false);
const content = ref('');
const font = ref<TextFont>('be-vietnam');
const size = ref(36);
const color = ref('#ffffff');
const position = ref<TextPosition>('bottom');
const background = ref(false);

const musicEnabled = ref(false);
const genre = ref<MusicGenre>('lofi');
const track = ref<MusicTrackId>('lofi-sunset');
const volume = ref(0.3);

/** Nạp lại theo version đang xem; cùng version thì giữ nguyên lựa chọn người dùng đang chỉnh. */
function resetFromEdit(): void {
  const text = props.edit.textLayers[0];
  textEnabled.value = Boolean(text);
  if (text) {
    content.value = text.content;
    font.value = text.font;
    size.value = text.size;
    color.value = text.color;
    position.value = text.position;
    background.value = text.background;
  } else {
    content.value = '';
    font.value = 'be-vietnam';
    size.value = 36;
    color.value = '#ffffff';
    position.value = 'bottom';
    background.value = false;
  }

  const audio = props.edit.audioTracks[0];
  musicEnabled.value = Boolean(audio);
  if (audio) {
    track.value = audio.track;
    volume.value = audio.volume;
    genre.value = findMusicTrack(audio.track)?.genre ?? 'lofi';
  } else {
    track.value = 'lofi-sunset';
    volume.value = 0.3;
    genre.value = 'lofi';
  }
}

watch(() => [props.versionId, props.edit] as const, resetFromEdit, { deep: true, immediate: true });

/** Giữ các lớp ngoài UI Phase 1 (nếu có) và chỉ thay lớp đầu tiên. */
function buildEdit(): VideoEdit {
  const textLayers = [...props.edit.textLayers.slice(1)];
  if (textEnabled.value && content.value.trim()) {
    textLayers.unshift({
      id: props.edit.textLayers[0]?.id ?? 'text-1',
      content: content.value.trim(),
      font: font.value,
      size: size.value,
      color: color.value,
      position: position.value,
      background: background.value,
    });
  }

  const audioTracks = [...props.edit.audioTracks.slice(1)];
  if (musicEnabled.value) {
    audioTracks.unshift({
      id: props.edit.audioTracks[0]?.id ?? 'audio-1',
      track: track.value,
      volume: volume.value,
    });
  }
  return { textLayers, audioTracks, outputSize: props.edit.outputSize ?? '9:16' };
}

const draft = computed(buildEdit);
/** Bản cũ có thể chưa có outputSize; chuẩn hoá để nút Lưu không bật oan. */
const baseEdit = computed<VideoEdit>(() => ({
  textLayers: props.edit.textLayers,
  audioTracks: props.edit.audioTracks,
  outputSize: props.edit.outputSize ?? '9:16',
}));
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(baseEdit.value));
const contentMissing = computed(() => textEnabled.value && !content.value.trim());
const canSave = computed(() => props.canReview && !props.busy && dirty.value && !contentMissing.value);
const trackOptions = computed(() => tracksForGenre(genre.value));
const selectedTrack = computed(() => findMusicTrack(track.value));
const previewAlign = computed(() => ({ top: 'items-start', center: 'items-center', bottom: 'items-end' })[position.value]);
const previewSize = computed(() => Math.min(size.value, 30));

function onTextToggle(): void {
  if (textEnabled.value && !content.value.trim()) content.value = props.defaultText.slice(0, 200);
}

function onGenreChange(): void {
  if (!trackOptions.value.some((item) => item.id === track.value)) {
    track.value = trackOptions.value[0]?.id ?? 'lofi-sunset';
  }
}

async function save(): Promise<void> {
  if (!canSave.value) return;
  await store.saveEdit(draft.value);
}
</script>

<template>
  <div class="card p-5">
    <div class="mb-1 flex items-center gap-2">
      <AppIcon name="type" :size="16" class="text-primary" />
      <p class="font-semibold">Chữ &amp; nhạc</p>
    </div>
    <p class="mb-3 text-[0.82rem] text-muted">
      Video chính dựng từ kịch bản + AI. Chữ và nhạc là lớp phủ tuỳ chọn, có thể bật riêng.
    </p>

    <!-- Text -->
    <label class="flex items-center justify-between gap-2 text-[0.85rem] font-medium">
      <span>Chèn chữ</span>
      <input v-model="textEnabled" type="checkbox" class="size-4 accent-primary" :disabled="!canReview || busy" @change="onTextToggle" />
    </label>

    <div v-if="textEnabled" class="mt-2 space-y-3">
      <textarea
        v-model="content"
        rows="2"
        maxlength="200"
        class="field h-auto w-full py-2 leading-snug"
        placeholder="Nhập chữ muốn chèn lên video…"
        :disabled="!canReview || busy"
      />
      <p v-if="contentMissing" class="text-[0.8rem] text-bad">Nhập nội dung chữ hoặc tắt “Chèn chữ”.</p>

      <div>
        <label class="block text-[0.8rem] font-medium">Font</label>
        <select v-model="font" class="field mt-1 w-full" :disabled="!canReview || busy">
          <optgroup v-for="group in FONT_GROUPS" :key="group" :label="FONT_GROUP_LABEL[group]">
            <option
              v-for="item in FONT_OPTIONS.filter((option) => option.group === group)"
              :key="item.key"
              :value="item.key"
            >
              {{ item.label }}
            </option>
          </optgroup>
        </select>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[0.8rem] font-medium">Cỡ chữ</label>
          <select v-model.number="size" class="field mt-1 w-full" :disabled="!canReview || busy">
            <option v-for="item in TEXT_SIZE_OPTIONS" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </div>
        <div>
          <label class="block text-[0.8rem] font-medium">Vị trí</label>
          <select v-model="position" class="field mt-1 w-full" :disabled="!canReview || busy">
            <option v-for="item in TEXT_POSITIONS" :key="item" :value="item">{{ TEXT_POSITION_LABEL[item] }}</option>
          </select>
        </div>
      </div>

      <div>
        <label class="block text-[0.8rem] font-medium">Màu chữ</label>
        <div class="mt-1 flex flex-wrap items-center gap-1.5">
          <button
            v-for="preset in TEXT_COLOR_PRESETS"
            :key="preset"
            type="button"
            class="size-6 rounded-full border border-line"
            :style="{ background: preset }"
            :title="preset"
            :disabled="!canReview || busy"
            @click="color = preset"
          />
          <input v-model="color" type="color" class="h-7 w-9 cursor-pointer rounded border border-line bg-transparent" :disabled="!canReview || busy" />
        </div>
      </div>

      <label class="flex items-center gap-2 text-[0.82rem]">
        <input v-model="background" type="checkbox" class="size-4 accent-primary" :disabled="!canReview || busy" />
        Nền mờ phía sau chữ
      </label>

      <div
        class="grid h-24 overflow-hidden rounded-xl bg-[#241a16] px-3 py-2"
        :class="previewAlign"
      >
        <p
          class="max-w-full text-center leading-tight font-semibold break-words"
          :class="background ? 'rounded bg-black/50 px-2 py-1' : ''"
          :style="{ fontFamily: FONT_STACK[font], color, fontSize: `${previewSize}px` }"
        >
          {{ content.trim() || 'Chữ mẫu' }}
        </p>
      </div>
    </div>

    <!-- Music -->
    <label class="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 text-[0.85rem] font-medium">
      <span>Chèn nhạc</span>
      <input v-model="musicEnabled" type="checkbox" class="size-4 accent-primary" :disabled="!canReview || busy" />
    </label>

    <div v-if="musicEnabled" class="mt-2 space-y-3">
      <div>
        <label class="block text-[0.8rem] font-medium">Thể loại</label>
        <select v-model="genre" class="field mt-1 w-full" :disabled="!canReview || busy" @change="onGenreChange">
          <option v-for="item in MUSIC_GENRES" :key="item" :value="item">{{ MUSIC_GENRE_LABEL[item] }}</option>
        </select>
      </div>

      <div>
        <label class="block text-[0.8rem] font-medium">Track</label>
        <select v-model="track" class="field mt-1 w-full" :disabled="!canReview || busy">
          <option v-for="item in trackOptions" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <p v-if="selectedTrack" class="mt-1 text-[0.78rem] text-muted">
          {{ MUSIC_GENRE_LABEL[selectedTrack.genre] }} · {{ formatTimecode(selectedTrack.duration) }}
        </p>
      </div>

      <div>
        <label class="flex items-center justify-between text-[0.8rem] font-medium">
          <span>Âm lượng</span>
          <span class="text-muted">{{ Math.round(volume * 100) }}%</span>
        </label>
        <input v-model.number="volume" type="range" min="0" max="1" step="0.05" class="mt-1 w-full accent-primary" :disabled="!canReview || busy" />
      </div>
    </div>

    <button class="btn btn-primary mt-4 w-full" :disabled="!canSave" @click="save">
      <AppIcon :name="busy ? 'rotate-ccw' : 'check'" :size="16" :class="busy ? 'animate-spin' : ''" />
      Lưu chỉnh sửa
    </button>
    <p v-if="!canReview" class="mt-2 text-[0.8rem] text-muted">Chỉ chỉnh được khi video đang chờ duyệt.</p>
  </div>
</template>
