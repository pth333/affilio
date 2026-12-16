// Sidebar, Tổng quan và màn /review cùng đọc một nguồn: danh sách chờ duyệt, video đang chọn
// và các thao tác sửa cảnh / nhờ AI sửa / duyệt.
import {
  BUSY_STATUSES, OUTPUT_SIZE_STATUSES, PREVIEW_STATUSES, RESTORABLE_VIDEO_STATUSES, SCENE_IMAGE_STATUSES,
  canReviewVideo,
} from '#affilio-state';
import { createLatestRequest } from '~/utils/latestRequest';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { videoApi } from '~/api/video';
import { voiceApi } from '~/api/voice';
import { useApprovalWatch } from '~/composables/useApprovalWatch';
import { message, type MessageType } from '~/composables/useMessage';
import { getErrorMessage } from '~/utils/helpers';
import type {
  ReviewDecision,
  Scene,
  VideoDetail,
  VideoEdit,
  VideoListItem,
  VideoStatus,
  VideoVersionDetail,
  VideoVersionSummary,
  VoiceCatalog,
  OutputSize,
  Pagination,
} from '~/types';

export type InboxGroup = 'pending' | 'failed' | 'rendering' | 'other';
type InboxPages = Record<InboxGroup, number>;
const FIRST_INBOX_PAGES: InboxPages = { pending: 1, failed: 1, rendering: 1, other: 1 };
const INBOX_PAGE_SIZE = 10;

type ReviewOperation =
  | { kind: 'saveScene' | 'revise' | 'generateImage' | 'upload'; sceneId: string }
  | { kind: 'bulk' | 'voice' | 'edit' | 'size' | 'restore' | 'decision' };

