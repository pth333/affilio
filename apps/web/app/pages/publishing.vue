<script setup lang="ts">
// Trang đăng tải: video đã render xong (status ready) → chọn kênh → worker upload → lịch sử.
import { canPublishToChannel, supportsDirectPublishing } from '#affilio-state';
import type { FacebookPageVideo, Platform, PublishQueueItem, PublishStatus } from '~/types';
import { PLATFORMS, PLATFORM_LABEL, PUBLISH_STATUS_LABEL } from '~/types';
import { getErrorMessage } from '~/utils/helpers';
import { buildPublishTargets, draftFromVideo, enqueuePublishTargets, formatPublishCaption, type PublishDraft } from '~/utils/publishBatch';

definePageMeta({ title: 'Đăng tải & Hiệu quả' });

const route = useRoute();
const router = useRouter();
const tab = computed(() => {
  const value = route.query.tab;
  return value === 'history' || value === 'metrics' ? value : 'ready';
});
const queuePage = useRoutePage('queuePage');
const historyPage = useRoutePage('historyPage');
/** Mặc định chỉ hiện video chưa đăng kênh nào. */
const onlyUnposted = computed({
  get: () => route.query.unposted !== 'false',
  set: (value: boolean) => {
    void router.replace({ query: { ...route.query, unposted: value ? undefined : 'false', queuePage: undefined } });
  },
});

const { channels, status: channelOptionsStatus, refresh: refreshChannelOptions } = useChannels();
const { items: queue, pagination: queuePagination, loading: queueLoading, failed: queueFailed, refresh: refreshQueue } =
  useServerPage(queuePage, (page) => publicationApi.queue({ page, limit: 12, unposted: onlyUnposted.value }, { silent: true }), [onlyUnposted]);
const { items: history, pagination: historyPagination, loading: historyLoading, failed: historyFailed, refresh: refreshHistory } =
  useServerPage(historyPage, (page) => publicationApi.list({ page, limit: 20 }, { silent: true }));
const publishableChannels = computed(() => channels.value.filter((channel) =>
  supportsDirectPublishing(channel.platform) && canPublishToChannel(channel)));
const loadFailed = computed(() => channelOptionsStatus.value === 'error' ||
  (tab.value === 'ready' ? queueFailed.value : historyFailed.value));
const tabs = computed(() => [
  { id: 'ready', label: 'Sẵn sàng đăng', count: queuePagination.value?.total ?? 0 },
  { id: 'history', label: 'Lịch sử đăng', count: historyPagination.value?.total ?? 0 },
  { id: 'metrics', label: 'Hiệu quả' },
]);
const submitting = ref<'channels' | 'manual' | null>(null);
const busy = computed(() => submitting.value !== null);

const selectedChannelIds = ref<string[]>([]);
const channelSelectionTouched = ref(false);
const channelPickerOpen = ref(false);
const channelPicker = ref<HTMLElement | null>(null);
const channelPickerButton = ref<HTMLButtonElement | null>(null);
const selectedVideos = reactive(new Map<string, PublishQueueItem>());
const drafts = reactive(new Map<string, PublishDraft>());
const submittedTargets = reactive(new Set<string>());
const selectedId = ref('');
const previewHeading = ref<HTMLHeadingElement | null>(null);
const current = computed(() => queue.value.find((item) => item.videoId === selectedId.value)
  ?? queue.value[0] ?? selectedVideos.values().next().value ?? null);
const selectedChannels = computed(() => publishableChannels.value.filter((channel) => selectedChannelIds.value.includes(channel.id)));
const publishTargets = computed(() => buildPublishTargets(selectedVideos.values(), selectedChannels.value, drafts, submittedTargets));
const videosToPublish = computed(() => new Set(publishTargets.value.map((target) => target.versionId)).size);
const videosOnPage = computed(() => queue.value.filter((item) => item.videoUrl));
const selectedOnPage = computed(() => videosOnPage.value.filter((item) => selectedVideos.has(item.videoId)).length);
const allOnPageSelected = computed(() => videosOnPage.value.length > 0 && selectedOnPage.value === videosOnPage.value.length);
const queueHeading = ref<HTMLHeadingElement | null>(null);
const batchFailures = ref<{ key: string; videoName: string; channelName: string; message: string }[]>([]);
const batchProgress = ref({ processed: 0, total: 0 });

function closeChannelPickerWithEscape(event: KeyboardEvent): void {
  if (!channelPickerOpen.value) return;
  event.stopPropagation();
  channelPickerOpen.value = false;
  channelPickerButton.value?.focus();
}

