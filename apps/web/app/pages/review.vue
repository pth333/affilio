<script setup lang="ts">
// Hộp thư duyệt: video do worker xử lý xong (pending_review) xuất hiện ở đây.
// Trang chỉ điều phối; state dùng chung nằm ở stores/review.ts, giao diện tách thành các component review/*.
import { FINAL_RENDER_STATUSES, PUBLISHABLE_VIDEO_STATUSES } from '#affilio-state';
import { storeToRefs } from 'pinia';
import { useReviewStore, type InboxGroup } from '~/stores/review';
import { OUTPUT_SIZES, STATUS_LABEL, type OutputSize, type ReviewDecision, type VideoStatus } from '~/types';
import { EMPTY_EDIT, OUTPUT_SIZE_LABEL, OUTPUT_SIZE_PLATFORM_HINT } from '~/utils/editor';
import { cloudflareQuotaMessage, shortVoiceLabel, videoErrorMessage, videoFailedStepLabel } from '~/utils/helpers';

definePageMeta({ title: 'Hộp thư duyệt' });

const route = useRoute();
const router = useRouter();
const store = useReviewStore();
const {
  pendingVideos,
  pendingCount,
  failedVideos,
  failedCount,
  renderingVideos,
  renderingCount,
  otherVideos,
  otherCount,
  totalCount,
  detail,
  selectedId,
  selectedForApproval,
  bulkApproving,
  selectedForApprovalCount,
  allSelectableSelected,
  inboxState,
  inboxPagination,
  loadingInbox,
  loadingDetail,
  busy,
  canReview,
  canApprove,
  canChangeOutputSize,
  canUploadSceneImage,
  uploadingSceneId,
  voiceCatalog,
  voiceSaving,
  status,
  scenes,
} = storeToRefs(store);

const showVersions = ref(false);
/** Bộ lọc mục "Trạng thái khác" lấy từ URL (?otherStatus=...) để mở lại link là giữ đúng bộ lọc. */
const otherStatus = computed(() => parseVideoStatusQuery(route.query.otherStatus));
const inboxPage = {
  pending: useRoutePage('pendingPage'),
  failed: useRoutePage('failedPage'),
  rendering: useRoutePage('renderingPage'),
  other: useRoutePage('otherPage'),
};

function loadInboxPages(): Promise<void> {
  return store.setInboxQuery({
    pending: inboxPage.pending.value, failed: inboxPage.failed.value,
    rendering: inboxPage.rendering.value, other: inboxPage.other.value,
  }, otherStatus.value);
}

function setInboxPage(group: InboxGroup, page: number): void {
  inboxPage[group].value = page;
}
/** Tỉ lệ đang xem; đổi select sẽ cập nhật ngay, lưu khi bấm Lưu chỉnh sửa. */
const previewSize = ref<OutputSize>('9:16');
/** Giọng đọc lấy từ spec (nguồn chính); dropdown lấy danh mục từ API `/voices`. */
const currentVoiceName = computed(() => scenes.value[0]?.voice?.name ?? '');
const voiceOptions = computed(() => {
  const catalog = voiceCatalog.value?.voices ?? [];
  const options = catalog.map((voice) => ({
    value: voice.name,
    label: shortVoiceLabel(voice.label) || voice.name,
    description: `${voice.label} · ${voice.language}`,
  }));
  // Giọng đang lưu có thể là giọng cũ/khác provider → vẫn hiện để không bị trống.
  if (currentVoiceName.value && !options.some((option) => option.value === currentVoiceName.value)) {
    options.unshift({ value: currentVoiceName.value, label: 'Hiện tại', description: currentVoiceName.value });
  }
  return options;
});

onMounted(() => {
  void store.loadVoices();
});

