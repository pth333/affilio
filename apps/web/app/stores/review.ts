// Sidebar, Tổng quan và màn /review cùng đọc một nguồn: danh sách chờ duyệt, video đang chọn
// và các thao tác sửa cảnh / nhờ AI sửa / duyệt.
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { videoApi } from '~/api/video';
import { voiceApi } from '~/api/voice';
import { useApprovalWatch } from '~/composables/useApprovalWatch';
import { message } from '~/composables/useMessage';
import { videoErrorMessage } from '~/utils/helpers';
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
} from '~/types';

const PROCESSING_STATUSES: readonly VideoStatus[] = [
  'queued',
  'drafting',
  'auto_check',
  'previewing',
  'revising',
  'rendering',
  'needs_changes',
];

/** Khớp RESTORABLE_VIDEO_STATUSES ở packages/core/src/video/index.ts. */
const RESTORABLE_STATUSES: readonly VideoStatus[] = ['pending_review', 'needs_changes', 'ready', 'failed'];

/** Các trạng thái cho phép đổi kích thước xuất (ready/failed sẽ về chờ duyệt). */
const OUTPUT_SIZE_STATUSES: readonly VideoStatus[] = ['pending_review', 'needs_changes', 'ready', 'failed'];

/** Các trạng thái cho phép thay ảnh cảnh (ready/failed sẽ về chờ duyệt). */
const SCENE_IMAGE_STATUSES: readonly VideoStatus[] = ['pending_review', 'needs_changes', 'ready', 'failed'];

