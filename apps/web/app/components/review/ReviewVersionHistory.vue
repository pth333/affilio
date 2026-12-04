<script setup lang="ts">
// Tab trượt từ phải: danh sách version, bấm một bản để mở/đóng chi tiết ngay dưới bản đó.
import { storeToRefs } from 'pinia';
import { useReviewStore } from '~/stores/review';
import { FONT_OPTIONS, OUTPUT_SIZE_LABEL, TEXT_POSITION_LABEL, findMusicTrack } from '~/utils/editor';
import { VERSION_SOURCE_LABEL, type VideoVersionSummary } from '~/types';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useReviewStore();
const { versions, versionDetail, loadingVersions, loadingVersionDetail, canRestore, busy } = storeToRefs(store);

/** Version đang xổ chi tiết; bấm lại chính nó để thu gọn. */
const expandedId = ref<string | null>(null);

watch(
  () => props.open,
  (open) => {
    if (!open) {
      expandedId.value = null;
      store.clearVersionDetail();
      return;
    }
    if (!versions.value.length) void store.loadVersions();
  },
);

function close(): void {
  expandedId.value = null;
  store.clearVersionDetail();
  emit('close');
}

function toggle(version: VideoVersionSummary): void {
  if (expandedId.value === version.id) {
    expandedId.value = null;
    store.clearVersionDetail();
    return;
  }
  expandedId.value = version.id;
  void store.loadVersionDetail(version.id);
}

const textLayer = computed(() => versionDetail.value?.version.spec.edit?.textLayers[0] ?? null);
const audioTrack = computed(() => versionDetail.value?.version.spec.edit?.audioTracks[0] ?? null);
const outputSizeLabel = computed(() => OUTPUT_SIZE_LABEL[versionDetail.value?.version.spec.edit?.outputSize ?? '9:16']);
const musicTrack = computed(() => (audioTrack.value ? findMusicTrack(audioTrack.value.track) : undefined));
const fontLabel = computed(() => {
  const layer = textLayer.value;
  return layer ? (FONT_OPTIONS.find((font) => font.key === layer.font)?.label ?? layer.font) : '';
});

async function askRestore(): Promise<void> {
  const detail = versionDetail.value;
  if (!detail || detail.isCurrent || !canRestore.value || busy.value) return;
  const confirmed = await askConfirm({
    title: `Khôi phục phiên bản v${detail.version.versionNo}`,
    message: 'Video sẽ quay về chờ duyệt, bản hiện tại vẫn được giữ trong lịch sử.',
    confirmLabel: 'Khôi phục',
  });
  if (!confirmed) return;
  const restored = await store.restoreVersion(detail.version.id);
  if (restored) close();
}
</script>