function dismissChannelPicker(event: PointerEvent | FocusEvent): void {
  if (!channelPickerOpen.value) return;
  const target = event instanceof FocusEvent ? event.relatedTarget : event.target;
  if (target instanceof Node && !channelPicker.value?.contains(target)) channelPickerOpen.value = false;
}

watch([tab, busy], () => { channelPickerOpen.value = false; });

async function previewVideo(videoId: string): Promise<void> {
  selectedId.value = videoId;
  if (!window.matchMedia('(width < 800px)').matches) return;
  await nextTick();
  previewHeading.value?.focus({ preventScroll: true });
  previewHeading.value?.scrollIntoView({ block: 'start' });
}

function toggleVideo(item: PublishQueueItem): void {
  if (selectedVideos.has(item.videoId)) selectedVideos.delete(item.videoId);
  else if (item.videoUrl) selectedVideos.set(item.videoId, item);
}

function togglePageVideos(): void {
  const deselect = allOnPageSelected.value;
  for (const item of videosOnPage.value) {
    if (deselect) selectedVideos.delete(item.videoId);
    else selectedVideos.set(item.videoId, item);
  }
}

watch([queue, busy], ([items, isBusy]) => {
  if (isBusy) return;
  for (const item of items) {
    if (!selectedVideos.has(item.videoId)) continue;
    if (item.videoUrl) selectedVideos.set(item.videoId, item);
    else selectedVideos.delete(item.videoId);
  }
});

function draftField(field: keyof PublishDraft) {
  return computed({
    get: () => {
      const video = current.value;
      return video ? (drafts.get(video.versionId) ?? draftFromVideo(video))[field] : '';
    },
    set: (value: string) => {
      const video = current.value;
      if (video) drafts.set(video.versionId, { ...(drafts.get(video.versionId) ?? draftFromVideo(video)), [field]: value });
    },
  });
}

const captionDraft = draftField('caption');
const hashtagDraft = draftField('hashtags');

function showLatestPublications(): void {
  void router.replace({ query: { ...route.query, tab: 'history', historyPage: undefined } });
}

watch([publishableChannels, () => current.value?.channelId], ([list, preferred]) => {
  const available = new Set(list.map((channel) => channel.id));
  selectedChannelIds.value = selectedChannelIds.value.filter((id) => available.has(id));
  if (!channelSelectionTouched.value && selectedChannelIds.value.length === 0 && preferred && available.has(preferred)) {
    selectedChannelIds.value = [preferred];
  }
}, { immediate: true });

let refreshTimer: ReturnType<typeof setTimeout> | undefined;

/** SSE báo publication/video đổi trạng thái → làm mới danh sách (debounce ngắn). */
function scheduleRefresh(): void {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void Promise.all([refreshQueue(), refreshHistory()]);
  }, 400);
}

useRealtimeEvents((event) => {
  if (event.type === 'publication' || event.type === 'video') scheduleRefresh();
});

async function loadAll(): Promise<void> {
  await Promise.all([refreshQueue(), refreshHistory(), refreshChannelOptions()]);
}

onMounted(() => document.addEventListener('pointerdown', dismissChannelPicker));
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', dismissChannelPicker);
  if (refreshTimer) clearTimeout(refreshTimer);
});

/** Mỗi yêu cầu tương ứng với một video trên một kênh. */
async function publishNow(): Promise<void> {
  if (busy.value) return;
  const targets = publishTargets.value;
  if (!targets.length) {
    if (!selectedVideos.size) {
      if (queueLoading.value) message.info('Đang tải danh sách video…');
      else if (!videosOnPage.value.length) message.warning('Trang hiện tại chưa có video MP4 để đăng.');
      else message.warning('Bạn chưa chọn video. Hãy tick ít nhất một video trong danh sách để đăng.');
      queueHeading.value?.focus();
    } else if (!selectedChannels.value.length) {
      message.warning('Bạn chưa chọn kênh. Hãy tick ít nhất một kênh để đăng video.');
      channelPickerOpen.value = true;
      channelPickerButton.value?.focus();
    } else {
      message.info('Các lượt đăng đã chọn đã được gửi vào hàng đợi.');
    }
    return;
  }
  submitting.value = 'channels';
  batchFailures.value = [];
  batchProgress.value = { processed: 0, total: targets.length };
  try {
    const { sent, failed } = await enqueuePublishTargets(targets, async (body) => {
      try {
        await publicationApi.create(body, { silent: true });
      } finally {
        batchProgress.value.processed++;
      }
    });
    const incomplete = new Set(failed.map(({ target }) => target.versionId));
    for (const target of sent) {
      submittedTargets.add(target.key);
      if (!incomplete.has(target.versionId)) selectedVideos.delete(target.body.videoId);
    }
    batchFailures.value = failed.map(({ target, error }) => ({
      key: target.key, videoName: target.videoName, channelName: target.channelName, message: getErrorMessage(error),
    }));
    if (failed.length) {
      message.warning(`Đã gửi ${sent.length}/${targets.length} lượt đăng. Kiểm tra các lượt chưa gửi được bên dưới.`);
    } else {
      message.success(`Đã đưa ${sent.length} lượt đăng vào hàng đợi.`);
      showLatestPublications();
    }
  } finally {
    try {
      await Promise.all([refreshQueue(), refreshHistory()]);
    } finally {
      submitting.value = null;
    }
  }
}

