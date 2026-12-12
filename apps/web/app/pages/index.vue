<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { AI_QUOTA, CURRENT_USER } from '~/data/mock';
import { useReviewStore } from '~/stores/review';
import { useVideoCreateStore } from '~/stores/videoCreate';
import { PLATFORM_LABEL } from '~/types';

definePageMeta({ title: 'Tổng quan' });

const now = new Date();
const route = useRoute();
const router = useRouter();
const channelFilter = useChannelFilter();
const periodOptions = [
  { value: '7', label: '7 ngày qua' },
  { value: '30', label: '30 ngày qua' },
  { value: '90', label: '90 ngày qua' },
];
const period = computed({
  get: () => periodOptions.find(({ value }) => value === route.query.days)?.value ?? '7',
  set: (days: string) => void router.replace({ query: { ...route.query, days } }),
});
const { channels, data: overview, status: channelStatus, refresh: refreshChannels } = useChannelOverview('dashboard-channel-overview', () => Number(period.value));
const activeChannels = computed(() => channels.value.filter((channel) => !channel.archivedAt && (!channelFilter.value || channel.id === channelFilter.value)));
const stats = computed(() => channelStatus.value !== 'success' ? null : channelFilter.value ? activeChannels.value[0] : overview.value?.summary);
const bestHook = computed(() => activeChannels.value.reduce<(typeof activeChannels.value)[number] | null>((best, channel) => {
  if (!channel.topHook?.text) return best;
  return channel.topHook.views > (best?.topHook?.views ?? -1) ? channel : best;
}, null));
const quotaLeft = AI_QUOTA.limit - AI_QUOTA.used;

// Số video chờ duyệt lấy từ store dùng chung để khớp với màn /review.
const reviewStore = useReviewStore();
const videoCreate = useVideoCreateStore();
const { pendingVideos, pendingCount } = storeToRefs(reviewStore);
onMounted(() => {
  void reviewStore.refreshInbox();
});
</script>

