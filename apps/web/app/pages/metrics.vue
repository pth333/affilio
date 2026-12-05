<script setup lang="ts">
// Đo hiệu quả: tổng hợp theo lần đo mới nhất của từng lần đăng + nhập số liệu tay.
import type { MetricSnapshot, MetricsOverview, PublicationMetricItem } from '~/types';
import { PLATFORM_LABEL } from '~/types';

definePageMeta({ title: 'Hiệu quả' });

const route = useRoute();
const router = useRouter();

/** Bộ lọc lấy từ route query (CLAUDE.md) — F5/back-forward vẫn giữ đúng bộ lọc. */
const limit = computed(() => {
  const raw = Number(route.query.limit ?? 50);
  return Number.isFinite(raw) ? Math.min(200, Math.max(5, Math.trunc(raw))) : 50;
});

const overview = ref<MetricsOverview | null>(null);
const loading = ref(false);
const savingId = ref<string | null>(null);

const draft = reactive({ checkpoint: 'manual' as NonNullable<MetricSnapshot['checkpoint']>, views: '', clicks: '', orders: '', revenue: '', publicationId: '' });

async function load(): Promise<void> {
  loading.value = true;
  try {
    overview.value = await metricsApi.overview({ limit: limit.value });
  } finally {
    loading.value = false;
  }
}

watch(limit, () => void load(), { immediate: true });

function setLimit(value: number): void {
  void router.replace({ query: { ...route.query, limit: String(value) } });
}

function pick(item: PublicationMetricItem): void {
  draft.publicationId = item.publicationId;
  draft.checkpoint = 'manual';
  draft.views = String(item.latest?.views ?? '');
  draft.clicks = String(item.latest?.clicks ?? '');
  draft.orders = String(item.latest?.orders ?? '');
  draft.revenue = item.latest?.revenue ? String(item.latest.revenue) : '';
}

async function save(item: PublicationMetricItem): Promise<void> {
  if (!draft.views.trim() || savingId.value) return;
  savingId.value = item.publicationId;
  try {
    await metricsApi.add(item.publicationId, {
      checkpoint: draft.checkpoint,
      views: Number(draft.views) || 0,
      clicks: draft.clicks.trim() ? Number(draft.clicks) : undefined,
      orders: draft.orders.trim() ? Number(draft.orders) : undefined,
      revenue: draft.revenue.trim() ? Number(draft.revenue) : undefined,
    });
    message.success('Đã lưu số liệu hiệu quả.');
    draft.publicationId = '';
    await load();
  } catch {
    // interceptor hiện lỗi
  } finally {
    savingId.value = null;
  }
}

const rows = computed(() => overview.value?.publications ?? []);
const summary = computed(() => overview.value?.summary);
</script>

<template>
  <PageHeader
    title="Hiệu quả"
    description="Views/clicks/orders/revenue theo lần đo mới nhất của từng bài đăng. Số liệu nhập tay (chưa nối API nền tảng)."
  >
    <template #actions>
      <select :value="limit" class="field h-9 w-auto py-0" @change="setLimit(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="value in [10, 25, 50, 100, 200]" :key="value" :value="value">{{ value }} bài gần nhất</option>
      </select>
      <button class="btn" :disabled="loading" @click="load">
        <AppIcon name="rotate-ccw" :size="16" :class="loading ? 'animate-spin' : ''" /> Làm mới
      </button>
    </template>
  </PageHeader>

  <div v-if="summary" class="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
    <div v-for="card in [
      { label: 'Bài đăng', value: summary.publications },
      { label: 'Có số liệu', value: summary.measured },
      { label: 'Views', value: summary.views },
      { label: 'Clicks', value: summary.clicks },
      { label: 'Orders', value: summary.orders },
      { label: 'Doanh thu', value: summary.revenue },
    ]" :key="card.label" class="card p-4">
      <p class="text-[0.78rem] text-muted">{{ card.label }}</p>
      <p class="mt-1 text-[1.3rem] font-bold tabular-nums">{{ card.value.toLocaleString('vi-VN') }}</p>
    </div>
  </div>

  <p v-if="rows.length === 0 && !loading" class="card p-5 text-muted">
    Chưa có bài đăng nào. Vào mục <NuxtLink to="/publishing" class="underline">Đăng tải</NuxtLink> để đăng video đã render xong.
  </p>

  <div v-else class="space-y-3">
    <article v-for="item in rows" :key="item.publicationId" class="card p-4">
      <div class="flex flex-wrap items-center gap-2">
        <span class="badge bg-primary-soft text-primary-strong">{{ PLATFORM_LABEL[item.platform] }}</span>
        <span class="text-[0.85rem] text-muted">{{ item.postedAt ? new Date(item.postedAt).toLocaleString('vi-VN') : 'chưa đăng' }}</span>
        <NuxtLink v-if="item.url" :to="item.url" target="_blank" class="ml-auto text-[0.82rem] underline">Mở bài đăng</NuxtLink>
      </div>
      <p class="mt-1 line-clamp-2 text-[0.9rem]">{{ item.caption ?? '(không có caption)' }}</p>

      <div class="mt-3 grid grid-cols-2 gap-3 text-[0.85rem] sm:grid-cols-5">
        <div><p class="text-muted">Views</p><p class="font-semibold tabular-nums">{{ item.latest?.views ?? '—' }}</p></div>
        <div><p class="text-muted">Clicks</p><p class="font-semibold tabular-nums">{{ item.latest?.clicks ?? '—' }}</p></div>
        <div><p class="text-muted">Orders</p><p class="font-semibold tabular-nums">{{ item.latest?.orders ?? '—' }}</p></div>
        <div><p class="text-muted">Doanh thu</p><p class="font-semibold tabular-nums">{{ item.latest?.revenue ?? '—' }}</p></div>
        <div><p class="text-muted">Đo lúc</p><p class="font-semibold">{{ item.latest ? new Date(item.latest.takenAt).toLocaleString('vi-VN') : '—' }}</p></div>
      </div>

      <div class="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <label class="text-[0.8rem]">
          <span class="mb-1 block text-muted">Mốc</span>
          <select v-model="draft.checkpoint" class="field h-9 py-0">
            <option v-for="checkpoint in ['1h', '24h', '7d', 'manual'] as const" :key="checkpoint" :value="checkpoint">{{ checkpoint }}</option>
          </select>
        </label>
        <label class="text-[0.8rem]"><span class="mb-1 block text-muted">Views</span><input v-model="draft.views" class="field h-9 w-24 py-0 tabular-nums" inputmode="numeric" /></label>
        <label class="text-[0.8rem]"><span class="mb-1 block text-muted">Clicks</span><input v-model="draft.clicks" class="field h-9 w-24 py-0 tabular-nums" inputmode="numeric" /></label>
        <label class="text-[0.8rem]"><span class="mb-1 block text-muted">Orders</span><input v-model="draft.orders" class="field h-9 w-24 py-0 tabular-nums" inputmode="numeric" /></label>
        <label class="text-[0.8rem]"><span class="mb-1 block text-muted">Doanh thu</span><input v-model="draft.revenue" class="field h-9 w-28 py-0 tabular-nums" inputmode="numeric" /></label>
        <button class="btn btn-primary h-9" :disabled="savingId === item.publicationId" @click="save(item)">
          <AppIcon :name="savingId === item.publicationId ? 'rotate-ccw' : 'check'" :size="15" :class="savingId === item.publicationId ? 'animate-spin' : ''" />
          Lưu số liệu
        </button>
      </div>
    </article>
  </div>
</template>