/** Ghi nhận đăng tay (ngoài hệ thống) bằng link bài đăng. */
const manualOpen = ref(false);
const manualPlatform = ref<Platform>('tiktok');
const platformOptions = PLATFORMS.map((platform) => ({ value: platform, label: PLATFORM_LABEL[platform] }));
const manualUrl = ref('');
watch(() => current.value?.videoId, () => {
  manualOpen.value = false;
  manualUrl.value = '';
});
const canManual = computed(() => /^https?:\/\/\S+$/.test(manualUrl.value.trim()));

async function recordManual(): Promise<void> {
  if (!current.value || !canManual.value || busy.value) return;
  submitting.value = 'manual';
  const url = manualUrl.value.trim();
  const caption = formatPublishCaption({ caption: captionDraft.value, hashtags: hashtagDraft.value });
  try {
    const created = await publicationApi.create({ videoId: current.value.videoId, platform: manualPlatform.value, caption });
    await publicationApi.confirm(created.publicationId, url);
    manualUrl.value = '';
    manualOpen.value = false;
    message.success('Đã ghi nhận video đã đăng.');
    showLatestPublications();
    await loadAll();
  } catch {
    // interceptor đã hiện lỗi
  } finally {
    submitting.value = null;
  }
}

const confirmationId = ref<string | null>(null);
const confirmationUrl = ref('');
const confirming = ref(false);

function openConfirmation(id: string): void {
  confirmationId.value = id;
  confirmationUrl.value = '';
}

async function confirmExistingPublication(): Promise<void> {
  const url = confirmationUrl.value.trim();
  if (!confirmationId.value || confirming.value || !/^https?:\/\/\S+$/.test(url)) return;
  confirming.value = true;
  try {
    await publicationApi.confirm(confirmationId.value, url);
    confirmationId.value = null;
    message.success('Đã ghi nhận video đã đăng.');
    await Promise.all([refreshHistory(), refreshQueue()]);
  } catch {
    // interceptor đã hiện lỗi
  } finally {
    confirming.value = false;
  }
}

useFacebookConnectionResult((connected) => { if (connected) void refreshChannelOptions(); });

// ── Video trên Page Facebook (tab Lịch sử đăng)
const facebookChannels = computed(() => channels.value.filter((c) => c.platform === 'facebook' && c.status === 'connected'));
const pageChannelOptions = computed(() => facebookChannels.value.map((c) => ({ value: c.id, label: c.name, description: c.archivedAt ? 'Đã lưu trữ' : undefined })));
const pageChannelId = computed({
  get: () => facebookChannels.value.find((channel) => channel.id === route.query.page)?.id ?? facebookChannels.value[0]?.id ?? '',
  set: (id: string) => { void router.replace({ query: { ...route.query, page: id || undefined } }); },
});
const pageVideos = ref<FacebookPageVideo[]>([]);
const pageVideosLoading = ref(false);
const pageVideosLoaded = ref(false);
const facebookNext = ref<string | null>(null);
const facebookPrevious = ref<string | null>(null);
const facebookRequest = createLatestRequest();

async function loadPageVideos(params: { after?: string; before?: string } = {}): Promise<void> {
  if (!pageChannelId.value || pageVideosLoading.value) return;
  const latest = facebookRequest.begin();
  pageVideosLoading.value = true;
  try {
    const result = await channelApi.facebookVideos(pageChannelId.value, { limit: 25, ...params });
    if (!latest()) return;
    pageVideos.value = result.items;
    pageVideosLoaded.value = true;
    facebookNext.value = result.nextCursor;
    facebookPrevious.value = result.previousCursor;
  } catch {
    // interceptor đã hiện lỗi (thiếu quyền/chưa kết nối OAuth…)
  } finally {
    if (latest()) pageVideosLoading.value = false;
  }
}

