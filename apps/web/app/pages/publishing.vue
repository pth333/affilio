<script setup lang="ts">
// Trang đăng tải: video đã render xong (status ready) → chọn kênh → worker upload → lịch sử.
// Số liệu hiệu quả chưa có nguồn thật nên tab thứ hai là lịch sử đăng, không phải mock cũ.
import { canPublishToChannel } from '#affilio-state';
import type { FacebookPageVideo, Platform, PublicationItem, PublishChannel, PublishQueueItem, PublishStatus } from '~/types';
import { PLATFORMS, PLATFORM_LABEL, PUBLISH_STATUS_LABEL } from '~/types';

definePageMeta({ title: 'Đăng tải & hiệu quả' });

const tab = ref<'ready' | 'history'>('ready');
const queue = ref<PublishQueueItem[]>([]);
const history = ref<PublicationItem[]>([]);
const channels = ref<PublishChannel[]>([]);
const publishableChannels = computed(() => channels.value.filter(canPublishToChannel));
const loading = ref(true);
const loadFailed = ref(false);
const submitting = ref<'channels' | 'manual' | null>(null);
const busy = computed(() => submitting.value !== null);
const listRequest = createLatestRequest();

const selectedId = ref('');
/** Mặc định chỉ hiện video chưa đăng kênh nào; tắt để thấy cả video đã đăng (đăng tiếp kênh khác). */
const onlyUnposted = ref(true);
const visibleQueue = computed(() => queue.value.filter((item) => !onlyUnposted.value || item.postedCount === 0));
const current = computed(() => visibleQueue.value.find((item) => item.videoId === selectedId.value) ?? visibleQueue.value[0] ?? null);

const captionDraft = ref('');
const hashtagDraft = ref('');
const selectedChannelIds = ref<string[]>([]);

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

let refreshTimer: ReturnType<typeof setTimeout> | undefined;

/** SSE báo publication/video đổi trạng thái → làm mới danh sách (debounce ngắn). */
function scheduleRefresh(): void {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void loadAll();
  }, 400);
}

useRealtimeEvents((event) => {
  if (event.type === 'publication' || event.type === 'video') scheduleRefresh();
});

async function loadAll(): Promise<void> {
  const currentRequest = listRequest.begin();
  try {
    const [channelResult, queueResult, historyResult] = await Promise.all([
      channelApi.list({ silent: true }),
      publicationApi.queue({ silent: true }),
      publicationApi.list({ silent: true }),
    ]);
    if (!currentRequest()) return;
    channels.value = channelResult.items;
    queue.value = queueResult.items;
    history.value = historyResult.items;
    const available = new Set(publishableChannels.value.map((channel) => channel.id));
    selectedChannelIds.value = selectedChannelIds.value.filter((id) => available.has(id));
    loadFailed.value = false;
  } catch {
    if (currentRequest()) loadFailed.value = true;
  }
}

onMounted(async () => {
  try {
    await loadAll();
  } finally {
    loading.value = false;
  }
});
onBeforeUnmount(() => {
  listRequest.invalidate();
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
    tab.value = 'history';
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
    tab.value = 'history';
    await loadAll();
  } catch {
    // interceptor đã hiện lỗi
  } finally {
    submitting.value = null;
  }
}

const route = useRoute();
const router = useRouter();
useFacebookConnectionResult();

// ── Video trên Page Facebook (tab Lịch sử đăng)
const facebookChannels = computed(() => channels.value.filter((c) => c.platform === 'facebook' && c.mode === 'oauth' && c.status === 'connected'));
const pageChannelOptions = computed(() => facebookChannels.value.map((c) => ({ value: c.id, label: c.name, description: c.archivedAt ? 'Đã lưu trữ' : undefined })));
const pageChannelId = ref<string>(typeof route.query.page === 'string' ? route.query.page : '');
const pageVideos = ref<FacebookPageVideo[]>([]);
const pageVideosLoading = ref(false);

// Kênh Facebook chọn xem video cũng lấy từ route query (?page=) như các bộ lọc khác.
watch(
  facebookChannels,
  (list) => {
    if (loading.value && list.length === 0) return;
    if (!list.some((channel) => channel.id === pageChannelId.value)) pageChannelId.value = list[0]?.id ?? '';
  },
  { immediate: true },
);

