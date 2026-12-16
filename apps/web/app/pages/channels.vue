<script setup lang="ts">
import { PRODUCT_CATEGORIES } from '~/data/mock';
import { PLATFORM_LABEL, type PublishChannel } from '~/types';

definePageMeta({ title: 'Kênh của tôi' });

const route = useRoute();
const router = useRouter();
const selectedChannel = useChannelFilter();
const page = useRoutePage();
const tab = computed(() => route.query.tab === 'archived' ? 'archived' : 'active');
const { channels, data, status, refresh } = useChannelOverview('my-channel-overview', () => ({
  page: page.value, limit: 12, tab: tab.value, channelId: selectedChannel.value || undefined,
}));
const { products, loading: productsLoading, loaded: productsLoaded, refresh: refreshProducts, ensureLoaded } = useProductLibrary(false);
const { data: productCategories } = useAsyncData('product-categories', () =>
  productApi.getCategories({ silent: true }).then((result) => result.items));

const categories = computed(() => [...new Set([...PRODUCT_CATEGORIES, ...(productCategories.value ?? [])])]);
const connectOpen = ref(false);
const connecting = ref(false);
const editingChannel = ref<PublishChannel | null>(null);
const suggestionId = ref<string | null>(null);
const suggestionChannel = computed(() => channels.value.find((channel) => channel.id === suggestionId.value) ?? null);
const suggestions = computed(() => suggestionChannel.value ? suggestProductsForChannel(suggestionChannel.value, products.value) : []);
watch(suggestionId, (id) => { if (id) ensureLoaded(); });
const busyId = ref<string | null>(null);

function setTab(value: 'active' | 'archived'): void {
  void router.replace({ query: { ...route.query, tab: value === 'archived' ? value : undefined, channel: undefined, page: undefined } });
}

async function refreshChannels(): Promise<void> {
  await Promise.all([refresh(), refreshNuxtData('publish-channels')]);
}

function onChannelConnected(channel: PublishChannel): void {
  connectOpen.value = false;
  setTab(channel.archivedAt ? 'archived' : 'active');
  void refreshChannels();
}

useFacebookConnectionResult((connected) => {
  if (connected) {
    setTab('active');
    void refreshChannels();
  } else {
    connectOpen.value = true;
  }
});

async function toggleArchive(channel: PublishChannel): Promise<void> {
  if (busyId.value) return;
  busyId.value = channel.id;
  const archive = !channel.archivedAt;
  try {
    await channelApi.update(channel.id, { archived: archive });
    if (selectedChannel.value === channel.id) selectedChannel.value = '';
    await refreshChannels();
    message.success(archive ? `Đã lưu trữ kênh “${channel.name}”` : `Đã khôi phục kênh “${channel.name}”`);
  } catch {
    // Interceptor hiển thị lỗi từ API.
  } finally {
    busyId.value = null;
  }
}

function onProfileSaved(): void {
  editingChannel.value = null;
  void refreshChannels();
}

const statusLabel = { connected: 'Đã kết nối', expired: 'Hết hạn', disabled: 'Đã tắt' } as const;
</script>