/** Gộp các lần gọi làm mới liên tiếp (sidebar + trang + polling) thành một request. */
let inboxRequest: Promise<void> | null = null;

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
  const versions = ref<VideoVersionSummary[]>([]);
  const versionDetail = ref<VideoVersionDetail | null>(null);
  const loadingVersions = ref(false);
  const loadingVersionDetail = ref(false);
  /** Các video chờ duyệt đang được tick để duyệt hàng loạt. */
  const selectedForApproval = ref<string[]>([]);
  const bulkApproving = ref(false);
  const loadingInbox = ref(false);
  const loadingDetail = ref(false);
  /** Đang gửi thao tác sửa/duyệt — khoá nút để tránh gửi hai lần. */
  const busy = ref(false);
  const savingSceneId = ref<string | null>(null);
  const revisingSceneId = ref<string | null>(null);
  /** Cảnh đang sinh lại ảnh AI (prompt mới). */
  const regeneratingSceneId = ref<string | null>(null);
  /** Version đã yêu cầu worker dựng preview (tránh gọi lặp mỗi lần polling). */
  const previewRequestedVersion = ref<string | null>(null);
  /** Version đang có vòng poll chờ worker dựng preview (tránh mở nhiều vòng trùng). */
  const previewWatching = new Set<string>();
  const uploadingSceneId = ref<string | null>(null);

  const { watchApproval } = useApprovalWatch();

  const pendingCount = computed(() => pendingVideos.value.length);
  const failedCount = computed(() => failedVideos.value.length);
  const renderingCount = computed(() => renderingVideos.value.length);
  const otherCount = computed(() => otherVideos.value.length);
  /** Tổng video hiển thị trong hộp duyệt, gồm cả trạng thái chỉ để xem lại. */
  const totalCount = computed(
    () => pendingVideos.value.length + failedVideos.value.length + renderingVideos.value.length + otherVideos.value.length,
  );
  /** Video cần người dùng tác động trong hộp duyệt (chờ duyệt + lỗi). */
  const inboxVideos = computed(() => [...pendingVideos.value, ...failedVideos.value]);
  /** Mọi video đang nằm trong hộp duyệt (kể cả đang render) để hiện badge/tổng số. */
  const inboxCount = computed(() => pendingVideos.value.length + failedVideos.value.length + renderingVideos.value.length);
  const scenes = computed<Scene[]>(() => detail.value?.version?.spec.scenes ?? []);
  const status = computed<VideoStatus | null>(() => detail.value?.video.status ?? null);
  /** Sửa cảnh chỉ khi video đang chờ duyệt (bản lỗi là chỉ đọc). */
  const canReview = computed(() => detail.value?.video.status === 'pending_review' && Boolean(detail.value.version));
  /** Duyệt lần đầu khi chờ duyệt; video lỗi còn phiên bản thì duyệt lại để render lại bản cuối. */
  const canApprove = computed(() => {
    const current = status.value;
    return Boolean(detail.value?.version) && (current === 'pending_review' || current === 'failed');
  });
  /** Khôi phục version cũ chỉ khi video không đang chạy workflow/render. */
  const canRestore = computed(
    () => Boolean(detail.value?.version) && status.value !== null && RESTORABLE_STATUSES.includes(status.value),
  );
  /** Đổi kích thước xuất được cả khi video đã ready/failed (sẽ quay về chờ duyệt). */
  const canChangeOutputSize = computed(
    () => Boolean(detail.value?.version) && status.value !== null && OUTPUT_SIZE_STATUSES.includes(status.value),
  );
  /** Upload ảnh cảnh được cả khi video ready/failed (sẽ quay về chờ duyệt). */
  const canUploadSceneImage = computed(
    () => Boolean(detail.value?.version) && status.value !== null && SCENE_IMAGE_STATUSES.includes(status.value),
  );
  const selectableForApproval = computed(() =>
    [...pendingVideos.value, ...failedVideos.value].filter((video) => Boolean(video.currentVersionId)),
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
    return current !== null && PROCESSING_STATUSES.includes(current);
  });


  /** Tải danh sách video chờ duyệt + video lỗi cần duyệt lại; lỗi mạng không bật toast. */
  async function refreshInbox(): Promise<void> {
    if (inboxRequest) {
      await inboxRequest;
      return;
    }
    loadingInbox.value = true;
    const request = (async () => {
      try {
        const [pending, failed, approved, rendering, all] = await Promise.all([
          videoApi.getVideos({ status: 'pending_review', limit: 100 }, { silent: true }),
          videoApi.getVideos({ status: 'failed', limit: 100 }, { silent: true }),
          videoApi.getVideos({ status: 'approved', limit: 100 }, { silent: true }),
          videoApi.getVideos({ status: 'rendering', limit: 100 }, { silent: true }),
          videoApi.getVideos({ limit: 100 }, { silent: true }),
        ]);
        pendingVideos.value = pending.items;
        failedVideos.value = failed.items;
        // Bỏ tick của video đã rời trạng thái chờ duyệt/lỗi hoặc không còn phiên bản để duyệt.
        const selectableIds = new Set(
          [...pending.items, ...failed.items].filter((item) => item.currentVersionId).map((item) => item.id),
        );
        selectedForApproval.value = selectedForApproval.value.filter((id) => selectableIds.has(id));
        // Gộp approved + rendering (có thể trùng nếu vừa chuyển trạng thái giữa 2 request).
        const byId = new Map<string, VideoListItem>([...approved.items, ...rendering.items].map((item) => [item.id, item]));
        renderingVideos.value = [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        // Mọi trạng thái còn lại để vẫn mở xem lại được từ Hộp thư duyệt.
        const knownIds = new Set(
          [...pending.items, ...failed.items, ...approved.items, ...rendering.items].map((item) => item.id),
        );
        otherVideos.value = all.items
          .filter((item) => !knownIds.has(item.id))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      } catch (err) {
        console.warn('[reviewStore] không tải được hộp thư duyệt', err);
      }
    })();
    inboxRequest = request;
    try {
      await request;
    } finally {
      if (inboxRequest === request) inboxRequest = null;
      loadingInbox.value = false;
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
    if (bulkApproving.value || selectedForApproval.value.length === 0) return;
    const targets = selectableForApproval.value.filter((video) => selectedForApproval.value.includes(video.id));
    if (targets.length === 0) return;

    bulkApproving.value = true;
    busy.value = true;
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
          watchApproval(video.id, video.productName);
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

      const selectedWasApproved = approved.includes(selectedId.value);
      await refreshInbox();
      if (selectedWasApproved) {
        const next = pendingVideos.value[0] ?? failedVideos.value[0] ?? renderingVideos.value[0] ?? otherVideos.value[0];
        if (next) await selectVideo(next.id);
        else clearSelection();
      }
    } finally {
      bulkApproving.value = false;
      busy.value = false;
    }
  }

  /** Tải chi tiết một video; bỏ qua kết quả cũ nếu người dùng đã chọn video khác. */
  async function loadDetail(id?: string): Promise<void> {
    const targetId = id ?? selectedId.value;
    if (!targetId) {
      detail.value = null;
      return;
    }
    selectedId.value = targetId;
    loadingDetail.value = true;
    try {
      const loaded = await videoApi.getVideoDetail(targetId, { silent: true });
      if (selectedId.value === targetId) detail.value = loaded;
    } catch (err) {
      if (selectedId.value === targetId) {
        console.warn('[reviewStore] không tải được video', err);
        detail.value = null;
      }
    } finally {
      loadingDetail.value = false;
    }
  }

  /** Lịch sử version để xem/khôi phục; lỗi mạng không bật toast. */
  async function loadVersions(id?: string): Promise<void> {
    const targetId = id ?? selectedId.value;
    if (!targetId) {
      versions.value = [];
      return;
    }
    loadingVersions.value = true;
    try {
      const page = await videoApi.getVersions(targetId, { silent: true });
      if (selectedId.value === targetId) versions.value = page.versions;
    } catch (err) {
      if (selectedId.value === targetId) versions.value = [];
      console.warn('[reviewStore] không tải được lịch sử version', err);
    } finally {
      loadingVersions.value = false;
    }
  }

  /** Chi tiết một version cụ thể để xem trong tab lịch sử. */
  async function loadVersionDetail(versionId: string): Promise<void> {
    const targetVideoId = selectedId.value;
    if (!targetVideoId) return;
    loadingVersionDetail.value = true;
    try {
      const loaded = await videoApi.getVersionDetail(targetVideoId, versionId, { silent: true });
      if (selectedId.value === targetVideoId) versionDetail.value = loaded;
    } catch (err) {
      if (selectedId.value === targetVideoId) versionDetail.value = null;
      console.warn('[reviewStore] không tải được chi tiết version', err);
    } finally {
      loadingVersionDetail.value = false;
    }
  }

  function clearVersionDetail(): void {
    versionDetail.value = null;
  }

  async function selectVideo(id: string): Promise<void> {
    selectedId.value = id;
    versions.value = [];
    versionDetail.value = null;
    await Promise.all([loadDetail(id), loadVersions(id)]);
  }

  function clearSelection(): void {
    selectedId.value = '';
    detail.value = null;
    versions.value = [];
    versionDetail.value = null;
  }

  /** Người duyệt sửa tay lời thoại và/hoặc hiệu ứng một cảnh; video vẫn nằm trong hộp duyệt. */
  async function saveScene(scene: Scene, narration: string, motion?: string): Promise<boolean> {
    const version = detail.value?.version;
    const text = narration.trim();
    if (!version || !text || busy.value) return false;
    savingSceneId.value = scene.id;
    busy.value = true;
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
      await videoApi.updateScene(selectedId.value, scene.id, {
        versionId: version.id,
        narration: text,
        ...(motion ? { motion } : {}),
        spec: nextSpec,
      });
      message.success('Đã lưu cảnh - preview đã cập nhật. Video vẫn nằm trong hộp thư duyệt.');
      await loadDetail(selectedId.value);
      await loadVersions(selectedId.value);
      await refreshInbox();
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      savingSceneId.value = null;
      busy.value = false;
    }
  }

  /** Upload ảnh thật cho một cảnh; video ready/failed sẽ quay về chờ duyệt. */
  async function uploadSceneImage(sceneId: string, file: File): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canUploadSceneImage.value || busy.value) return false;
    if (!file.type.startsWith('image/')) {
      message.error('Chỉ chọn được tệp ảnh png, jpeg hoặc webp.');
      return false;
    }
    if (file.size > 5 * 1024 * 1024) {
      message.error('Ảnh tối đa 5 MB.');
      return false;
    }

    const previousStatus = status.value;
    uploadingSceneId.value = sceneId;
    busy.value = true;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await videoApi.uploadSceneImage(selectedId.value, sceneId, { versionId: version.id, dataUrl });
      message.success(
        previousStatus === 'pending_review'
          ? 'Đã cập nhật ảnh cho cảnh.'
          : 'Đã cập nhật ảnh - video quay về chờ duyệt.',
      );
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      uploadingSceneId.value = null;
      busy.value = false;
    }
  }

  /** Upload clip thật cho một cảnh; video ready/failed sẽ quay về chờ duyệt. */
  async function uploadSceneVideo(sceneId: string, file: File): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canUploadSceneImage.value || busy.value) return false;
    if (!file.type.startsWith('video/')) {
      message.error('Chỉ chọn được tệp video mp4, webm hoặc mov.');
      return false;
    }
    if (file.size > 25 * 1024 * 1024) {
      message.error('Clip tối đa 25 MB.');
      return false;
    }

    const previousStatus = status.value;
    uploadingSceneId.value = sceneId;
    busy.value = true;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      // Clip nặng hơn ảnh nên nới timeout riêng cho request upload.
      await videoApi.uploadSceneVideo(selectedId.value, sceneId, { versionId: version.id, dataUrl }, { timeout: 180_000 });
      message.success(
        previousStatus === 'pending_review'
          ? 'Đã cập nhật clip cho cảnh.'
          : 'Đã cập nhật clip - video quay về chờ duyệt.',
      );
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      uploadingSceneId.value = null;
      busy.value = false;
    }
  }

  /** Danh mục giọng đọc (nguồn chung với template/spec); nạp một lần cho màn preview. */
  const voiceCatalog = ref<VoiceCatalog | null>(null);
  const voiceSaving = ref(false);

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
    if (!version || !canChangeOutputSize.value || voiceSaving.value || busy.value) return false;
    const option = voiceCatalog.value?.voices.find((voice) => voice.name === name);
    const resolvedLanguage = language ?? option?.language;
    voiceSaving.value = true;
    busy.value = true;
    try {
      const result = await videoApi.setVoice(selectedId.value, {
        versionId: version.id,
        name,
        ...(resolvedLanguage ? { language: resolvedLanguage } : {}),
      });
      if (!result.changed) {
        // Cùng giọng/ngôn ngữ → backend không tạo version, không cần dựng lại.
        message.info('Giọng đọc không thay đổi - không dựng lại video.');
        return false;
      }
      message.success('Đã đổi giọng đọc - đang dựng lại preview.');
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch {
      return false;
    } finally {
      voiceSaving.value = false;
      busy.value = false;
    }
  }

  /** Đổi lớp chữ/nhạc tuỳ chọn; tạo phiên bản mới và vẫn giữ video trong hộp duyệt. */
  async function saveEdit(edit: VideoEdit): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canReview.value || busy.value) return false;
    busy.value = true;
    try {
      await videoApi.updateEdit(selectedId.value, { versionId: version.id, edit });
      message.success('Đã lưu lớp chữ/nhạc và kích thước. Video vẫn nằm trong hộp thư duyệt.');
      await loadDetail(selectedId.value);
      await loadVersions(selectedId.value);
      await refreshInbox();
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      busy.value = false;
    }
  }

  /** Đổi kích thước xuất; video ready/failed sẽ quay về chờ duyệt trước khi render lại. */
  async function saveOutputSize(size: OutputSize): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || !canChangeOutputSize.value || busy.value) return false;
    if ((version.spec.edit?.outputSize ?? '9:16') === size) return true;
    const previousStatus = status.value;
    busy.value = true;
    try {
      await videoApi.updateOutputSize(selectedId.value, { versionId: version.id, size });
      message.success(
        previousStatus === 'pending_review'
          ? `Đã đổi kích thước xuất sang ${size}.`
          : `Đã đổi kích thước sang ${size} - video quay về chờ duyệt.`,
      );
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      busy.value = false;
    }
  }

  /** Nhờ AI viết lại một cảnh; video tạm rời hộp duyệt rồi tự quay lại khi worker xong. */  async function reviseScene(scene: Scene, instruction: string): Promise<boolean> {
    const version = detail.value?.version;
    if (!version || busy.value) return false;
    revisingSceneId.value = scene.id;
    busy.value = true;
    try {
      await videoApi.reviseScene(selectedId.value, scene.id, {
        versionId: version.id,
        instruction: instruction.trim() || undefined,
      });
      message.success('AI đang sửa lời thoại. Preview sẽ cập nhật khi worker xong.');
      await loadDetail(selectedId.value);
      await loadVersions(selectedId.value);
      await refreshInbox();
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      revisingSceneId.value = null;
      busy.value = false;
    }
  }

  /**
   * Đổi prompt ảnh AI của một cảnh: backend tạo version mới và sinh ảnh ngay.
   * Lời thoại + ảnh các cảnh khác không đổi (cache theo prompt), nên giữ được mạch video.
   */
  async function regenerateSceneImage(scene: Scene, prompt: string): Promise<boolean> {
    const version = detail.value?.version;
    const trimmed = prompt.trim();
    if (!version || busy.value || trimmed.length < 3) return false;
    regeneratingSceneId.value = scene.id;
    busy.value = true;
    try {
      await videoApi.generateSceneImage(selectedId.value, scene.id, { versionId: version.id, prompt: trimmed });
      message.success('Đã tạo ảnh mới cho cảnh này - preview đã cập nhật; lời thoại giữ nguyên.');
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      regeneratingSceneId.value = null;
      busy.value = false;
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
        if (detail.value?.renders?.preview?.url) return;
        if (detail.value?.video.status === 'failed') {
          message.error(`Dựng preview lỗi: ${videoErrorMessage(detail.value.video.failedReason)}`);
          return;
        }
        // Sau ~20s vẫn chưa có mp4: gửi một lần yêu cầu enqueue dự phòng (job backend có thể đã mất).
        if (attempt === 8 && !recoverySent && detail.value?.video.status === 'pending_review') {
          recoverySent = true;
          void videoApi.requestPreview(selectedId.value, { versionId }).catch(() => {});
        }
      }
    } finally {
      previewWatching.delete(versionId);
      if (previewRequestedVersion.value === versionId) previewRequestedVersion.value = null;
    }
  }

  /** Bản đang xem chưa có mp4: theo dõi tới khi worker render xong (không tự gọi /preview nữa). */
  async function ensurePreviewWatch(): Promise<void> {
    const version = detail.value?.version;
    if (!version || !selectedId.value) return;
    if (detail.value?.renders?.preview?.url) return;
    if (status.value !== 'pending_review' && status.value !== 'previewing') return;
    void watchPreview(version.id);
  }

  /** Khôi phục version cũ; backend tạo version mới và đưa video về chờ duyệt. */
  async function restoreVersion(versionId: string): Promise<boolean> {
    if (!versionId || !canRestore.value || busy.value) return false;
    busy.value = true;
    try {
      const result = await videoApi.restoreVersion(selectedId.value, { versionId });
      message.success(`Đã khôi phục phiên bản v${result.versionNo} - video về chờ duyệt.`);
      versionDetail.value = null;
      await Promise.all([loadDetail(selectedId.value), loadVersions(selectedId.value), refreshInbox()]);
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      busy.value = false;
    }
  }

  /** Duyệt/từ chối phiên bản đang xem; từ chối sẽ xoá hẳn bản nháp (trang xác nhận trước khi gọi). */
  async function submitDecision(decision: ReviewDecision): Promise<boolean> {
    const version = detail.value?.version;
    const allowed = decision === 'approve' ? canApprove.value : canReview.value;
    if (!version || !allowed || busy.value) return false;
    const retrying = decision === 'approve' && status.value === 'failed';
    const productName = detail.value?.product.name ?? '';
    busy.value = true;
    try {
      await videoApi.submitReview(selectedId.value, { versionId: version.id, decision });
      if (decision === 'approve') watchApproval(selectedId.value, productName);
      message.success(
        decision === 'approve'
          ? retrying
            ? 'Đã gửi duyệt lại - đang render lại bản cuối. Khi xong, vào mục Đăng tải để đăng video lên nền tảng.'
            : 'Đã duyệt video - đang render bản cuối. Khi xong, vào mục Đăng tải để đăng video lên nền tảng.'
          : 'Đã từ chối và xoá bản nháp.',
      );

      // Duyệt xong vẫn giữ video trong hộp duyệt để người dùng thấy trạng thái đang render.
      if (decision === 'approve') {
        await refreshInbox();
        await loadDetail(selectedId.value);
        return true;
      }

      const index = inboxVideos.value.findIndex((video) => video.id === selectedId.value);
      await refreshInbox();
      const next = inboxVideos.value[Math.min(Math.max(index, 0), Math.max(inboxVideos.value.length - 1, 0))];
      if (next) await selectVideo(next.id);
      else clearSelection();
      return true;
    } catch {
      // interceptor đã hiện thông báo lỗi
      return false;
    } finally {
      busy.value = false;
    }
  }

  return {
    // state
    pendingVideos,
    failedVideos,
    renderingVideos,
    otherVideos,
    detail,
    selectedId,
    versions,
    versionDetail,
    loadingVersions,
    loadingVersionDetail,
    selectedForApproval,
    bulkApproving,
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
