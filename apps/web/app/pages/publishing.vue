<script setup lang="ts">
// Trang đăng tải: video đã render xong (status ready) → chọn kênh → worker upload → lịch sử.
import { canPublishToChannel, supportsDirectPublishing } from '#affilio-state';
import type { FacebookPageVideo, Platform, PublishChannel, PublishStatus } from '~/types';
import { PLATFORMS, PLATFORM_LABEL, PUBLISH_STATUS_LABEL } from '~/types';

definePageMeta({ title: 'Đăng tải & Hiệu quả' });

const route = useRoute();
const router = useRouter();
const tab = computed(() => {
  const value = route.query.tab;
  return value === 'history' || value === 'metrics' ? value : 'ready';
});
const queuePage = useRoutePage('queuePage');
const historyPage = useRoutePage('historyPage');
const channelPage = useRoutePage('channelPage');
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
const { items: channelRows, pagination: channelPagination, loading: channelLoading, failed: channelFailed, refresh: refreshChannelPage } =
  useServerPage(channelPage, (page) => channelApi.getPage({ page, limit: 10 }, { silent: true }));
const publishableChannels = computed(() => channels.value.filter((channel) =>
  supportsDirectPublishing(channel.platform) && canPublishToChannel(channel)));
const loadFailed = computed(() => channelOptionsStatus.value === 'error' ||
  (tab.value === 'ready' ? queueFailed.value || channelFailed.value : historyFailed.value));
const tabs = computed(() => [
  { id: 'ready', label: 'Sẵn sàng đăng', count: queuePagination.value?.total ?? 0 },
  { id: 'history', label: 'Lịch sử đăng', count: historyPagination.value?.total ?? 0 },
  { id: 'metrics', label: 'Hiệu quả' },
]);
const submitting = ref<'channels' | 'manual' | null>(null);
const busy = computed(() => submitting.value !== null);

const selectedId = ref('');
const current = computed(() => queue.value.find((item) => item.videoId === selectedId.value) ?? queue.value[0] ?? null);

const captionDraft = ref('');
const hashtagDraft = ref('');
const selectedChannelIds = ref<string[]>([]);

function showLatestPublications(): void {
  void router.replace({ query: { ...route.query, tab: 'history', historyPage: undefined } });
}

// Chỉ nạp lại bản nháp khi đổi sang video khác — dữ liệu làm mới định kỳ không được xoá lựa chọn đang chỉnh.
watch(
  () => current.value?.videoId,
  () => {
    captionDraft.value = current.value?.caption ?? '';
    hashtagDraft.value = (current.value?.hashtags ?? []).join(' ');
    const preferred = publishableChannels.value.find((channel) => channel.id === current.value?.channelId);
    selectedChannelIds.value = preferred ? [preferred.id] : [];
  },
  { immediate: true },
);

watch(publishableChannels, (list, previous) => {
  const available = new Set(list.map((channel) => channel.id));
  selectedChannelIds.value = selectedChannelIds.value.filter((id) => available.has(id));
  const preferred = current.value?.channelId;
  if (!previous.length && preferred && available.has(preferred)) selectedChannelIds.value = [preferred];
});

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
  await Promise.all([refreshQueue(), refreshHistory(), refreshChannelPage(), refreshChannelOptions()]);
}

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

/** Caption gửi đi = caption người dùng sửa + hashtag họ giữ lại (nền tảng đều đọc hashtag trong caption). */
function captionToSend(): string | undefined {
  const caption = captionDraft.value.trim();
  const tags = hashtagDraft.value
    .split(/\s+/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 1)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));
  const combined = [caption, tags.join(' ')].filter((part) => part.length > 0).join('\n\n');
  return combined || undefined;
}