<template>
  <PageHeader :eyebrow="formatLongDate(now)" :title="`${getGreetingByHour(now)}, ${CURRENT_USER.name}`">
    <template #title-suffix>
      <AppIcon name="sun" :size="26" class="text-warn" />
    </template>
    <template #actions>
      <button class="btn btn-primary" @click="videoCreate.show()"><AppIcon name="plus" :size="17" /> Tạo video mới</button>
    </template>
  </PageHeader>

  <!-- Banner AI -->
  <section class="card mb-6 flex flex-wrap items-center gap-4 border-primary/20 bg-primary-soft/60 p-5">
    <span class="grid size-11 place-items-center rounded-xl bg-primary text-white"><AppIcon name="sparkles" :size="22" /></span>
    <div class="min-w-0 flex-1">
      <p class="font-semibold">AI đã làm việc trong lúc bạn nghỉ ngơi.</p>
      <p class="text-muted">{{ pendingCount }} video mới đang chờ bạn duyệt — mất khoảng 5 phút để xem hết.</p>
    </div>
    <NuxtLink to="/review" class="btn">Vào hộp thư duyệt <AppIcon name="arrow-right" :size="16" /></NuxtLink>
  </section>

  <!-- Chỉ số -->
  <section class="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <StatCard label="Chờ duyệt" :value="pendingCount" hint="Cần bạn xem" icon="inbox" />
    <StatCard label="Sẵn sàng đăng" :value="stats?.ready ?? '—'" hint="Đã duyệt" icon="circle-check" />
    <StatCard :label="`Video đã đăng · ${period} ngày`" :value="stats?.published ?? '—'" icon="film" />
    <StatCard label="Hạn mức AI hôm nay" :value="`${AI_QUOTA.used}/${AI_QUOTA.limit}`" icon="zap">
      <ProgressBar :value="AI_QUOTA.used" :max="AI_QUOTA.limit" label="Hạn mức AI đã dùng" />
      <div class="mt-2 flex justify-between text-[0.85rem] text-muted">
        <span>Còn {{ quotaLeft }} lượt tạo</span>
        <span>Đặt lại lúc 00:00</span>
      </div>
    </StatCard>
  </section>

  <!-- Hiệu quả các kênh -->
  <section class="mb-8">
    <div class="mb-4 flex items-center justify-between gap-3">
      <h2 class="text-[1.2rem] font-bold">Hiệu quả các kênh</h2>
      <AppSelect v-model="period" :options="periodOptions" class="w-36" aria-label="Khoảng thời gian" />
    </div>
    <div v-if="channelStatus === 'error'" class="card p-5">
      <p role="alert">Không tải được hiệu quả các kênh.</p>
      <button type="button" class="btn mt-3" @click="refreshChannels()">Thử lại</button>
    </div>
    <p v-else-if="channelStatus !== 'success'" class="card p-5 text-muted" role="status">Đang tải hiệu quả các kênh…</p>
    <p v-else-if="!activeChannels.length" class="card p-5 text-muted">
      {{ channelFilter ? 'Kênh đã chọn không có trong danh sách đang hoạt động.' : 'Chưa có kênh đang hoạt động.' }}
      <NuxtLink to="/channels" class="font-medium text-primary hover:underline">Xem các kênh</NuxtLink>
    </p>
    <div v-else class="grid gap-4 lg:grid-cols-3">
      <article v-for="c in activeChannels" :key="c.id" class="card p-5">
        <div class="flex items-center gap-3">
          <ProductThumb :name="c.name" :color="pickAccentColor(c.name)" :size="40" />
          <div class="min-w-0">
            <NuxtLink :to="{ path: '/channels', query: { channel: c.id } }" class="block truncate font-semibold hover:underline">{{ c.name }}</NuxtLink>
            <p class="truncate text-[0.85rem] text-muted">{{ PLATFORM_LABEL[c.platform] }}<template v-if="c.account"> · {{ c.account }}</template></p>
          </div>
        </div>
        <div class="mt-4 flex items-baseline gap-2">
          <span class="text-[1.6rem] font-bold">{{ c.measured ? formatCompact(c.views) : '—' }}</span>
          <span class="text-muted">lượt xem</span>
        </div>
        <p class="mb-3 text-[0.8rem] text-muted">{{ c.measured ? `${c.measured}/${c.published} bài có số liệu` : 'Chưa có số liệu trong khoảng này' }}</p>
        <div class="grid grid-cols-2 gap-3 border-t border-line pt-3 text-[0.9rem]">
          <div>
            <p class="text-muted">Lượt nhấp link</p>
            <p class="font-semibold">{{ c.measured ? formatNumber(c.clicks) : '—' }}</p>
          </div>
          <div>
            <p class="text-muted">Video đã đăng</p>
            <NuxtLink :to="{ path: '/metrics', query: { channel: c.id } }" class="font-semibold text-primary hover:underline">{{ formatNumber(c.published) }}</NuxtLink>
          </div>
          <div>
            <p class="text-muted">Đơn hàng</p>
            <p class="font-semibold">{{ c.measured ? formatNumber(c.orders) : '—' }}</p>
          </div>
          <div>
            <p class="text-muted">Doanh thu</p>
            <p class="font-semibold">{{ c.measured ? formatCurrency(c.revenue) : '—' }}</p>
          </div>
        </div>
      </article>
    </div>
  </section>

  <!-- Chờ duyệt + hook nổi bật -->
  <section class="grid gap-4" :class="bestHook && channelStatus === 'success' ? 'xl:grid-cols-[1fr_380px]' : ''">
    <div class="card overflow-hidden">
      <div class="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 class="text-[1.1rem] font-bold">Đang chờ bạn duyệt</h2>
        <NuxtLink to="/review" class="text-[0.9rem] font-medium text-primary hover:underline">Xem tất cả</NuxtLink>
      </div>
      <ul v-if="pendingVideos.length">
        <li
          v-for="v in pendingVideos.slice(0, 3)"
          :key="v.id"
          class="flex items-center gap-3 border-b border-line px-5 py-3.5 last:border-b-0 hover:bg-hover"
        >
          <ProductThumb :name="v.productName" :color="pickAccentColor(v.productName)" :size="42" />
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium">{{ v.productName }}</p>
            <p v-if="v.channelName" class="truncate text-[0.85rem] text-muted">{{ v.channelName }}</p>
            <p class="truncate text-[0.85rem] text-muted">Cập nhật {{ formatDateTime(v.updatedAt) }}</p>
          </div>
          <StatusBadge :status="v.status" />
          <NuxtLink :to="{ path: '/review', query: { video: v.id } }" class="btn btn-sm">
            Duyệt <AppIcon name="chevron-right" :size="15" />
          </NuxtLink>
        </li>
      </ul>
      <p v-else class="px-5 py-8 text-center text-muted">Không có video nào đang chờ duyệt.</p>
    </div>

    <!-- Thẻ tối: hook nổi bật -->
    <div v-if="channelStatus === 'success' && bestHook?.topHook" class="relative overflow-hidden rounded-(--radius-card) border border-[#46312a] bg-[#2b1f1a] p-6 text-white">
      <div class="pointer-events-none absolute -top-16 -right-16 size-56 rounded-full bg-[radial-gradient(circle,#4a2a22,transparent_70%)]" />
      <p class="eyebrow relative text-[#cbb0a4]">Hook nổi bật trong {{ period }} ngày</p>
      <p class="relative mt-3 text-[1.3rem] leading-snug font-semibold">“{{ bestHook.topHook.text }}”</p>
      <p class="relative mt-2 text-[0.9rem] text-[#cbb0a4]">{{ bestHook.name }}</p>
      <dl class="relative mt-6 grid grid-cols-3 gap-3 border-t border-white/10 pt-4">
        <div>
          <dt class="text-[0.8rem] text-[#cbb0a4]">Lượt xem</dt>
          <dd class="text-[1.15rem] font-bold">{{ formatCompact(bestHook.topHook.views) }}</dd>
        </div>
        <div>
          <dt class="text-[0.8rem] text-[#cbb0a4]">Xem hết</dt>
          <dd class="text-[1.15rem] font-bold">{{ bestHook.topHook.completionRate === null ? '—' : formatPercent(bestHook.topHook.completionRate * 100) }}</dd>
        </div>
        <div>
          <dt class="text-[0.8rem] text-[#cbb0a4]">Lượt nhấp link</dt>
          <dd class="text-[1.15rem] font-bold">{{ formatCompact(bestHook.topHook.clicks) }}</dd>
        </div>
      </dl>
    </div>
  </section>
</template>