async function chooseVoice(value: string | number): Promise<void> {
  const name = String(value);
  const option = voiceCatalog.value?.voices.find((voice) => voice.name === name);
  if (!option || option.name === currentVoiceName.value) return;
  await store.setVoice(option.name, option.language);
}
const sizeOptions = computed(() =>
  OUTPUT_SIZES.map((size) => ({
    value: size,
    label: OUTPUT_SIZE_LABEL[size],
    description: OUTPUT_SIZE_PLATFORM_HINT[size],
  })),
);
/** Cảnh đang xem trên preview; bấm timeline chỉ đổi cảnh, không nhảy tới editor. */
const activeSceneId = ref('');
/** Tăng mỗi lần chọn cảnh để preview buộc seek lại kể cả khi chọn lại cùng cảnh. */
const previewSeekToken = ref(0);
/** Bảng chữ & nhạc gọn, mở ngay trong khung preview. */
const showOverlayPanel = ref(false);
/** Quyết định đang chờ xác nhận trong popup. */
const pendingDecision = ref<ReviewDecision | null>(null);

const statusLabel = computed(() => (status.value ? STATUS_LABEL[status.value] : ''));
const retrying = computed(() => status.value === 'failed');
const rendering = computed(() => !!status.value && FINAL_RENDER_STATUSES.includes(status.value));
const publishable = computed(() => !!status.value && PUBLISHABLE_VIDEO_STATUSES.includes(status.value));

// Không áp dụng quyết định đã mở cho một phiên bản khác do SSE hoặc điều hướng.
watch([selectedId, () => detail.value?.version?.id, status], () => {
  pendingDecision.value = null;
});
const productName = computed(() => detail.value?.product.name ?? '');
const versionNo = computed(() => detail.value?.version?.versionNo ?? null);
/** Bản render đang phát (ưu tiên preview) để lấy đúng mốc thời gian cảnh. */
const activeRender = computed(() => {
  const renders = detail.value?.renders;
  return renders?.preview?.url ? renders.preview : renders?.final?.url ? renders.final : null;
});
/** Khi bản hiện tại lỗi/chưa có bản dựng: phát tạm bản preview gần nhất của version cũ. */
const lastPreview = computed(() => (activeRender.value ? null : (detail.value?.lastPreview ?? null)));
const previewUrl = computed(() => activeRender.value?.url ?? lastPreview.value?.url ?? null);
const sceneTimings = computed(() => activeRender.value?.sceneTimings ?? lastPreview.value?.sceneTimings ?? null);
const totalSeconds = computed(() =>
  buildSceneTimeline(scenes.value, sceneTimings.value).reduce((sum, item) => sum + item.seconds, 0),
);

/** Đồng bộ video đang chọn lên URL để mở lại/đọc link là thấy đúng video. */
function syncQuery(id: string): void {
  const current = typeof route.query.video === 'string' ? route.query.video : '';
  if (current === id) return;
  const query = { ...route.query };
  if (id) query.video = id;
  else delete query.video;
  void router.replace({ query });
}

/** Chọn video chỉ đổi URL; watcher `route.query.video` bên dưới là nơi duy nhất nạp chi tiết. */
function selectVideo(id: string): void {
  pendingDecision.value = null;
  if (id === store.selectedId) return;
  const query = { ...route.query, video: id };
  void router.replace({ query });
}

/** Đổi bộ lọc chỉ ghi lên URL; watcher `route.query.otherStatus` bên dưới là nơi áp lại bộ lọc. */
function selectOtherStatus(value: VideoStatus | ''): void {
  const query = { ...route.query };
  delete query.otherPage;
  if (value) query.otherStatus = value;
  else delete query.otherStatus;
  void router.replace({ query });
}

function selectScene(sceneId: string): void {
  activeSceneId.value = sceneId;
  previewSeekToken.value += 1;
}

/** Video đang phát sang cảnh khác: chỉ đổi highlight, không seek ngược video. */
function syncSceneFromPlayback(sceneId: string): void {
  if (sceneId && sceneId !== activeSceneId.value) activeSceneId.value = sceneId;
}

/** Timeline nhận cả ảnh và clip: chọn đúng đường upload theo loại tệp. */
async function uploadSceneMedia(sceneId: string, file: File): Promise<void> {
  selectScene(sceneId);
  if (file.type.startsWith('video/')) await store.uploadSceneVideo(sceneId, file);
  else await store.uploadSceneImage(sceneId, file);
}

function askDecision(decision: ReviewDecision): void {
  if (decision === 'approve' ? !canApprove.value : !canReview.value) return;
  pendingDecision.value = decision;
}