<template>
  <PageHeader title="Kênh của tôi" description="Quản lý định hướng nội dung và theo dõi video của từng kênh.">
    <template #actions>
      <button type="button" class="btn" :disabled="status === 'pending'" @click="refresh()">
        <AppIcon name="rotate-ccw" :size="16" /> Làm mới
      </button>
      <button type="button" class="btn btn-primary" aria-haspopup="dialog" @click="connectOpen = true">
        <AppIcon name="plus" :size="17" /> Thêm kênh
      </button>
    </template>
  </PageHeader>

  <div class="tabs mb-5" role="tablist" aria-label="Trạng thái lưu trữ">
    <button type="button" role="tab" class="tab" :class="{ 'tab-active': tab === 'active' }" :aria-selected="tab === 'active'" @click="setTab('active')">
      Đang hoạt động <span v-if="data?.counts" class="ml-1 text-muted">{{ data.counts.active }}</span>
    </button>
    <button type="button" role="tab" class="tab" :class="{ 'tab-active': tab === 'archived' }" :aria-selected="tab === 'archived'" @click="setTab('archived')">
      Đã lưu trữ <span v-if="data?.counts" class="ml-1 text-muted">{{ data.counts.archived }}</span>
    </button>
  </div>

  <div v-if="status === 'error'" class="card p-8 text-center">
    <p role="alert">Không tải được dữ liệu kênh.</p>
    <button type="button" class="btn mt-3" @click="refresh()">Thử lại</button>
  </div>
  <p v-else-if="status !== 'success' && !channels.length" class="card p-8 text-center text-muted" role="status">Đang tải kênh…</p>
  <div v-else-if="channels.length" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
    <article v-for="channel in channels" :key="channel.id" class="card flex min-w-0 flex-col p-5">
      <div class="flex items-start gap-3">
        <ProductThumb :name="channel.name" :color="pickAccentColor(channel.name)" :size="46" />
        <div class="min-w-0 flex-1">
          <h2 class="break-words text-[1.05rem] font-semibold">{{ channel.name }}</h2>
          <p class="break-words text-[0.85rem] text-muted">
            {{ PLATFORM_LABEL[channel.platform] }}<template v-if="channel.account"> · {{ channel.account }}</template>
          </p>
        </div>
        <span class="badge shrink-0 bg-hover text-muted">{{ channel.status === 'connected' && channel.mode === 'stub' ? 'Chạy thử' : statusLabel[channel.status] }}</span>
      </div>

      <dl class="mt-4 grid gap-2 rounded-lg bg-surface-2 p-3.5 text-[0.88rem] ring-1 ring-line">
        <div class="grid grid-cols-[7rem_1fr] gap-2"><dt class="text-muted">Ngành hàng</dt><dd class="break-words font-medium">{{ channel.category ?? 'Chưa thiết lập' }}</dd></div>
        <div class="grid grid-cols-[7rem_1fr] gap-2"><dt class="text-muted">Series hiện tại</dt><dd class="break-words font-medium">{{ channel.series ?? 'Chưa thiết lập' }}</dd></div>
        <div class="grid grid-cols-[7rem_1fr] gap-2"><dt class="text-muted">Giọng điệu</dt><dd class="break-words font-medium">{{ channel.tone ?? 'Chưa thiết lập' }}</dd></div>
      </dl>

      <dl class="my-4 grid grid-cols-3 gap-3 text-[0.85rem]">
        <div>
          <dt class="text-muted">Người theo dõi</dt>
          <dd class="font-semibold">{{ channel.followers === null ? 'Chưa có số liệu' : formatNumber(channel.followers) }}</dd>
        </div>
        <div>
          <dt class="text-muted">Chờ duyệt</dt>
          <dd><NuxtLink :to="{ path: '/videos', query: { channel: channel.id, status: 'pending_review' } }" class="font-semibold text-primary hover:underline">{{ formatNumber(channel.pending) }}</NuxtLink></dd>
        </div>
        <div>
          <dt class="text-muted">Đã đăng</dt>
          <dd><NuxtLink :to="{ path: '/publishing', query: { tab: 'metrics', channel: channel.id } }" class="font-semibold text-primary hover:underline">{{ formatNumber(channel.published) }}</NuxtLink></dd>
        </div>
      </dl>

      <p class="mb-4 text-[0.8rem] text-muted">
        {{ channel.lastPostedAt ? `Lần đăng gần nhất · ${formatDateTime(channel.lastPostedAt)}` : 'Chưa có bài đăng' }}
      </p>

      <div class="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line pt-4">
        <button type="button" class="btn btn-sm flex-1 border-primary/25 bg-primary-soft text-primary-strong" @click="suggestionId = channel.id">
          <AppIcon name="sparkles" :size="15" /> Gợi ý sản phẩm
        </button>
        <button type="button" class="icon-btn" title="Chỉnh định hướng" aria-label="Chỉnh định hướng" :disabled="busyId !== null" @click="editingChannel = channel">
          <AppIcon name="sliders-horizontal" :size="17" />
        </button>
        <button type="button" class="icon-btn" :title="channel.archivedAt ? 'Khôi phục' : 'Lưu trữ'" :aria-label="channel.archivedAt ? 'Khôi phục' : 'Lưu trữ'" :disabled="busyId !== null" @click="toggleArchive(channel)">
          <AppIcon :name="channel.archivedAt ? 'rotate-ccw' : 'download'" :size="17" />
        </button>
      </div>
    </article>
  </div>
  <div v-else class="card p-8 text-center text-muted">
    <template v-if="selectedChannel">
      <p>Kênh đã chọn không có trong mục này.</p>
      <button type="button" class="btn mt-3" @click="selectedChannel = ''">Hiện tất cả kênh</button>
    </template>
    <p v-else>{{ tab === 'archived' ? 'Chưa có kênh nào được lưu trữ.' : 'Chưa có kênh đang hoạt động.' }}</p>
  </div>

  <AppDrawer :open="connectOpen" :busy="connecting" title="Kết nối kênh" @close="connectOpen = false">
    <ChannelConnectForm v-model:busy="connecting" return-to="/channels" manual-open @connected="onChannelConnected" />
  </AppDrawer>
  <AppPagination class="mt-4" :pagination="data?.pagination" :disabled="status !== 'success'" @change="page = $event" />
  <ChannelProfileDialog v-if="editingChannel" :channel="editingChannel" :categories="categories" @close="editingChannel = null" @saved="onProfileSaved" />
  <ProductSuggestionDrawer :channel="suggestionChannel" :suggestions="suggestions" :loading="productsLoading" :loaded="productsLoaded"
    @retry="refreshProducts" @edit="editingChannel = suggestionChannel; suggestionId = null" @close="suggestionId = null" />
</template>