// Chỉ tải khi bấm nút, không tự gọi API khi mở tab.
watch(pageChannelId, () => {
  facebookRequest.invalidate();
  pageVideosLoading.value = false;
  pageVideosLoaded.value = false;
  pageVideos.value = [];
  facebookNext.value = null;
  facebookPrevious.value = null;
});
onBeforeUnmount(facebookRequest.invalidate);

async function copyText(text: string): Promise<void> {
  if (await copyToClipboard(text)) message.success('Đã sao chép vào bộ nhớ tạm');
  else message.error('Trình duyệt chưa cho phép sao chép. Hãy sao chép thủ công.');
}

function statusClass(status: PublishStatus): string {
  switch (status) {
    case 'published':
      return 'bg-ok/12 text-ok';
    case 'failed':
      return 'bg-bad/12 text-bad';
    case 'uploading':
    case 'needs_confirmation':
      return 'bg-warn/15 text-warn';
    default:
      return 'bg-hover text-muted';
  }
}
</script>

<template>
  <PageHeader
    title="Đăng tải & Hiệu quả"
    :description="tab === 'metrics' ? 'Theo dõi lượt xem, lượt nhấp, đơn hàng và doanh thu theo số liệu nhập gần nhất của từng bài đăng.' : undefined"
  >
    <template #actions>
      <button v-if="tab !== 'metrics'" class="btn" @click="loadAll"><AppIcon name="rotate-ccw" :size="16" /> Làm mới</button>
    </template>
  </PageHeader>

  <div class="mb-5">
    <nav class="tabs w-full flex-nowrap overflow-x-auto sm:w-auto" aria-label="Đăng tải và hiệu quả">
      <NuxtLink
        v-for="item in tabs"
        :key="item.id"
        :to="{ query: { ...route.query, tab: item.id === 'ready' ? undefined : item.id } }"
        class="tab flex-auto text-center whitespace-nowrap max-sm:px-2 sm:flex-none"
        :class="{ 'tab-active': tab === item.id }"
        :aria-current="tab === item.id ? 'page' : undefined"
      >
        {{ item.label }} <span v-if="item.count !== undefined" class="ml-1 hidden text-muted min-[360px]:inline">{{ item.count }}</span>
      </NuxtLink>
    </nav>
  </div>

  <p v-if="tab !== 'metrics' && loadFailed" class="card mb-5 p-4" role="alert">Không tải được dữ liệu đăng tải. <button type="button" class="text-primary underline" @click="loadAll">Thử lại</button></p>

  <div v-if="tab === 'ready'" class="space-y-4">
    <section aria-label="Đăng video đã chọn" class="card sticky top-[68px] z-10 shadow-sm">
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-3 sm:px-5">
        <div
          ref="channelPicker"
          class="relative min-w-0 flex-1 sm:max-w-[22rem] sm:flex-[1_1_7.5rem]"
          @keydown.esc="closeChannelPickerWithEscape"
          @focusout="dismissChannelPicker"
        >
          <button
            ref="channelPickerButton"
            type="button"
            class="btn min-h-11 w-full justify-start gap-2 px-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:gap-3 sm:px-3"
            aria-controls="publish-channel-options"
            :aria-expanded="channelPickerOpen"
            :disabled="busy"
            @click="channelPickerOpen = !channelPickerOpen"
          >
            <AppIcon name="layers" :size="18" class="text-primary" />
            <span class="min-w-0 flex-1">
              <span v-if="selectedChannels.length" class="block text-xs text-muted">Kênh đăng</span>
              <span class="flex items-center gap-1.5">
                <span class="truncate" :title="selectedChannels[0]?.name">{{ selectedChannels[0]?.name ?? 'Chọn kênh' }}</span>
                <span v-if="selectedChannels.length > 1" class="badge bg-primary-soft text-primary-strong" :aria-label="'và ' + (selectedChannels.length - 1) + ' kênh khác'">+{{ selectedChannels.length - 1 }}</span>
              </span>
            </span>
            <AppIcon name="chevron-down" :size="15" class="text-muted" :class="{ 'rotate-180': channelPickerOpen }" />
          </button>

          <div
            v-show="channelPickerOpen"
            id="publish-channel-options"
            class="absolute top-full left-0 z-10 mt-1.5 max-h-[min(20rem,45dvh)] w-[min(22rem,calc(100vw-3rem))] min-w-full overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface p-1.5 shadow-lg"
          >
            <fieldset v-if="publishableChannels.length" class="min-w-0 space-y-0.5" :disabled="busy">
              <legend class="sr-only">Kênh có thể đăng trực tiếp</legend>
              <label
                v-for="channel in publishableChannels"
                :key="channel.id"
                class="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 hover:bg-hover"
                :class="{ 'bg-primary-soft': selectedChannelIds.includes(channel.id) }"
              >
                <ProductThumb :name="channel.name" :color="pickAccentColor(channel.name)" :size="30" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-semibold" :title="channel.name">{{ channel.name }}</span>
                  <span class="block truncate text-xs text-muted">{{ PLATFORM_LABEL[channel.platform] }}<template v-if="channel.account"> · {{ channel.account }}</template></span>
                </span>
                <input v-model="selectedChannelIds" type="checkbox" :value="channel.id" class="size-4 shrink-0 accent-(--primary)" @change="channelSelectionTouched = true" />
              </label>
            </fieldset>
            <p v-else-if="channelOptionsStatus === 'pending'" class="p-2.5 text-sm text-muted" role="status">Đang tải kênh…</p>
            <p v-else-if="channelOptionsStatus === 'error'" class="p-2.5 text-sm text-bad" role="alert">
              Không tải được kênh. <button type="button" class="underline" @click="refreshChannelOptions()">Thử lại</button>
            </p>
            <p v-else class="p-2.5 text-sm text-muted">
              Chưa có kênh đăng trực tiếp. <NuxtLink to="/channels" class="font-medium text-primary underline">Đến Kênh của tôi</NuxtLink>
            </p>
          </div>
        </div>

        <div class="ml-auto flex min-w-0 items-center gap-3">
          <p class="hidden text-right text-sm leading-snug text-muted sm:block" aria-hidden="true">
            <span class="block font-semibold text-fg">{{ selectedVideos.size }} video đã chọn</span>
            <span v-if="selectedChannels.length > 1 && publishTargets.length">{{ publishTargets.length }} lượt trên {{ selectedChannels.length }} kênh</span>
          </p>
          <button type="button" class="btn btn-primary min-h-11 max-w-full whitespace-nowrap" :disabled="busy" @click="publishNow">
            <AppIcon :name="submitting === 'channels' ? 'rotate-ccw' : 'upload'" :size="16" :class="{ 'animate-spin': submitting === 'channels' }" />
            {{ submitting === 'channels'
              ? 'Đang gửi ' + batchProgress.processed + '/' + batchProgress.total
              : selectedVideos.size ? 'Đăng ' + (videosToPublish || selectedVideos.size) + ' video' : 'Đăng video' }}
          </button>
        </div>
      </div>
      <p
        class="px-3 text-xs text-muted sm:px-5"
        :class="selectedVideos.size && selectedChannels.length && !publishTargets.length
          ? 'pb-2.5'
          : selectedChannels.length > 1 && publishTargets.length ? 'pb-2.5 sm:sr-only' : 'sr-only'"
        aria-live="polite"
      >
        <span class="sr-only">{{ selectedVideos.size }} video đã chọn.</span>
        <span v-if="selectedVideos.size && selectedChannels.length && !publishTargets.length">Các lượt này đã được gửi vào hàng đợi.</span>
        <span v-else-if="selectedChannels.length > 1 && publishTargets.length" class="sm:sr-only">{{ publishTargets.length }} lượt trên {{ selectedChannels.length }} kênh</span>
      </p>
    </section>

    <section v-if="batchFailures.length" class="card border-bad/25 bg-bad/5 px-4 py-3 text-sm" role="status">
      <p class="flex items-center gap-2 font-semibold text-bad"><AppIcon name="triangle-alert" :size="16" /> Lượt đăng chưa gửi được</p>
      <ul class="mt-1 max-h-32 list-disc space-y-1 overflow-y-auto pl-6 text-muted">
        <li v-for="failure in batchFailures" :key="failure.key" class="wrap-anywhere">
          {{ failure.videoName }} · {{ failure.channelName }} — {{ failure.message }}
        </li>
      </ul>
    </section>

    <div class="grid items-start gap-4" :class="{ 'min-[800px]:grid-cols-[clamp(245px,28%,315px)_minmax(0,1fr)]': current }">
      <section aria-labelledby="publish-queue-heading" class="card min-w-0">
        <header class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3.5">
          <h2 id="publish-queue-heading" ref="queueHeading" tabindex="-1" class="scroll-mt-48 font-semibold outline-none">Video sẵn sàng</h2>
          <label class="flex min-h-8 cursor-pointer items-center gap-2 text-sm text-muted">
            <input v-model="onlyUnposted" :disabled="busy" type="checkbox" class="size-4 shrink-0 accent-(--primary)" aria-label="Chỉ hiện video chưa đăng kênh nào" />
            Chưa đăng
          </label>
        </header>

        <div v-if="queue.length || selectedVideos.size" class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-y border-line bg-surface-2 px-4 py-1.5 text-sm">
          <label class="flex min-h-8 cursor-pointer items-center gap-2 font-medium">
            <input
              type="checkbox"
              class="size-4 shrink-0 accent-(--primary)"
              :checked="allOnPageSelected"
              :indeterminate="selectedOnPage > 0 && !allOnPageSelected"
              :disabled="busy || queueLoading || videosOnPage.length === 0"
              @change="togglePageVideos"
            />
            Chọn cả trang
          </label>
          <button v-if="selectedVideos.size" type="button" class="min-h-8 font-medium text-primary hover:underline disabled:opacity-50" :disabled="busy" @click="selectedVideos.clear()">
            Bỏ chọn hết
          </button>
        </div>

        <p v-if="queueLoading && !queue.length" class="p-6 text-sm text-muted" role="status">Đang tải video…</p>
        <div v-else-if="!queue.length && !queueFailed" class="grid justify-items-center gap-2 px-5 py-10 text-center">
          <span class="grid size-11 place-items-center rounded-xl bg-primary-soft text-primary"><AppIcon name="film" :size="22" /></span>
          <p class="font-semibold">{{ onlyUnposted ? 'Không có video chưa đăng' : 'Không có video sẵn sàng' }}</p>
          <p class="text-sm text-muted">{{ onlyUnposted ? 'Bạn có thể chọn video đã đăng để gửi sang kênh khác.' : 'Video xuất hiện ở đây sau khi render xong.' }}</p>
          <button v-if="onlyUnposted" type="button" class="btn mt-1" @click="onlyUnposted = false">Xem tất cả video</button>
          <NuxtLink v-else to="/review" class="btn mt-1">Về hộp thư duyệt</NuxtLink>
        </div>

        <ul v-else-if="queue.length" class="max-h-64 space-y-1 overflow-y-auto p-2 [scrollbar-width:thin] min-[800px]:max-h-[27rem]" :aria-busy="queueLoading">
          <li
            v-for="item in queue"
            :key="item.videoId"
            class="flex min-w-0 items-center rounded-lg border transition-colors"
            :class="item.videoId === current?.videoId ? 'border-primary/30 bg-primary-soft' : 'border-transparent hover:bg-hover'"
          >
            <label class="grid min-h-11 w-10 shrink-0 cursor-pointer place-items-center">
              <input
                type="checkbox"
                class="size-4 accent-(--primary)"
                :checked="selectedVideos.has(item.videoId)"
                :disabled="busy || queueLoading || !item.videoUrl"
                :aria-label="'Chọn video ' + item.productName + ' để đăng'"
                @change="toggleVideo(item)"
              />
            </label>
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2.5 rounded-r-lg py-2 pr-2.5 text-left"
              :aria-pressed="item.videoId === current?.videoId"
              :aria-label="'Xem trước video ' + item.productName"
              :disabled="busy"
              @click="previewVideo(item.videoId)"
            >
              <ProductThumb :name="item.productName" :color="pickAccentColor(item.productName)" :size="34" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold" :title="item.productName">{{ item.productName }}</span>
                <span class="block truncate text-xs text-muted">
                  {{ formatDateTime(item.updatedAt) }}
                  <template v-if="!item.videoUrl"> · Thiếu MP4</template>
                  <template v-else-if="item.postedCount > 0"> · Đã đăng {{ item.postedCount }} kênh</template>
                </span>
              </span>
              <AppIcon name="chevron-right" :size="15" :class="item.videoId === current?.videoId ? 'text-primary' : 'text-muted'" />
            </button>
          </li>
        </ul>
        <AppPagination :pagination="queuePagination" :disabled="queueLoading || queueFailed || busy" label="Trang video sẵn sàng đăng" @change="queuePage = $event" />
      </section>

      <section v-if="current" aria-labelledby="publish-preview-heading" class="card @container min-w-0">
        <header class="flex items-start justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
          <div class="min-w-0">
            <p class="text-xs font-medium text-muted">Xem trước</p>
            <h2
              id="publish-preview-heading"
              ref="previewHeading"
              tabindex="-1"
              class="mt-0.5 scroll-mt-44 truncate text-lg leading-snug font-semibold outline-none"
              :title="current.productName"
            >{{ current.productName }}</h2>
            <p v-if="current.channelName" class="mt-0.5 truncate text-xs text-muted" :title="current.channelName">Kênh sáng tạo · {{ current.channelName }}</p>
          </div>
          <a v-if="current.videoUrl" class="btn btn-sm shrink-0" :href="current.videoUrl" download aria-label="Tải video MP4">
            <AppIcon name="download" :size="16" /> <span class="hidden min-[380px]:inline">Tải MP4</span>
          </a>
        </header>

        <div class="grid items-start gap-4 p-4 sm:p-5 @min-[400px]:grid-cols-[9.5rem_minmax(0,1fr)] @min-[520px]:grid-cols-[12rem_minmax(0,1fr)] @min-[620px]:grid-cols-[14rem_minmax(0,1fr)]">
          <div class="grid min-w-0 place-items-center rounded-lg border border-line bg-surface-2 p-3 @min-[400px]:p-2">
            <video
              v-if="current.videoUrl"
              :key="current.videoUrl"
              :src="current.videoUrl"
              :aria-label="current.productName"
              class="aspect-[9/16] w-full max-w-[11rem] rounded-md bg-black object-contain @min-[400px]:max-w-none"
              controls
              playsinline
              preload="metadata"
            />
            <p v-else class="p-3 text-center text-sm text-muted">Chưa có file MP4. Vào hộp thư duyệt để render lại.</p>
          </div>

          <div class="grid min-w-0 gap-3.5">
            <label class="min-w-0">
              <span class="form-label">Caption</span>
              <textarea v-model="captionDraft" :disabled="busy" rows="4" maxlength="2200" class="field h-auto min-h-24 w-full resize-y py-2 leading-snug" placeholder="Viết caption cho video" />
            </label>
            <label class="min-w-0">
              <span class="form-label">Hashtag</span>
              <input v-model="hashtagDraft" :disabled="busy" class="field w-full" placeholder="#sanpham #review" />
            </label>
            <div v-if="current.affiliateUrl" class="min-w-0">
              <p class="form-label">Link affiliate</p>
              <div class="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-1">
                <AppIcon name="link" :size="15" class="text-muted" />
                <p class="min-w-0 flex-1 truncate text-sm text-muted" :title="current.affiliateUrl">{{ current.affiliateUrl }}</p>
                <button type="button" class="icon-btn size-8 shrink-0" aria-label="Sao chép link affiliate" @click="copyText(current.affiliateUrl)">
                  <AppIcon name="copy" :size="16" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="border-t border-line px-4 py-2.5 sm:px-5">
          <button
            type="button"
            class="btn btn-ghost btn-sm -ml-2"
            :disabled="busy"
            :aria-expanded="manualOpen"
            aria-controls="publish-manual"
            @click="manualOpen = !manualOpen"
          >
            <AppIcon name="check" :size="15" /> Ghi nhận đăng thủ công
            <AppIcon name="chevron-down" :size="14" class="text-muted transition-transform" :class="{ 'rotate-180': manualOpen }" />
          </button>
          <form v-show="manualOpen" id="publish-manual" class="mt-2 grid gap-2 pb-2" @submit.prevent="recordManual">
            <p class="text-sm text-muted">Dán link bài đăng để ghi nhận vào lịch sử.</p>
            <div class="grid items-center gap-2 @min-[520px]:grid-cols-[9rem_minmax(0,1fr)_auto]">
              <AppSelect v-model="manualPlatform" :options="platformOptions" :disabled="busy" class="w-full" aria-label="Nền tảng đăng thủ công" />
              <input v-model="manualUrl" type="url" class="field min-w-0 w-full" :disabled="busy" placeholder="https://…" aria-label="Link bài đăng" />
              <button type="submit" class="btn btn-ok" :disabled="busy || !canManual">{{ submitting === 'manual' ? 'Đang ghi nhận…' : 'Ghi nhận' }}</button>
            </div>
          </form>
        </div>
      </section>
    </div>

  </div>

  <template v-else-if="tab === 'history'">
    <section class="card mb-5 p-4 sm:p-5">
      <div class="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0">
          <p class="font-semibold">Video trên Page Facebook</p>
          <p class="text-[0.82rem] text-muted">Đọc trực tiếp bằng Graph API với Page token đã kết nối.</p>
        </div>
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
          <AppSelect v-model="pageChannelId" :options="pageChannelOptions" class="w-full sm:w-52" aria-label="Chọn Page Facebook" />
          <button class="btn w-full sm:w-auto" :disabled="!pageChannelId || pageVideosLoading" @click="loadPageVideos()">
            <AppIcon name="rotate-ccw" :size="16" :class="pageVideosLoading ? 'animate-spin' : ''" /> Tải video
          </button>
        </div>
      </div>
      <p v-if="facebookChannels.length === 0" class="text-[0.85rem] text-muted">
        Chưa có kênh Facebook. <NuxtLink to="/channels" class="font-medium text-primary underline">Đến Kênh của tôi</NuxtLink>
      </p>
      <p v-else-if="pageVideos.length === 0" class="text-[0.85rem] text-muted">
        {{ pageVideosLoaded ? 'Trang này không có video.' : 'Bấm “Tải video” để lấy danh sách video đã đăng trên Page.' }}
      </p>
      <ul v-else class="divide-y divide-line">
        <li v-for="video in pageVideos" :key="video.id" class="flex flex-col gap-2 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[0.9rem]">{{ video.description ?? '(không có mô tả)' }}</span>
            <span class="text-[0.8rem] text-muted">
              {{ video.createdAt ? formatDateTime(video.createdAt) : video.id }}
            </span>
          </span>
          <a class="btn btn-sm self-start sm:self-auto" :href="externalUrl(video.url) ?? undefined" target="_blank" rel="noreferrer">
            <AppIcon name="arrow-up-right" :size="14" /> Mở
          </a>
        </li>
      </ul>
      <nav v-if="facebookPrevious || facebookNext" class="mt-3 flex justify-end gap-2 border-t border-line pt-3" aria-label="Trang video Facebook">
        <button type="button" class="btn btn-sm" :disabled="pageVideosLoading || !facebookPrevious" @click="loadPageVideos({ before: facebookPrevious ?? undefined })">
          <AppIcon name="chevron-left" :size="15" /> Trước
        </button>
        <button type="button" class="btn btn-sm" :disabled="pageVideosLoading || !facebookNext" @click="loadPageVideos({ after: facebookNext ?? undefined })">
          Sau <AppIcon name="chevron-right" :size="15" />
        </button>
      </nav>
    </section>

    <section class="card overflow-hidden">
      <p v-if="historyLoading && !history.length" class="p-6 text-muted">Đang tải…</p>
      <p v-else-if="!historyFailed && history.length === 0" class="p-10 text-center text-muted">Chưa đăng video nào.</p>
      <ul v-else class="divide-y divide-line">
        <li v-for="item in history" :key="item.id" class="flex flex-col gap-2 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <span class="badge self-start" :class="statusClass(item.status)">{{ PUBLISH_STATUS_LABEL[item.status] }}</span>
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium">{{ item.productName }}</span>
            <span class="text-[0.82rem] text-muted">
              {{ PLATFORM_LABEL[item.platform] }}
              <template v-if="item.channelId && item.channelName">
                · <NuxtLink :to="{ query: { ...route.query, tab: 'metrics', channel: item.channelId, metricsPage: undefined } }" class="text-primary hover:underline">{{ item.channelName }}</NuxtLink>
              </template>
              · {{ formatDateTime(item.postedAt ?? item.createdAt) }}
            </span>
            <span v-if="item.error" class="block truncate text-[0.82rem] text-bad">{{ item.error }}</span>
          </span>
          <a v-if="item.url" class="btn btn-sm self-start sm:self-auto" :href="externalUrl(item.url) ?? undefined" target="_blank" rel="noreferrer">
            <AppIcon name="arrow-up-right" :size="14" /> Mở bài đăng
          </a>
          <template v-if="item.status === 'needs_confirmation'">
            <form v-if="confirmationId === item.id" class="flex w-full flex-wrap items-center gap-2" @submit.prevent="confirmExistingPublication">
              <input v-model="confirmationUrl" class="input min-w-0 flex-1" type="url" :aria-label="`Link video đã đăng trên ${PLATFORM_LABEL[item.platform]}`" :placeholder="`Link video đã đăng trên ${PLATFORM_LABEL[item.platform]}`" required />
              <button class="btn btn-sm" type="submit" :disabled="confirming">Xác nhận</button>
              <button class="btn btn-sm" type="button" :disabled="confirming" @click="confirmationId = null">Hủy</button>
            </form>
            <button v-else class="btn btn-sm self-start" type="button" :disabled="confirming" @click="openConfirmation(item.id)">Xác nhận bài đã đăng</button>
          </template>
        </li>
      </ul>
      <AppPagination :pagination="historyPagination" :disabled="historyLoading || historyFailed" label="Trang lịch sử đăng" @change="historyPage = $event" />
    </section>
  </template>
  <PublishingMetrics v-else />
</template>