async function confirmDecision(): Promise<void> {
  const decision = pendingDecision.value;
  if (!decision || busy.value) return;
  const ok = await store.submitDecision(decision);
  if (ok) pendingDecision.value = null;
}

/** Đổi tỉ lệ khung: preview đổi ngay, lưu version mới để render dùng đúng kích thước. */
async function changePreviewSize(next: OutputSize): Promise<void> {
  if (next === previewSize.value || !canChangeOutputSize.value || busy.value) return;
  const previous = previewSize.value;
  previewSize.value = next;
  const saved = await store.saveOutputSize(next);
  if (!saved) previewSize.value = previous;
}

function choosePreviewSize(next: string | number): void {
  void changePreviewSize(next as OutputSize);
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined;

/** SSE báo trạng thái video đổi → làm mới danh sách/chi tiết (debounce để gộp nhiều event liền nhau). */
function scheduleRefresh(): void {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void store.refreshInbox();
    if (store.selectedId) {
      void store.loadDetail(store.selectedId);
      void store.loadVersions(store.selectedId);
    }
  }, 400);
}

useRealtimeEvents((event) => {
  if (event.type === 'video') scheduleRefresh();
});
onMounted(async () => {
  await loadInboxPages();
  const hasQuery = typeof route.query.video === 'string' && route.query.video.length > 0;
  // Ưu tiên video chờ duyệt; chỉ còn video lỗi/đang render/trạng thái khác thì mở video đầu tiên.
  const first = store.pendingVideos[0] ?? store.failedVideos[0] ?? store.renderingVideos[0] ?? store.otherVideos[0];
  if (!hasQuery && first) selectVideo(first.id);
});
onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
  void store.setInboxQuery();
});

// Store tự đổi video (vd. sau khi duyệt) thì đồng bộ ngược lên URL.
watch(selectedId, (id) => syncQuery(id));

// URL là nguồn duy nhất cho việc chọn video: chạy cả lần đầu mở trang và mỗi lần query đổi.
watch(
  () => route.query.video,
  (value) => {
    const id = typeof value === 'string' ? value : '';
    if (id && id !== store.selectedId) void store.selectVideo(id);
  },
  { immediate: true },
);

// URL cũng là nguồn của bộ lọc "Trạng thái khác": back/forward hoặc link ngoài đổi query thì áp lại.
watch([...Object.values(inboxPage), otherStatus], () => { void loadInboxPages(); });

// Đổi video/version thì lấy đúng tỉ lệ đã lưu; khi đang chỉnh thì giữ preview tức thì.
watch(
  () => detail.value?.version?.id,
  () => {
    previewSize.value = detail.value?.version?.spec.edit?.outputSize ?? '9:16';
    if (!scenes.value.some((scene) => scene.id === activeSceneId.value)) {
      activeSceneId.value = scenes.value[0]?.id ?? '';
    }
  },
  { immediate: true },
);

// Bản đang xem chưa có mp4 (video cũ hoặc vừa sửa cảnh) → nhờ worker dựng preview một lần.
watch(
  () => [detail.value?.version?.id, detail.value?.renders?.preview?.url] as const,
  () => {
    const current = detail.value;
    if (!current?.version || current.video.status !== 'pending_review') return;
    if (current.renders?.preview?.url) return;
    void store.ensurePreviewWatch();
  },
  { immediate: true },
);
</script>