/** Giao worker đăng lên các kênh đã chọn (mỗi kênh một bản ghi `publication`). */
async function publishNow(): Promise<void> {
  if (!current.value || selectedChannelIds.value.length === 0 || busy.value) return;
  submitting.value = 'channels';
  const videoId = current.value.videoId;
  const channelIds = [...selectedChannelIds.value];
  const caption = captionToSend();
  let sent = 0;
  try {
    for (const channelId of channelIds) {
      await publicationApi.create({ videoId, channelId, caption });
      sent++;
      if (current.value?.videoId === videoId) {
        selectedChannelIds.value = selectedChannelIds.value.filter((id) => id !== channelId);
      }
    }
    message.success(`Đã gửi yêu cầu đăng lên ${sent} kênh. Theo dõi trong Lịch sử đăng.`);
    showLatestPublications();
  } catch {
    if (sent) message.warning(`Đã gửi ${sent}/${channelIds.length} yêu cầu. Kiểm tra Lịch sử đăng trước khi thử lại.`);
  } finally {
    await loadAll();
    submitting.value = null;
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
  try {
    const created = await publicationApi.create({ videoId: current.value.videoId, platform: manualPlatform.value, caption: captionToSend() });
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

useFacebookConnectionResult((connected) => { if (connected) void onChannelConnected(); });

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

async function onChannelConnected(): Promise<void> {
  await Promise.all([refreshChannelPage(), refreshChannelOptions()]);
}

async function removeChannel(channel: PublishChannel): Promise<void> {
  const confirmed = await askConfirm({
    title: 'Bỏ kết nối kênh',
    message: `Kênh “${channel.name}” sẽ không còn dùng để đăng bài. Video đã đăng vẫn giữ nguyên.`,
    confirmLabel: 'Bỏ kết nối',
    tone: 'bad',
  });
  if (!confirmed) return;
  try {
    await channelApi.remove(channel.id);
    message.success('Đã bỏ kết nối kênh.');
    await onChannelConnected();
  } catch {
    // interceptor đã hiện lỗi
  }
}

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
    :description="tab === 'metrics'
      ? 'Theo dõi lượt xem, lượt nhấp, đơn hàng và doanh thu theo số liệu nhập gần nhất của từng bài đăng.'
      : 'Video đã render xong tự sang đây. Kết nối Facebook bằng OAuth để worker đăng trực tiếp, hoặc đăng tay rồi dán link để ghi nhận.'"
  >
    <template #actions>
      <button v-if="tab !== 'metrics'" class="btn" @click="loadAll"><AppIcon name="rotate-ccw" :size="16" /> Làm mới</button>
    </template>
  </PageHeader>

  <div class="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
    <nav class="tabs w-full sm:w-auto" aria-label="Đăng tải và hiệu quả">
      <NuxtLink
        v-for="item in tabs"
        :key="item.id"
        :to="{ query: { ...route.query, tab: item.id === 'ready' ? undefined : item.id } }"
        class="tab flex-1 text-center max-sm:px-2 sm:flex-none"
        :class="{ 'tab-active': tab === item.id }"
        :aria-current="tab === item.id ? 'page' : undefined"
      >
        {{ item.label }} <span v-if="item.count !== undefined" class="ml-1 text-muted">{{ item.count }}</span>
      </NuxtLink>
    </nav>
    <label
      v-if="tab === 'ready'"
      class="flex cursor-pointer items-center gap-2 text-[0.85rem] text-muted sm:ml-auto"
    >
      <input v-model="onlyUnposted" :disabled="busy" type="checkbox" class="size-4 accent-(--primary)" />
      Chỉ video chưa đăng kênh nào
    </label>
  </div>

  <p v-if="tab !== 'metrics' && loadFailed" class="card mb-5 p-4" role="alert">Không tải được dữ liệu đăng tải. <button type="button" class="text-primary underline" @click="loadAll">Thử lại</button></p>

  <div v-if="tab === 'ready'" class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_390px]">
    <p v-if="queueLoading && !current" class="text-muted">Đang tải…</p>

    <div v-else-if="!current && !queueFailed" class="card grid place-items-center gap-2 p-14 text-center">
      <AppIcon name="circle-check" :size="40" class="text-ok" />
      <p class="text-[1.15rem] font-semibold">{{ onlyUnposted ? 'Không có video chưa đăng' : 'Không còn video chờ đăng' }}</p>
      <p class="text-muted">
        {{
          onlyUnposted
            ? 'Bỏ chọn "Chỉ video chưa đăng" để xem lại và đăng tiếp lên kênh khác.'
            : 'Video xuất hiện ở đây khi bản cuối đã render xong (trạng thái Sẵn sàng).'
        }}
      </p>
      <NuxtLink v-if="!onlyUnposted" to="/review" class="btn btn-primary mt-2">Về hộp thư duyệt</NuxtLink>
      <button v-else class="btn mt-2" @click="onlyUnposted = false">Xem tất cả video</button>
    </div>

      <section v-else-if="current" class="card min-w-0 p-4 sm:p-5">
        <div class="mb-4 flex gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible">
          <button
            v-for="item in queue"
            :key="item.videoId"
            :disabled="busy"
            class="flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors"
            :class="item.videoId === current.videoId ? 'border-primary bg-primary-soft' : 'border-line hover:bg-hover'"
            @click="selectedId = item.videoId"
          >
            <ProductThumb :name="item.productName" :color="'#6366f1'" :size="28" />
            <span class="max-w-44 truncate font-medium">{{ item.productName }}</span>
            <span v-if="item.postedCount > 0" class="badge bg-ok/12 text-ok">{{ item.postedCount }} kênh</span>
          </button>
        </div>

        <AppPagination class="mb-4" :pagination="queuePagination" :disabled="queueLoading || queueFailed || busy" label="Trang video sẵn sàng đăng" @change="queuePage = $event" />
        <div class="mb-5 overflow-hidden rounded-xl border border-line bg-black/90">
          <video
            v-if="current.videoUrl"
            :key="current.videoUrl"
            :src="current.videoUrl"
            class="mx-auto max-h-[50vh] w-full object-contain sm:max-h-[420px]"
            controls
            playsinline
          />
          <p v-else class="p-8 text-center text-[0.9rem] text-white/70">
            Chưa có mp4 bản cuối cho video này - quay lại hộp duyệt để render lại.
          </p>
        </div>

        <label class="mb-4 block">
          <span class="eyebrow mb-1.5 block">Caption</span>
          <textarea v-model="captionDraft" rows="3" maxlength="2200" class="field h-auto w-full py-2 leading-snug" />
        </label>

        <label class="mb-4 block">
          <span class="eyebrow mb-1.5 block">Hashtag</span>
          <input v-model="hashtagDraft" class="field w-full" placeholder="#sanpham #review" />
        </label>

        <p class="eyebrow mb-1.5">Link affiliate</p>
        <div class="mb-5 flex items-center gap-2 rounded-lg border border-line p-3.5">
          <AppIcon name="link" :size="16" class="text-muted" />
          <p class="flex-1 truncate text-primary">{{ current.affiliateUrl }}</p>
          <button class="icon-btn size-8" aria-label="Sao chép link" @click="copyText(current.affiliateUrl)"><AppIcon name="copy" :size="16" /></button>
        </div>

        <div class="mb-4">
          <p class="eyebrow mb-1.5">Đăng lên kênh</p>
          <p v-if="current.channelName" class="mb-2 text-[0.85rem] text-muted">Kênh sáng tạo · {{ current.channelName }}</p>
          <div v-if="publishableChannels.length > 0" class="flex flex-wrap gap-2">
            <label
              v-for="channel in publishableChannels"
              :key="channel.id"
              class="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[0.85rem]"
              :class="selectedChannelIds.includes(channel.id) ? 'border-primary bg-primary-soft' : 'border-line hover:bg-hover'"
            >
              <input v-model="selectedChannelIds" :disabled="busy" type="checkbox" :value="channel.id" class="size-4 accent-(--primary)" />
              <span>{{ PLATFORM_LABEL[channel.platform] }} · {{ channel.name }}</span>
            </label>
          </div>
          <p v-else class="text-[0.85rem] text-muted">Chưa có kênh hoạt động để đăng trực tiếp.</p>
        </div>

        <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <a v-if="current.videoUrl" class="btn w-full sm:w-auto" :href="current.videoUrl" download>
            <AppIcon name="download" :size="16" /> Tải mp4
          </a>
          <button class="btn btn-primary w-full sm:w-auto" :disabled="busy || selectedChannelIds.length === 0" @click="publishNow">
            <AppIcon :name="submitting === 'channels' ? 'rotate-ccw' : 'upload'" :size="16" :class="submitting === 'channels' ? 'animate-spin' : ''" />
            Đăng ngay<span v-if="selectedChannelIds.length > 1"> ({{ selectedChannelIds.length }} kênh)</span>
          </button>
          <button class="btn w-full sm:w-auto" :disabled="busy" @click="manualOpen = !manualOpen">
            <AppIcon name="check" :size="16" /> Đã đăng thủ công
          </button>
        </div>

        <div v-if="manualOpen" class="mt-4 rounded-lg border border-line p-3.5">
          <p class="mb-2 text-[0.85rem] text-muted">Đăng tay trên điện thoại/nền tảng rồi dán link bài đăng vào đây để ghi nhận.</p>
          <div class="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
            <AppSelect v-model="manualPlatform" :options="platformOptions" class="w-full sm:w-40" aria-label="Nền tảng đăng thủ công" />
            <input v-model="manualUrl" type="url" class="field w-full sm:min-w-0 sm:flex-1" placeholder="https://www.tiktok.com/@…/video/…" />
            <button class="btn btn-ok w-full sm:w-auto" :disabled="busy || !canManual" @click="recordManual">{{ submitting === 'manual' ? 'Đang ghi nhận…' : 'Ghi nhận' }}</button>
          </div>
        </div>
      </section>

      <aside id="connect-channels" class="flex min-w-0 scroll-mt-24 flex-col gap-5">
        <div class="card p-4 sm:p-5">
          <p class="mb-1 font-semibold">Kênh đăng bài</p>
          <ChannelConnectForm class="mt-3" return-to="/publishing" @connected="onChannelConnected" />
          <p v-if="channelLoading && !channelRows.length" class="mt-3 text-[0.85rem] text-muted" role="status">Đang tải kênh…</p>
          <p v-else-if="!channelFailed && channelRows.length === 0" class="mt-3 text-[0.85rem] text-muted">
            Chưa có kênh nào. Bấm “Kết nối Facebook” để thêm Page của bạn.
          </p>
          <ul v-else class="mt-3 space-y-2">
            <li v-for="channel in channelRows" :key="channel.id" class="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
              <span class="flex-1 truncate text-[0.9rem]">
                <NuxtLink :to="{ path: '/channels', query: { channel: channel.id, tab: channel.archivedAt ? 'archived' : undefined } }" class="font-medium hover:underline">{{ channel.name }}</NuxtLink>
                <span class="text-muted"> · {{ PLATFORM_LABEL[channel.platform] }}</span>
                <span v-if="channel.account" class="text-muted"> · {{ channel.account }}</span>
              </span>
              <span class="badge" :class="channel.status === 'connected' && !channel.archivedAt ? 'bg-ok/12 text-ok' : 'bg-hover text-muted'">
                {{ channel.archivedAt ? 'Đã lưu trữ' : channel.status === 'expired' ? 'Hết hạn' : channel.status === 'disabled' ? 'Đã tắt' : 'Đã kết nối' }}
              </span>
              <button class="icon-btn size-7" aria-label="Bỏ kết nối" @click="removeChannel(channel)"><AppIcon name="x" :size="14" /></button>
            </li>
          </ul>
          <AppPagination class="mt-3" :pagination="channelPagination" :disabled="channelLoading || channelFailed" label="Trang kênh đăng bài" @change="channelPage = $event" />
        </div>
      </aside>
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
        Chưa có kênh Facebook OAuth. Bấm “Kết nối Facebook” ở tab Sẵn sàng đăng.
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
              <input v-model="confirmationUrl" class="input min-w-0 flex-1" type="url" aria-label="Link video đã đăng trên Facebook" placeholder="Link video đã đăng trên Facebook" required />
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