export const useReviewStore = defineStore('review', () => {
  // ── State ──
  const pendingVideos = ref<VideoListItem[]>([]);
  /** Video render lỗi vẫn nằm trong hộp duyệt để người dùng xem và duyệt lại. */
  const failedVideos = ref<VideoListItem[]>([]);
  /** Video đã duyệt và đang render bản cuối — ở lại hộp duyệt tới khi render xong. */
  const renderingVideos = ref<VideoListItem[]>([]);
  /** Các trạng thái còn lại (ready, published, rejected, needs_changes…) để vẫn xem lại được. */
  const otherVideos = ref<VideoListItem[]>([]);
  const detail = ref<VideoDetail | null>(null);
  const selectedId = ref('');
  const lastFeedback = ref<{ videoId: string; type: MessageType; text: string } | null>(null);
  const previewFeedback = computed(() => lastFeedback.value?.videoId === selectedId.value ? lastFeedback.value : null);

  function setPreviewFeedback(videoId: string, type: MessageType, text: string): void {
    lastFeedback.value = { videoId, type, text };
  }
  const versions = ref<VideoVersionSummary[]>([]);
  const versionDetail = ref<VideoVersionDetail | null>(null);
  const loadingVersions = ref(false);
  const loadingVersionDetail = ref(false);
  /** Các video chờ duyệt đang được tick để duyệt hàng loạt. */
  const selectedForApproval = ref<string[]>([]);
  let inboxRequest: Promise<void> | null = null;
  let inboxQuery: { pages: InboxPages; otherStatus: VideoStatus | '' } = { pages: FIRST_INBOX_PAGES, otherStatus: '' };
  const inboxPagination = ref<Partial<Record<InboxGroup, Pagination>>>({});
  const detailRequest = createLatestRequest();
  const versionsRequest = createLatestRequest();
  const versionRequest = createLatestRequest();
  const inboxState = ref<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const loadingInbox = computed(() => inboxState.value === 'loading');
  const loadingDetail = ref(false);
  const operation = ref<ReviewOperation | null>(null);
  const busy = computed(() => operation.value !== null);
  const bulkApproving = computed(() => operation.value?.kind === 'bulk');
  const voiceSaving = computed(() => operation.value?.kind === 'voice');
  const savingSceneId = computed(() => operation.value?.kind === 'saveScene' ? operation.value.sceneId : null);
  const revisingSceneId = computed(() => operation.value?.kind === 'revise' ? operation.value.sceneId : null);
  const regeneratingSceneId = computed(() => operation.value?.kind === 'generateImage' ? operation.value.sceneId : null);
  const uploadingSceneId = computed(() => operation.value?.kind === 'upload' ? operation.value.sceneId : null);
  /** Version đã yêu cầu worker dựng preview (tránh gọi lặp mỗi lần polling). */
  const previewRequestedVersion = ref<string | null>(null);
  /** Version đang có vòng poll chờ worker dựng preview (tránh mở nhiều vòng trùng). */
  const previewWatching = new Set<string>();

  const { watchApproval } = useApprovalWatch();

  function watchRender(videoId: string, productName: string): void {
    watchApproval(videoId, productName, () => window.location.pathname !== '/review' || detail.value?.video.id !== videoId);
  }

  const pendingCount = computed(() => inboxPagination.value.pending?.total ?? pendingVideos.value.length);
  const failedCount = computed(() => inboxPagination.value.failed?.total ?? failedVideos.value.length);
  const renderingCount = computed(() => inboxPagination.value.rendering?.total ?? renderingVideos.value.length);
  const otherCount = computed(() => inboxPagination.value.other?.total ?? otherVideos.value.length);
  /** Tổng video hiển thị trong hộp duyệt, gồm cả trạng thái chỉ để xem lại. */
  const totalCount = computed(
    () => inboxCount.value + otherCount.value,
  );
  /** Video cần người dùng tác động trong hộp duyệt (chờ duyệt + lỗi). */
  const inboxVideos = computed(() => [...pendingVideos.value, ...failedVideos.value]);
  /** Mọi video đang nằm trong hộp duyệt (kể cả đang render) để hiện badge/tổng số. */
  const inboxCount = computed(() => pendingCount.value + failedCount.value + renderingCount.value);
  const scenes = computed<Scene[]>(() => detail.value?.version?.spec.scenes ?? []);
  const status = computed<VideoStatus | null>(() => detail.value?.video.status ?? null);
  const currentVersionId = computed(() => {
    const current = detail.value;
    if (!current?.version || current.video.id !== selectedId.value) return null;
    return current.version.id === current.video.currentVersionId ? current.version.id : null;
  });
  const canReview = computed(() => status.value !== null && canReviewVideo(status.value, 'reject', currentVersionId.value));
  const canApprove = computed(() => status.value !== null && canReviewVideo(status.value, 'approve', currentVersionId.value));
  /** Khôi phục version cũ chỉ khi video không đang chạy workflow/render. */
  const canRestore = computed(
    () => Boolean(currentVersionId.value) && status.value !== null && RESTORABLE_VIDEO_STATUSES.includes(status.value),
  );
  /** Đổi kích thước xuất được cả khi video đã ready/failed (sẽ quay về chờ duyệt). */
  const canChangeOutputSize = computed(
    () => Boolean(currentVersionId.value) && status.value !== null && OUTPUT_SIZE_STATUSES.includes(status.value),
  );
  /** Upload ảnh cảnh được cả khi video ready/failed (sẽ quay về chờ duyệt). */
  const canUploadSceneImage = computed(
    () => Boolean(currentVersionId.value) && status.value !== null && SCENE_IMAGE_STATUSES.includes(status.value),
  );
  const selectableForApproval = computed(() =>
    [...pendingVideos.value, ...failedVideos.value].filter((video) => canReviewVideo(video.status, 'approve', video.currentVersionId)),
  );
  /** "Chọn tất cả" chỉ áp dụng video chờ duyệt; video lỗi để người dùng chọn riêng. */
  const pendingSelectableForApproval = computed(() =>
    pendingVideos.value.filter((video) => Boolean(video.currentVersionId)),
  );
  const selectedForApprovalCount = computed(() => selectedForApproval.value.length);
  const allSelectableSelected = computed(
    () =>
      pendingSelectableForApproval.value.length > 0 &&
      pendingSelectableForApproval.value.every((video) => selectedForApproval.value.includes(video.id)),
  );
  const isProcessing = computed(() => {
    const current = status.value;
    return current !== null && (BUSY_STATUSES.includes(current) || current === 'needs_changes');
  });

  async function setInboxQuery(pages = FIRST_INBOX_PAGES, otherStatus: VideoStatus | '' = ''): Promise<void> {
    if (inboxQuery.otherStatus === otherStatus && Object.keys(pages).every((key) => {
      const group = key as InboxGroup;
      return pages[group] === inboxQuery.pages[group];
    })) {
      await refreshInbox();
      return;
    }
    const next = { pages, otherStatus };
    inboxQuery = next;
    await inboxRequest;
    if (inboxQuery === next) await refreshInbox();
  }

  /** Tải từng nhóm từ backend; lỗi mạng không bật toast. */
  async function refreshInbox(): Promise<void> {
    if (inboxRequest) {
      await inboxRequest;
      return;
    }
    const query = inboxQuery;
    const { pages, otherStatus } = query;
    const params = { limit: INBOX_PAGE_SIZE };
    const config = { silent: true };
    inboxState.value = 'loading';
    const request = (async () => {
      try {
        const [pending, failed, rendering, other] = await Promise.all([
          videoApi.getVideos({ ...params, page: pages.pending, status: 'pending_review' }, config),
          videoApi.getVideos({ ...params, page: pages.failed, status: 'failed' }, config),
          videoApi.getVideos({ ...params, page: pages.rendering, group: 'rendering' }, config),
          videoApi.getVideos({ ...params, page: pages.other, group: 'other', status: otherStatus || undefined }, config),
        ]);
        if (query !== inboxQuery) return;
        const previous = new Map(selectableForApproval.value.map((item) => [item.id, item.currentVersionId]));
        pendingVideos.value = pending.items;
        failedVideos.value = failed.items;
        // Bỏ tick của video đã rời trạng thái chờ duyệt/lỗi hoặc không còn phiên bản để duyệt.
        const selectableIds = new Set(
          [...pending.items, ...failed.items]
            .filter((item) => item.currentVersionId && item.currentVersionId === previous.get(item.id))
            .map((item) => item.id),
        );
        selectedForApproval.value = selectedForApproval.value.filter((id) => selectableIds.has(id));
        renderingVideos.value = rendering.items;
        otherVideos.value = other.items;
        inboxPagination.value = {
          pending: pending.pagination, failed: failed.pagination, rendering: rendering.pagination, other: other.pagination,
        };
        inboxState.value = 'loaded';
      } catch (err) {
        if (query !== inboxQuery) return;
        inboxState.value = 'error';
        console.warn('[reviewStore] không tải được hộp thư duyệt', err);
      }
    })();
    inboxRequest = request;
    try {
      await request;
    } finally {
      if (inboxRequest === request) inboxRequest = null;
    }
  }

  /** Tick/bỏ tick một video chờ duyệt hoặc video lỗi cần duyệt lại. */
  function toggleForApproval(videoId: string): void {
    if (!selectableForApproval.value.some((video) => video.id === videoId)) return;
    selectedForApproval.value = selectedForApproval.value.includes(videoId)
      ? selectedForApproval.value.filter((id) => id !== videoId)
      : [...selectedForApproval.value, videoId];
  }

  /** Chọn tất cả video chờ duyệt; video lỗi giữ nguyên để chọn riêng. Bấm lần nữa để bỏ chọn nhóm chờ duyệt. */
  function toggleAllForApproval(): void {
    const pendingIds = pendingSelectableForApproval.value.map((video) => video.id);
    const allPendingSelected = pendingIds.length > 0 && pendingIds.every((id) => selectedForApproval.value.includes(id));
    if (allPendingSelected) {
      const remove = new Set(pendingIds);
      selectedForApproval.value = selectedForApproval.value.filter((id) => !remove.has(id));
      return;
    }
    selectedForApproval.value = [...new Set([...selectedForApproval.value, ...pendingIds])];
  }

  /** Duyệt hàng loạt video chờ duyệt và duyệt lại video lỗi; video nào lỗi thì giữ tick để thử lại. */
  async function approveSelected(): Promise<void> {
    if (busy.value || selectedForApproval.value.length === 0) return;
    const targets = selectableForApproval.value.filter((video) => selectedForApproval.value.includes(video.id));
    const selectedBeforeApproval = selectedId.value;
    if (targets.length === 0) return;

    operation.value = { kind: 'bulk' };
    const approved: string[] = [];
    let approvedNew = 0;
    let approvedRetry = 0;
    let failed = 0;
    try {
      for (const video of targets) {
        const versionId = video.currentVersionId;
        if (!versionId) continue;
        try {
          // silent: gom lỗi thành một thông báo cuối thay vì bắn toast từng video.
          await videoApi.submitReview(video.id, { versionId, decision: 'approve' }, { silent: true });
          watchRender(video.id, video.productName);
          approved.push(video.id);
          if (video.status === 'failed') approvedRetry += 1;
          else approvedNew += 1;
        } catch {
          failed += 1;
        }
      }

      const done: string[] = [];
      if (approvedNew > 0) done.push(`duyệt ${approvedNew} video`);
      if (approvedRetry > 0) done.push(`duyệt lại ${approvedRetry} video lỗi`);
      if (done.length > 0) {
        message.success(`Đã ${done.join(' và ')} - đang render bản cuối. Khi xong, vào mục Đăng tải để đăng video.`);
      }
      if (failed > 0) message.error(`${failed} video chưa duyệt được, thử lại hoặc kiểm tra trạng thái.`);

      await refreshInbox();
      if (selectedId.value === selectedBeforeApproval && approved.includes(selectedBeforeApproval)) {
        const next = pendingVideos.value[0] ?? failedVideos.value[0] ?? renderingVideos.value[0] ?? otherVideos.value[0];
        if (next) await selectVideo(next.id);
        else clearSelection();
      }
    } finally {
      operation.value = null;
    }
  }

  /** Tải chi tiết một video; bỏ qua kết quả cũ nếu người dùng đã chọn video khác. */
  async function loadDetail(id?: string): Promise<void> {
    const targetId = id ?? selectedId.value;
    if (!targetId) {
      detail.value = null;
      return;
    }
    if (selectedId.value !== targetId) return selectVideo(targetId);
    const current = detailRequest.begin();
    loadingDetail.value = true;
    try {
      const loaded = await videoApi.getVideoDetail(targetId, { silent: true });
      if (current() && selectedId.value === targetId) detail.value = loaded;
    } catch (err) {
      if (current() && selectedId.value === targetId) {
        console.warn('[reviewStore] không tải được video', err);
        detail.value = null;
      }
    } finally {
      if (current()) loadingDetail.value = false;
    }
  }

  /** Lịch sử version để xem/khôi phục; lỗi mạng không bật toast. */
  async function loadVersions(id?: string): Promise<void> {
    const targetId = id ?? selectedId.value;
    if (!targetId) {
      versions.value = [];
      return;
    }
    const current = versionsRequest.begin();
    loadingVersions.value = true;
    try {
      const page = await videoApi.getVersions(targetId, { silent: true });
      if (current() && selectedId.value === targetId) versions.value = page.versions;
    } catch (err) {
      if (current() && selectedId.value === targetId) versions.value = [];
      console.warn('[reviewStore] không tải được lịch sử version', err);
    } finally {
      if (current()) loadingVersions.value = false;
    }
  }

  /** Chi tiết một version cụ thể để xem trong tab lịch sử. */
  async function loadVersionDetail(versionId: string): Promise<void> {
    const targetVideoId = selectedId.value;
    if (!targetVideoId) return;
    const current = versionRequest.begin();
    versionDetail.value = null;
    loadingVersionDetail.value = true;
    try {
      const loaded = await videoApi.getVersionDetail(targetVideoId, versionId, { silent: true });
      if (current() && selectedId.value === targetVideoId) versionDetail.value = loaded;
    } catch (err) {
      if (current() && selectedId.value === targetVideoId) versionDetail.value = null;
      console.warn('[reviewStore] không tải được chi tiết version', err);
    } finally {
      if (current()) loadingVersionDetail.value = false;
    }
  }

  function clearVersionDetail(): void {
    versionRequest.invalidate();
    loadingVersionDetail.value = false;
    versionDetail.value = null;
  }

  async function selectVideo(id: string): Promise<void> {
    clearSelection();
    if (!id) return;
    selectedId.value = id;
    await Promise.all([loadDetail(id), loadVersions(id)]);
  }

  function clearSelection(): void {
    detailRequest.invalidate();
    versionsRequest.invalidate();
    loadingDetail.value = false;
    loadingVersions.value = false;
    selectedId.value = '';
    detail.value = null;
    versions.value = [];
    clearVersionDetail();
  }

  /** Người duyệt sửa tay lời thoại và/hoặc hiệu ứng một cảnh; video vẫn nằm trong hộp duyệt. */
  async function saveScene(scene: Scene, narration: string, motion?: string): Promise<boolean> {
    const version = detail.value?.version;
    const text = narration.trim();
    if (!version || !canReview.value || !text || busy.value) return false;
    const videoId = selectedId.value;
    operation.value = { kind: 'saveScene', sceneId: scene.id };
    try {
      // Gửi cả spec FE đang giữ để backend có thể transform/mã hoá trước khi lưu.
      const nextSpec = {
        ...version.spec,
        scenes: version.spec.scenes.map((item) =>
          item.id === scene.id
            ? {
                ...item,
                narration: text,
                ...(motion ? { visual: { ...item.visual, motion } } : {}),
              }
            : item,
        ),
      };
      await videoApi.updateScene(videoId, scene.id, {
        versionId: version.id,
        narration: text,
        ...(motion ? { motion } : {}),
        spec: nextSpec,
      }, { silent: true });
      setPreviewFeedback(videoId, 'success', 'Đã lưu chỉnh sửa cảnh.');
      await loadDetail(selectedId.value);
      await loadVersions(selectedId.value);
      await refreshInbox();
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Upload ảnh thật cho một cảnh; video ready/failed sẽ quay về chờ duyệt. */
  async function uploadSceneImage(sceneId: string, file: File): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canUploadSceneImage.value || busy.value) return false;
    const videoId = selectedId.value;
    if (!file.type.startsWith('image/')) {
      setPreviewFeedback(videoId, 'error', 'Chỉ chọn được tệp ảnh png, jpeg hoặc webp.');
      return false;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPreviewFeedback(videoId, 'error', 'Ảnh tối đa 5 MB.');
      return false;
    }

    const previousStatus = status.value;
    operation.value = { kind: 'upload', sceneId };
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (currentVersionId.value !== version.id) return false;
      await videoApi.uploadSceneImage(videoId, sceneId, { versionId: version.id, dataUrl }, { silent: true });
      setPreviewFeedback(videoId, 'success',
        previousStatus === 'pending_review'
          ? 'Đã cập nhật ảnh cho cảnh.'
          : 'Đã cập nhật ảnh - video quay về chờ duyệt.',
      );
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Upload clip thật cho một cảnh; video ready/failed sẽ quay về chờ duyệt. */
  async function uploadSceneVideo(sceneId: string, file: File): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canUploadSceneImage.value || busy.value) return false;
    const videoId = selectedId.value;
    if (!file.type.startsWith('video/')) {
      setPreviewFeedback(videoId, 'error', 'Chỉ chọn được tệp video mp4, webm hoặc mov.');
      return false;
    }
    if (file.size > 25 * 1024 * 1024) {
      setPreviewFeedback(videoId, 'error', 'Clip tối đa 25 MB.');
      return false;
    }

    const previousStatus = status.value;
    operation.value = { kind: 'upload', sceneId };
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (currentVersionId.value !== version.id) return false;
      // Clip nặng hơn ảnh nên nới timeout riêng cho request upload.
      await videoApi.uploadSceneVideo(videoId, sceneId, { versionId: version.id, dataUrl }, { timeout: 180_000, silent: true });
      setPreviewFeedback(videoId, 'success',
        previousStatus === 'pending_review'
          ? 'Đã cập nhật clip cho cảnh.'
          : 'Đã cập nhật clip - video quay về chờ duyệt.',
      );
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Danh mục giọng đọc (nguồn chung với template/spec); nạp một lần cho màn preview. */
  const voiceCatalog = ref<VoiceCatalog | null>(null);

  async function loadVoices(): Promise<void> {
    if (voiceCatalog.value) return;
    try {
      voiceCatalog.value = await voiceApi.getVoices({ silent: true });
    } catch {
      // Không chặn trang review nếu API danh mục giọng lỗi; dropdown sẽ trống.
    }
  }

  /** Đổi giọng đọc cho cả video: lưu vào spec, backend tạo version và tự enqueue preview. */
  async function setVoice(name: string, language?: string): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canChangeOutputSize.value || busy.value) return false;
    const videoId = selectedId.value;
    const option = voiceCatalog.value?.voices.find((voice) => voice.name === name);
    const resolvedLanguage = language ?? option?.language;
    operation.value = { kind: 'voice' };
    try {
      const result = await videoApi.setVoice(videoId, {
        versionId: version.id,
        name,
        ...(resolvedLanguage ? { language: resolvedLanguage } : {}),
      }, { silent: true });
      if (!result.changed) {
        // Cùng giọng/ngôn ngữ → backend không tạo version, không cần dựng lại.
        setPreviewFeedback(videoId, 'info', 'Giọng đọc vẫn giữ nguyên.');
        return false;
      }
      setPreviewFeedback(videoId, 'success', 'Đã đổi giọng đọc. Preview đang được dựng lại.');
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Đổi lớp chữ/nhạc tuỳ chọn; tạo phiên bản mới và vẫn giữ video trong hộp duyệt. */
  async function saveEdit(edit: VideoEdit): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canReview.value || busy.value) return false;
    const videoId = selectedId.value;
    operation.value = { kind: 'edit' };
    try {
      await videoApi.updateEdit(videoId, { versionId: version.id, edit }, { silent: true });
      setPreviewFeedback(videoId, 'success', 'Đã lưu lớp chữ, nhạc và kích thước.');
      await loadDetail(selectedId.value);
      await loadVersions(selectedId.value);
      await refreshInbox();
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Đổi kích thước xuất; video ready/failed sẽ quay về chờ duyệt trước khi render lại. */
  async function saveOutputSize(size: OutputSize): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canChangeOutputSize.value || busy.value) return false;
    if ((version.spec.edit?.outputSize ?? '9:16') === size) return true;
    const videoId = selectedId.value;
    const previousStatus = status.value;
    operation.value = { kind: 'size' };
    try {
      await videoApi.updateOutputSize(videoId, { versionId: version.id, size }, { silent: true });
      setPreviewFeedback(videoId, 'success',
        previousStatus === 'pending_review'
          ? `Đã đổi kích thước xuất sang ${size}.`
          : `Đã đổi kích thước sang ${size} - video quay về chờ duyệt.`,
      );
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Nhờ AI viết lại một cảnh; video tạm rời hộp duyệt rồi tự quay lại khi worker xong. */
  async function reviseScene(scene: Scene, instruction: string): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canReview.value || busy.value) return false;
    const videoId = selectedId.value;
    operation.value = { kind: 'revise', sceneId: scene.id };
    try {
      await videoApi.reviseScene(videoId, scene.id, {
        versionId: version.id,
        instruction: instruction.trim() || undefined,
      }, { silent: true });
      setPreviewFeedback(videoId, 'info', 'AI đang sửa lời thoại. Preview sẽ tự cập nhật.');
      await loadDetail(selectedId.value);
      await loadVersions(selectedId.value);
      await refreshInbox();
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /**
   * Đổi prompt ảnh AI của một cảnh: backend tạo version mới và sinh ảnh ngay.
   * Lời thoại + ảnh các cảnh khác không đổi (cache theo prompt), nên giữ được mạch video.
   */
  async function regenerateSceneImage(scene: Scene, prompt: string): Promise<boolean> {
    const version = detail.value?.version;
    const trimmed = prompt.trim();
    if (!version || !canUploadSceneImage.value || busy.value || trimmed.length < 3) return false;
    const videoId = selectedId.value;
    operation.value = { kind: 'generateImage', sceneId: scene.id };
    try {
      await videoApi.generateSceneImage(videoId, scene.id, { versionId: version.id, prompt: trimmed }, { silent: true });
      setPreviewFeedback(videoId, 'success', 'Đã tạo ảnh mới cho cảnh.');
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      if (selectedId.value === videoId) await Promise.all([loadDetail(videoId), loadVersions(videoId), refreshInbox()]);
      return false;
    } finally {
      operation.value = null;
    }
  }

  /**
   * Hỏi lại detail định kỳ tới khi worker dựng xong preview (có `renders.preview.url`)
   * hoặc video lỗi. Backend đã enqueue job lúc tạo version, UI chỉ cần chờ kết quả.
   */
  async function watchPreview(versionId: string): Promise<void> {
    if (previewWatching.has(versionId)) return;
    previewWatching.add(versionId);
    previewRequestedVersion.value = versionId;
    let recoverySent = false;
    try {
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        // Người dùng đã chuyển video/version khác thì dừng.
        if (!selectedId.value || detail.value?.version?.id !== versionId) return;
        await loadDetail(selectedId.value);
        if (detail.value?.version?.id !== versionId || detail.value.renders?.preview?.url) return;
        if (!PREVIEW_STATUSES.includes(detail.value.video.status)) return;
        // Sau ~20s vẫn chưa có mp4: gửi một lần yêu cầu enqueue dự phòng (job backend có thể đã mất).
        if (attempt === 8 && !recoverySent && detail.value?.video.status === 'pending_review') {
          recoverySent = true;
          const videoId = selectedId.value;
          void videoApi.requestPreview(videoId, { versionId }, { silent: true }).catch((err) => {
            if (detail.value?.version?.id === versionId && !detail.value.renders?.preview?.url) {
              setPreviewFeedback(videoId, 'error', getErrorMessage(err));
            }
          });
        }
      }
    } finally {
      previewWatching.delete(versionId);
      if (previewRequestedVersion.value === versionId) previewRequestedVersion.value = null;
    }
  }

  /** Theo dõi mp4, chỉ yêu cầu dựng dự phòng một lần khi chờ quá lâu. */
  async function ensurePreviewWatch(): Promise<void> {
    const version = detail.value?.version;
    if (!version || !selectedId.value) return;
    if (detail.value?.renders?.preview?.url) return;
    if (!status.value || !PREVIEW_STATUSES.includes(status.value)) return;
    void watchPreview(version.id);
  }

  /** Khôi phục version cũ; backend tạo version mới và đưa video về chờ duyệt. */
  async function restoreVersion(versionId: string): Promise<boolean> {
    if (!versionId || !canRestore.value || busy.value) return false;
    const videoId = selectedId.value;
    operation.value = { kind: 'restore' };
    try {
      const result = await videoApi.restoreVersion(videoId, { versionId }, { silent: true });
      setPreviewFeedback(videoId, 'success', `Đã khôi phục phiên bản v${result.versionNo}. Video đã về chờ duyệt.`);
      clearVersionDetail();
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  /** Duyệt/từ chối phiên bản đang xem; từ chối sẽ xoá hẳn bản nháp (trang xác nhận trước khi gọi). */
  async function submitDecision(decision: ReviewDecision): Promise<boolean> {
    const version = detail.value?.version;
    const allowed = decision === 'approve' ? canApprove.value : canReview.value;
    if (!version || !allowed || busy.value) return false;
    const videoId = selectedId.value;
    const retrying = decision === 'approve' && status.value === 'failed';
    const productName = detail.value?.product.name ?? '';
    operation.value = { kind: 'decision' };
    try {
      await videoApi.submitReview(videoId, { versionId: version.id, decision }, { silent: true });

      // Duyệt xong vẫn giữ video trong hộp duyệt để người dùng thấy trạng thái đang render.
      if (decision === 'approve') {
        watchRender(videoId, productName);
        setPreviewFeedback(videoId, 'success', retrying ? 'Đã gửi yêu cầu duyệt lại.' : 'Đã duyệt video.');
        await refreshInbox();
        if (selectedId.value === videoId) await loadDetail(videoId);
        return true;
      }

      message.success(decision === 'needs_changes' ? 'Đã yêu cầu chỉnh sửa video.' : 'Đã từ chối video.');
      const index = inboxVideos.value.findIndex((video) => video.id === selectedId.value);
      await refreshInbox();
      if (selectedId.value !== videoId) return true;
      const next = inboxVideos.value[Math.min(Math.max(index, 0), Math.max(inboxVideos.value.length - 1, 0))];
      if (next) await selectVideo(next.id);
      else clearSelection();
      return true;
    } catch (err) {
      setPreviewFeedback(videoId, 'error', getErrorMessage(err));
      return false;
    } finally {
      operation.value = null;
    }
  }

  return {
    // state
    pendingVideos,
    failedVideos,
    renderingVideos,
    otherVideos,
    detail,
    previewFeedback,
    selectedId,
    versions,
    versionDetail,
    loadingVersions,
    loadingVersionDetail,
    selectedForApproval,
    operation,
    bulkApproving,
    inboxState,
    loadingInbox,
    loadingDetail,
    busy,
    savingSceneId,
    revisingSceneId,
    regeneratingSceneId,
    previewRequestedVersion,
    uploadingSceneId,
    voiceCatalog,
    voiceSaving,
    // giá trị suy ra
    pendingCount,
    failedCount,
    renderingCount,
    otherCount,
    totalCount,
    inboxVideos,
    inboxCount,
    scenes,
    status,
    canReview,
    canApprove,
    canRestore,
    canChangeOutputSize,
    canUploadSceneImage,
    selectedForApprovalCount,
    allSelectableSelected,
    isProcessing,
    // thao tác
    refreshInbox,
    inboxPagination,
    setInboxQuery,
    toggleForApproval,
    toggleAllForApproval,
    approveSelected,
    loadDetail,
    loadVersions,
    loadVersionDetail,
    clearVersionDetail,
    selectVideo,
    clearSelection,
    saveScene,
    reviseScene,
    regenerateSceneImage,
    ensurePreviewWatch,
    loadVoices,
    setVoice,
    uploadSceneImage,
    uploadSceneVideo,
    saveEdit,
    saveOutputSize,
    restoreVersion,
    submitDecision,
  };
});