watch(pageChannelId, (id) => {
  const query = { ...route.query };
  if (id) query.page = id;
  else delete query.page;
  void router.replace({ query });
});

async function loadPageVideos(): Promise<void> {
  if (!pageChannelId.value || pageVideosLoading.value) return;
  const channelId = pageChannelId.value;
  pageVideosLoading.value = true;
  try {
    const { items } = await channelApi.facebookVideos(channelId, { limit: 25 });
    if (channelId === pageChannelId.value) pageVideos.value = items;
  } catch {
    // interceptor đã hiện lỗi (thiếu quyền/chưa kết nối OAuth…)
  } finally {
    pageVideosLoading.value = false;
  }
}

// Chỉ tải khi bấm nút, không tự gọi API khi mở tab.
watch(pageChannelId, () => {
  pageVideos.value = [];
});

async function onChannelConnected(): Promise<void> {
  await Promise.all([loadAll(), refreshNuxtData('publish-channels')]);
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
    await loadAll();
    void refreshNuxtData('publish-channels');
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
      return 'bg-warn/15 text-warn';
    default:
      return 'bg-hover text-muted';
  }
}
</script>

<template>
  <PageHeader
    title="Đăng tải"
    description="Video đã render xong tự sang đây. Kết nối Facebook bằng OAuth để worker đăng trực tiếp, hoặc đăng tay rồi dán link để ghi nhận."
  >
    <template #actions>
      <button class="btn" @click="loadAll"><AppIcon name="rotate-ccw" :size="16" /> Làm mới</button>
    </template>
  </PageHeader>

  <p v-if="loadFailed" class="card mb-5 p-4" role="alert">Không tải được dữ liệu đăng tải. <button type="button" class="text-primary underline" @click="loadAll">Thử lại</button></p>

  <div class="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
    <div class="tabs w-full sm:w-auto" role="tablist">
      <button
        role="tab"
        class="tab flex-1 text-center sm:flex-none"
        :class="{ 'tab-active': tab === 'ready' }"
        :aria-selected="tab === 'ready'"
        @click="tab = 'ready'"
      >
        Sẵn sàng đăng <span class="ml-1 text-muted">{{ visibleQueue.length }}</span>
      </button>
      <button
        role="tab"
        class="tab flex-1 text-center sm:flex-none"
        :class="{ 'tab-active': tab === 'history' }"
        :aria-selected="tab === 'history'"
        @click="tab = 'history'"
      >
        Lịch sử đăng <span class="ml-1 text-muted">{{ history.length }}</span>
      </button>
    </div>
    <label
      v-if="tab === 'ready' && queue.length > 0"
      class="flex cursor-pointer items-center gap-2 text-[0.85rem] text-muted sm:ml-auto"
    >
      <input v-model="onlyUnposted" :disabled="busy" type="checkbox" class="size-4 accent-(--primary)" />
      Chỉ video chưa đăng kênh nào
    </label>
  </div>

  <div v-if="tab === 'ready'" class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_390px]">
    <p v-if="loading" class="text-muted">Đang tải…</p>

    <div v-else-if="!current" class="card grid place-items-center gap-2 p-14 text-center">
      <AppIcon name="circle-check" :size="40" class="text-ok" />
      <p class="text-[1.15rem] font-semibold">{{ queue.length > 0 ? 'Mọi video đã đăng ít nhất một kênh' : 'Không còn video chờ đăng' }}</p>
      <p class="text-muted">
        {{
          queue.length > 0
            ? 'Bỏ chọn "Chỉ video chưa đăng" để xem lại và đăng tiếp lên kênh khác.'
            : 'Video xuất hiện ở đây khi bản cuối đã render xong (trạng thái Sẵn sàng).'
        }}
      </p>
      <NuxtLink v-if="queue.length === 0" to="/review" class="btn btn-primary mt-2">Về hộp thư duyệt</NuxtLink>
      <button v-else class="btn mt-2" @click="onlyUnposted = false">Xem tất cả video</button>
    </div>

      <section v-else class="card min-w-0 p-4 sm:p-5">
        <div class="mb-4 flex gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible">
          <button
            v-for="item in visibleQueue"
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
              <span v-if="channel.mode === 'stub'" class="badge bg-hover text-muted">stub</span>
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
          <p v-if="loading" class="mt-3 text-[0.85rem] text-muted" role="status">Đang tải kênh…</p>
          <p v-else-if="!loadFailed && channels.length === 0" class="mt-3 text-[0.85rem] text-muted">
            Chưa có kênh nào. Bấm “Kết nối Facebook” để thêm Page của bạn.
          </p>
          <ul v-else class="mt-3 space-y-2">
            <li v-for="channel in channels" :key="channel.id" class="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
              <span class="flex-1 truncate text-[0.9rem]">
                <NuxtLink :to="{ path: '/channels', query: { channel: channel.id, tab: channel.archivedAt ? 'archived' : undefined } }" class="font-medium hover:underline">{{ channel.name }}</NuxtLink>
                <span class="text-muted"> · {{ PLATFORM_LABEL[channel.platform] }}</span>
                <span v-if="channel.account" class="text-muted"> · {{ channel.account }}</span>
              </span>
              <span class="badge" :class="channel.mode === 'stub' ? 'bg-hover text-muted' : 'bg-ok/12 text-ok'">
                {{ channel.archivedAt ? 'Đã lưu trữ' : channel.status === 'expired' ? 'Hết hạn' : channel.status === 'disabled' ? 'Đã tắt' : channel.mode === 'stub' ? 'Chạy thử' : 'OAuth' }}
              </span>
              <button class="icon-btn size-7" aria-label="Bỏ kết nối" @click="removeChannel(channel)"><AppIcon name="x" :size="14" /></button>
            </li>
          </ul>

        </div>
      </aside>
  </div>

  <template v-else>
    <section class="card mb-5 p-4 sm:p-5">
      <div class="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0">
          <p class="font-semibold">Video trên Page Facebook</p>
          <p class="text-[0.82rem] text-muted">Đọc trực tiếp bằng Graph API với Page token đã kết nối.</p>
        </div>
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
          <AppSelect v-model="pageChannelId" :options="pageChannelOptions" class="w-full sm:w-52" aria-label="Chọn Page Facebook" />
          <button class="btn w-full sm:w-auto" :disabled="!pageChannelId || pageVideosLoading" @click="loadPageVideos">
            <AppIcon name="rotate-ccw" :size="16" :class="pageVideosLoading ? 'animate-spin' : ''" /> Tải video
          </button>
        </div>
      </div>
      <p v-if="facebookChannels.length === 0" class="text-[0.85rem] text-muted">
        Chưa có kênh Facebook OAuth. Bấm “Kết nối Facebook” ở tab Sẵn sàng đăng.
      </p>
      <p v-else-if="pageVideos.length === 0" class="text-[0.85rem] text-muted">
        Bấm “Tải video” để lấy danh sách video đã đăng trên Page.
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
    </section>

    <section class="card overflow-hidden">
      <p v-if="loading" class="p-6 text-muted">Đang tải…</p>
      <p v-else-if="history.length === 0" class="p-10 text-center text-muted">Chưa đăng video nào.</p>
      <ul v-else class="divide-y divide-line">
        <li v-for="item in history" :key="item.id" class="flex flex-col gap-2 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <span class="badge self-start" :class="statusClass(item.status)">{{ PUBLISH_STATUS_LABEL[item.status] }}</span>
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium">{{ item.productName }}</span>
            <span class="text-[0.82rem] text-muted">
              {{ PLATFORM_LABEL[item.platform] }}
              <template v-if="item.channelId && item.channelName">
                · <NuxtLink :to="{ path: '/metrics', query: { channel: item.channelId } }" class="text-primary hover:underline">{{ item.channelName }}</NuxtLink>
              </template>
              · {{ formatDateTime(item.postedAt ?? item.createdAt) }}
            </span>
            <span v-if="item.error" class="block truncate text-[0.82rem] text-bad">{{ item.error }}</span>
          </span>
          <a v-if="item.url" class="btn btn-sm self-start sm:self-auto" :href="externalUrl(item.url) ?? undefined" target="_blank" rel="noreferrer">
            <AppIcon name="arrow-up-right" :size="14" /> Mở bài đăng
          </a>
        </li>
      </ul>
    </section>
  </template>
</template>