<template>
  <Transition
    enter-active-class="transition-opacity"
    enter-from-class="opacity-0"
    leave-active-class="transition-opacity"
    leave-to-class="opacity-0"
  >
    <div v-if="open" class="fixed inset-0 z-30 bg-black/30" @click="close" />
  </Transition>

  <Transition
    enter-active-class="transition-transform duration-200"
    enter-from-class="translate-x-full"
    leave-active-class="transition-transform duration-200"
    leave-to-class="translate-x-full"
  >
    <aside
      v-if="open"
      class="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-line bg-surface shadow-xl sm:w-1/4 sm:min-w-[340px] sm:max-w-[480px]"
      role="dialog"
      aria-modal="true"
      aria-label="Lịch sử phiên bản"
    >
      <div class="flex items-center gap-2 border-b border-line px-4 py-3">
        <p class="truncate font-semibold">Lịch sử phiên bản</p>
        <span class="badge bg-hover text-muted">{{ versions.length }}</span>
        <button
          type="button"
          class="icon-btn ml-auto size-8 text-muted hover:bg-hover"
          title="Đóng"
          aria-label="Đóng"
          @click="close"
        >
          <AppIcon name="x" :size="18" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-4 py-4">
        <p v-if="loadingVersions && versions.length === 0" class="text-[0.85rem] text-muted">Đang tải lịch sử…</p>
        <ul v-else class="space-y-2">
          <li
            v-for="version in versions"
            :key="version.id"
            class="overflow-hidden rounded-lg border border-line"
            :class="version.id === store.detail?.video.currentVersionId ? 'border-primary/30' : ''"
          >
            <button
              type="button"
              class="flex w-full items-start gap-2 px-3 py-3 text-left transition-colors hover:bg-hover"
              :class="version.id === store.detail?.video.currentVersionId ? 'bg-primary-soft/40' : ''"
              :aria-expanded="expandedId === version.id"
              @click="toggle(version)"
            >
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span class="badge bg-hover text-fg">v{{ version.versionNo }}</span>
                  <span
                    v-if="version.id === store.detail?.video.currentVersionId"
                    class="text-[0.78rem] font-medium text-primary-strong"
                  >
                    Hiện tại
                  </span>
                </span>
                <span class="mt-1 block text-[0.8rem] text-muted">
                  {{ VERSION_SOURCE_LABEL[version.source] ?? version.source }} · {{ formatDateTime(version.createdAt) }}
                </span>
                <span v-if="version.changeSummary" class="mt-0.5 block truncate text-[0.8rem] text-muted" :title="version.changeSummary">
                  {{ version.changeSummary }}
                </span>
              </span>
              <AppIcon
                name="chevron-down"
                :size="16"
                class="mt-1 shrink-0 text-muted transition-transform"
                :class="expandedId === version.id ? 'rotate-180' : ''"
              />
            </button>

            <div v-if="expandedId === version.id" class="border-t border-line bg-bg/40 px-3 py-3">
              <p v-if="loadingVersionDetail && versionDetail?.version.id !== version.id" class="text-[0.82rem] text-muted">
                Đang tải…
              </p>
              <div v-else-if="versionDetail?.version.id === version.id" class="space-y-4">
                <section>
                  <p class="eyebrow mb-2">Chữ &amp; nhạc</p>
                  <div class="rounded-lg bg-hover p-3 text-[0.85rem]">
                    <p class="mb-1"><span class="font-medium">Kích thước:</span> {{ outputSizeLabel }}</p>
                    <template v-if="textLayer">
                      <p><span class="font-medium">Text:</span> {{ textLayer.content }}</p>
                      <p class="text-[0.78rem] text-muted">
                        {{ fontLabel }} · {{ textLayer.size }}px · {{ TEXT_POSITION_LABEL[textLayer.position] }}
                      </p>
                    </template>
                    <p v-else class="text-muted">Không chèn chữ.</p>
                    <p v-if="musicTrack" class="mt-2">
                      <span class="font-medium">Music:</span> {{ musicTrack.name }}
                      <span class="text-muted">· {{ Math.round((audioTrack?.volume ?? 0) * 100) }}%</span>
                    </p>
                    <p v-else class="mt-1 text-muted">Không chèn nhạc.</p>
                  </div>
                </section>

                <section>
                  <p class="eyebrow mb-2">Cảnh ({{ versionDetail.version.spec.scenes.length }})</p>
                  <ul class="space-y-2">
                    <li
                      v-for="(scene, index) in versionDetail.version.spec.scenes"
                      :key="scene.id"
                      class="rounded-lg border border-line p-3"
                    >
                      <span class="badge bg-hover text-muted">
                        {{ index + 1 }} · {{ SCENE_ROLE_LABEL[scene.role] ?? scene.role }}
                      </span>
                      <p class="mt-1 text-[0.85rem]">{{ scene.narration }}</p>
                    </li>
                  </ul>
                </section>

                <section v-if="versionDetail.check">
                  <p class="eyebrow mb-2">Kiểm tra tự động</p>
                  <span class="badge" :class="versionDetail.check.passed ? 'bg-ok-soft text-ok' : 'bg-bad-soft text-bad'">
                    {{ versionDetail.check.passed ? 'Đạt' : 'Cần xem' }}
                  </span>
                  <ul class="mt-2 space-y-1.5 text-[0.82rem]">
                    <li v-for="rule in versionDetail.check.rules" :key="rule.rule" class="flex items-start gap-2">
                      <AppIcon
                        :name="rule.passed ? 'circle-check' : 'triangle-alert'"
                        :size="15"
                        class="mt-0.5"
                        :class="rule.passed ? 'text-ok' : 'text-warn'"
                      />
                      <span :class="rule.passed ? '' : 'text-warn'">
                        {{ CHECK_RULE_LABEL[rule.rule] ?? rule.rule }}
                        <span v-if="rule.message"> — {{ rule.message }}</span>
                      </span>
                    </li>
                  </ul>
                </section>
                <p v-else class="text-[0.82rem] text-muted">Chưa có kiểm tra cho phiên bản này.</p>

                <div class="border-t border-line pt-3">
                  <button
                    v-if="!versionDetail.isCurrent"
                    type="button"
                    class="btn btn-primary w-full"
                    :disabled="!canRestore || busy"
                    @click="askRestore"
                  >
                    <AppIcon name="rotate-ccw" :size="16" :class="busy ? 'animate-spin' : ''" />
                    Khôi phục bản này
                  </button>
                  <p v-else class="text-[0.82rem] text-muted">Đây là phiên bản hiện tại.</p>
                  <p v-if="!versionDetail.isCurrent && !canRestore" class="mt-2 text-[0.8rem] text-muted">
                    Chỉ khôi phục được khi video đang chờ duyệt, cần sửa, sẵn sàng hoặc lỗi.
                  </p>
                </div>
              </div>
              <p v-else class="text-[0.82rem] text-muted">Không tải được phiên bản này.</p>
            </div>
          </li>
          <li v-if="versions.length === 0" class="py-2 text-[0.85rem] text-muted">Chưa có phiên bản nào.</li>
        </ul>
      </div>
    </aside>
  </Transition>
</template>