<template>
  <PageHeader
    title="Hộp thư duyệt"
    :description="`${pendingCount} chờ duyệt${failedCount ? ` · ${failedCount} lỗi cần duyệt lại` : ''}${renderingCount ? ` · ${renderingCount} đang render` : ''}${otherCount ? ` · ${otherCount} video khác` : ''}. Tất cả video đều xem lại được tại đây.`"
  >
    <template #actions>
      <button class="btn" :disabled="loadingInbox" @click="store.refreshInbox()">
        <AppIcon name="rotate-ccw" :size="16" :class="loadingInbox ? 'animate-spin' : ''" /> Làm mới
      </button>
      <button class="btn" :disabled="!selectedId" @click="showVersions = true">
        <AppIcon name="history" :size="16" /> Phiên bản
      </button>
      <template v-if="detail">
        <button class="btn btn-bad" :disabled="!canReview || busy" @click="askDecision('reject')">
          <AppIcon name="x" :size="16" /> Từ chối
        </button>
        <button class="btn btn-primary" :disabled="!canApprove || busy" @click="askDecision('approve')">
          <AppIcon
            :name="rendering ? 'rotate-ccw' : canApprove ? (retrying ? 'rotate-ccw' : 'check') : 'circle-check'"
            :size="16"
            :class="rendering ? 'animate-spin' : ''"
          />
          {{ rendering ? 'Đang render' : canApprove ? (retrying ? 'Duyệt lại' : 'Duyệt video') : 'Không cần duyệt' }}
        </button>
      </template>
    </template>
  </PageHeader>

  <p v-if="inboxState === 'error'" class="card mb-4 p-4 text-bad" role="alert">
    Không tải được hộp thư. <button class="btn btn-sm ml-2" @click="store.refreshInbox()">Thử lại</button>
  </p>
  <template v-if="!selectedId && !detail && totalCount === 0 && !otherStatus">
    <ReviewEmptyState v-if="inboxState === 'loaded'" />
    <p v-else-if="inboxState !== 'error'" class="card p-5 text-muted" role="status">Đang tải hộp thư…</p>
  </template>

  <div v-else class="grid items-start gap-5 xl:grid-cols-[280px_minmax(0,1fr)_460px]">
    <ReviewInboxList
      :videos="pendingVideos"
      :failed-videos="failedVideos"
      :rendering-videos="renderingVideos"
      :other-videos="otherVideos"
      :other-status="otherStatus"
      :selected-id="selectedId"
      :count="totalCount"
      :pagination="inboxPagination"
      :loading="loadingInbox"
      :selected-ids="selectedForApproval"
      :all-selected="allSelectableSelected"
      :selected-count="selectedForApprovalCount"
      :bulk-busy="bulkApproving"
      :busy="busy"
      @select="selectVideo"
      @toggle="store.toggleForApproval"
      @toggle-all="store.toggleAllForApproval"
      @approve-selected="store.approveSelected"
      @other-status-change="selectOtherStatus"
      @page-change="setInboxPage"
    />

    <section v-if="detail" class="card relative p-5">
      <div class="mb-4 flex flex-wrap items-center gap-2">
        <h2 class="text-[1.15rem] font-bold">{{ productName }}</h2>
        <StatusBadge v-if="status" :status="status" hide-spinner />
        <span class="badge bg-hover text-muted">v{{ versionNo ?? '-' }}</span>
        <span class="badge bg-hover text-muted">{{ scenes.length }} cảnh · {{ formatTimecode(totalSeconds) }}</span>
      </div>

      <p
        v-if="rendering"
        class="mb-4 flex items-center gap-2 rounded-xl border border-primary/20 bg-primary-soft/60 px-4 py-3 text-[0.9rem] text-primary-strong"
      >
        <AppIcon name="rotate-ccw" :size="16" class="animate-spin" />
        Video đã duyệt - đang render bản cuối. Khi render xong, video sẽ sang mục Đăng tải để bạn đăng lên nền tảng -
        trang tự cập nhật.
      </p>
      <div
        v-else-if="publishable"
        class="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-ok/20 bg-ok-soft/60 px-4 py-3 text-[0.9rem] text-ok"
      >
        <AppIcon name="circle-check" :size="16" class="shrink-0" />
        <p class="min-w-0 flex-1">
          {{
            status === 'published'
              ? 'Video đã đăng. Theo dõi hiệu quả tại mục Đăng tải.'
              : 'Video đã render xong. Vào mục Đăng tải để đăng video lên nền tảng.'
          }}
        </p>
        <NuxtLink to="/publishing" class="btn btn-sm btn-primary shrink-0">
          <AppIcon name="upload" :size="15" />
          {{ status === 'published' ? 'Xem Đăng tải' : 'Đăng tải video' }}
        </NuxtLink>
      </div>
      <p v-else-if="store.isProcessing" class="mb-4 flex items-center gap-2 rounded-lg bg-warn-soft px-4 py-3 text-[0.9rem] text-warn">
        <AppIcon name="rotate-ccw" :size="16" class="animate-spin" />
        Worker đang xử lý ({{ statusLabel }}). Video sẽ tự quay lại hộp thư khi xong - trang tự cập nhật.
      </p>
      <p v-else-if="status === 'failed'" class="mb-4 rounded-lg bg-bad-soft px-4 py-3 text-[0.9rem] text-bad">
        <AppIcon name="triangle-alert" :size="16" class="mr-1.5 inline" />
        Video chưa hoàn tất<span v-if="detail.video.failedStep"> ở bước “{{ videoFailedStepLabel(detail.video.failedStep) }}”</span>:
        {{ videoErrorMessage(detail.video.failedReason) }}
        <span v-if="canApprove"> - bấm “Duyệt lại” để render lại bản cuối.</span>
        <span v-else> - video chưa có phiên bản để duyệt lại; dùng nút tạo lại ở màn Video để tạo bản mới.</span>
      </p>
      <p v-else-if="!canReview" class="mb-4 rounded-lg bg-hover px-4 py-3 text-[0.9rem] text-muted">
        Video đang ở trạng thái “{{ statusLabel }}” nên chỉ xem được, không sửa hay duyệt.
      </p>

      <div class="mb-3 flex flex-nowrap items-center gap-2 rounded-xl border border-line bg-hover/20 px-3 py-2">
        <AppIcon name="layout-grid" :size="15" class="shrink-0 text-muted" aria-hidden="true" />
        <AppSelect
          :model-value="previewSize"
          :options="sizeOptions"
          class="w-[220px] min-w-0 shrink"
          button-class="h-9"
          aria-label="Chọn khung hình"
          @update:model-value="choosePreviewSize"
        />
        <AppIcon
          :name="voiceSaving ? 'rotate-ccw' : 'mic'"
          :size="15"
          class="shrink-0 text-muted"
          :class="voiceSaving ? 'animate-spin' : ''"
          aria-hidden="true"
        />
        <AppSelect
          :model-value="currentVoiceName"
          :options="voiceOptions"
          class="w-[160px] min-w-0 shrink"
          button-class="h-9"
          aria-label="Chọn giọng đọc"
          :disabled="!canChangeOutputSize || busy || voiceSaving || voiceOptions.length === 0"
          @update:model-value="chooseVoice"
        />
        <button
          type="button"
          class="btn btn-sm ml-auto size-9 shrink-0 p-0"
          :class="showOverlayPanel ? 'border-primary text-primary' : ''"
          :disabled="!detail.version"
          title="Chữ & nhạc"
          aria-label="Mở chữ và nhạc"
          @click="showOverlayPanel = !showOverlayPanel"
        >
          <AppIcon name="type" :size="15" />
        </button>
      </div>
      <p
        v-if="lastPreview"
        class="mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[0.8rem] leading-snug text-amber-800"
      >
        Bản hiện tại chưa có bản dựng<span v-if="detail.video.failedStep"> (lỗi ở bước “{{ videoFailedStepLabel(detail.video.failedStep) }}”)</span>
        - đang phát bản gần nhất v{{ lastPreview.versionNo }}.
      </p>
      <p
        v-if="activeRender?.error"
        class="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[0.8rem] leading-snug text-red-700"
      >
        Bản dựng lỗi: {{ cloudflareQuotaMessage(activeRender.error) ?? activeRender.error }}
      </p>
      <p
        v-if="store.previewRequestedVersion === detail.version?.id && !detail.renders?.preview?.url"
        class="mb-2 flex items-center gap-1.5 text-[0.78rem] text-muted"
      >
        <AppIcon name="rotate-ccw" :size="13" class="animate-spin" /> Đang dựng preview cho bản này…
      </p>
      <div class="relative">
        <ReviewVideoPreview
          :product-name="productName"
          :scenes="scenes"
          :scene-images="detail.sceneImages ?? {}"
          :scene-videos="detail.sceneVideos ?? {}"
          :output-size="previewSize"
          :active-scene-id="activeSceneId"
          :seek-token="previewSeekToken"
          :video-url="previewUrl"
          :scene-timings="sceneTimings"
          @scene-change="syncSceneFromPlayback"
        >
          <template #timeline>
            <SceneTimeline
              :scenes="scenes"
              :scene-images="detail.sceneImages ?? {}"
              :scene-videos="detail.sceneVideos ?? {}"
              :active-scene-id="activeSceneId"
              :can-upload="canUploadSceneImage"
              :uploading-scene-id="uploadingSceneId"
              :scene-timings="sceneTimings"
              @select="selectScene"
              @upload="uploadSceneMedia"
            />
          </template>
        </ReviewVideoPreview>

        <div
          v-if="showOverlayPanel && detail.version"
          class="absolute top-3 right-3 bottom-3 z-30 flex w-[min(320px,calc(100%-1.5rem))] flex-col overflow-hidden rounded-xl border border-line bg-surface/95 shadow-2xl backdrop-blur"
        >
          <div class="flex items-center justify-between border-b border-line px-3 py-2">
            <p class="text-[0.85rem] font-semibold">Chữ &amp; nhạc</p>
            <button
              type="button"
              class="icon-btn size-7 text-muted"
              aria-label="Đóng chữ và nhạc"
              @click="showOverlayPanel = false"
            >
              <AppIcon name="x" :size="15" />
            </button>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto">
            <ReviewOverlayPanel
              compact
              :version-id="detail.version.id"
              :edit="detail.version.spec.edit ?? EMPTY_EDIT"
              :default-text="scenes[0]?.narration ?? ''"
              :can-review="canReview"
              :busy="busy"
            />
          </div>
        </div>
      </div>
    </section>

    <aside v-if="detail" class="flex flex-col gap-5">
      <section class="card p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-[1.05rem] font-semibold">Kịch bản &amp; cảnh</h2>
          <span class="text-[0.78rem] text-muted">{{ scenes.length }} cảnh</span>
        </div>
        <SceneEditorList
          :version-id="detail.version?.id ?? ''"
          :scenes="scenes"
          :can-review="canReview"
          :busy="busy"
          :scene-images="detail.sceneImages ?? {}"
          :scene-videos="detail.sceneVideos ?? {}"
          :motion-defaults="detail.sceneMotionDefaults ?? {}"
          @preview="selectScene"
        />
      </section>
      <ReviewCheckPanel :check="detail.check" :notes="detail.notes" />
    </aside>

    <p v-if="!detail && selectedId" class="card p-5 text-muted" role="status">
      <AppIcon v-if="loadingDetail" name="rotate-ccw" :size="16" class="mr-2 inline animate-spin" />
      {{ loadingDetail ? 'Đang tải video…' : 'Không tải được video này.' }}
      <button v-if="!loadingDetail" class="btn btn-sm ml-2" @click="store.selectVideo(selectedId)">Thử lại</button>
    </p>
  </div>

  <AppModal
    :open="pendingDecision !== null"
    :title="pendingDecision === 'approve' ? (retrying ? 'Duyệt lại video?' : 'Duyệt video?') : 'Từ chối video?'"
    description="Xác nhận trước khi gửi quyết định cho video này."
    :width="460"
    :busy="busy"
    @close="pendingDecision = null"
  >
    <p class="text-[0.92rem] leading-relaxed text-fg/90">
      {{
        pendingDecision === 'approve'
          ? retrying
            ? 'Video sẽ được duyệt lại và render lại bản cuối. Khi xong, vào mục Đăng tải để đăng video lên nền tảng.'
            : 'Video sẽ được duyệt và render bản cuối. Khi xong, vào mục Đăng tải để đăng video lên nền tảng.'
          : 'Bản nháp sẽ bị xoá hẳn khỏi hệ thống (kèm phiên bản và lịch sử duyệt). Không khôi phục được.'
      }}
    </p>
    <template #footer>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn" :disabled="busy" @click="pendingDecision = null">Huỷ</button>
        <button
          type="button"
          class="btn"
          :class="pendingDecision === 'approve' ? 'btn-primary' : 'btn-bad'"
          :disabled="busy"
          @click="confirmDecision"
        >
          <AppIcon :name="pendingDecision === 'approve' ? 'check' : 'x'" :size="16" />
          {{ pendingDecision === 'approve' ? (retrying ? 'Duyệt lại' : 'Duyệt video') : 'Từ chối & xoá' }}
        </button>
      </div>
    </template>
  </AppModal>

  <ReviewVersionHistory :open="showVersions" @close="showVersions = false" />
</template>
