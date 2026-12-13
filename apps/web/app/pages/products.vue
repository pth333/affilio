<script setup lang="ts">
// Thư viện sản phẩm: dữ liệu từ API /products; tìm/lọc ghi lên URL, sửa và lưu trữ ngay trên bảng.
// Bảng dùng UTable (Nuxt UI) với giao diện chung TABLE_UI.
import type { TableColumn } from '@nuxt/ui';
import { localProductClipCount, toLibraryProduct, useProductLibrary } from '~/composables/useProductLibrary';
import type { LibraryProduct } from '~/types';

definePageMeta({ title: 'Sản phẩm' });

const route = useRoute();
const router = useRouter();
const { refresh: refreshLibrary, loaded: libraryLoaded } = useProductLibrary(false);
const page = useRoutePage();
const queryKeyword = computed(() => queryText(route.query.q).trim().slice(0, 200));
const queryCategory = computed(() => queryText(route.query.category).slice(0, 100));
const { items: products, pagination, loading, failed, refresh } = useServerPage(page, async (page, silent) => {
  const result = await productApi.getProducts({
    page, limit: 20, q: queryKeyword.value || undefined, category: queryCategory.value || undefined,
  }, { silent });
  return { ...result, items: result.items.map(toLibraryProduct) };
}, [queryKeyword, queryCategory]);
const { data: categories, refresh: refreshCategories } = useAsyncData('product-categories', () =>
  productApi.getCategories({ silent: true }).then((result) => result.items));

const keyword = ref(queryText(route.query.q));
const category = ref(queryText(route.query.category));
const showCreateDialog = ref(false);
const showScriptDialog = ref(false);
const editing = ref<LibraryProduct | null>(null);
const archivingId = ref('');

const columns: TableColumn<LibraryProduct>[] = [
  { accessorKey: 'name', header: 'Sản phẩm' },
  { accessorKey: 'category', header: 'Danh mục', meta: { class: { td: 'text-muted' } } },
  { accessorKey: 'price', header: 'Giá', meta: { class: { td: 'font-medium tabular-nums' } } },
  { id: 'affiliateUrl', header: 'Link affiliate' },
  { id: 'clips', header: 'Clip của tôi', meta: { class: { th: 'w-36', td: 'w-36' } } },
  { accessorKey: 'aiScriptStatus', header: 'Trạng thái kịch bản', meta: { class: { th: 'w-44', td: 'w-44' } } },
  { id: 'actions', header: '', meta: { class: { th: 'w-24', td: 'w-24' } } },
];

const categoryOptions = computed(() => [
  { value: '', label: 'Tất cả danh mục' },
  ...[...new Set([...(categories.value ?? []), ...(category.value ? [category.value] : [])])]
    .map((item) => ({ value: item, label: item })),
]);
const clipTotal = computed(localProductClipCount);

/** Đọc một giá trị query dạng chuỗi (bỏ qua mảng/null). */
function queryText(value: unknown): string {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' ? text : '';
}

/** Ghi bộ lọc lên URL; watch bên dưới là nơi duy nhất áp lại khi back/forward hoặc mở link. */
function syncFilters(): void {
  const query = { ...route.query };
  const text = keyword.value.trim();
  if (text === queryKeyword.value && category.value === queryCategory.value) return;
  delete query.page;
  if (text) query.q = text;
  else delete query.q;
  if (category.value) query.category = category.value;
  else delete query.category;
  void router.replace({ query });
}

// Gõ tìm kiếm: chờ người dùng dừng tay mới ghi URL để không nhảy lịch sử liên tục.
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(keyword, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(syncFilters, 300);
});
watch(category, () => syncFilters());

watch(
  () => [route.query.q, route.query.category] as const,
  ([keywordQuery, categoryQuery]) => {
    keyword.value = queryText(keywordQuery);
    category.value = queryText(categoryQuery);
  },
);

async function copyAffiliateLink(product: Pick<LibraryProduct, 'affiliateUrl'>): Promise<void> {
  if (await copyToClipboard(product.affiliateUrl)) message.success('Đã sao chép vào bộ nhớ tạm');
  else message.error('Trình duyệt chưa cho phép sao chép. Hãy sao chép thủ công.');
}

/** Lưu trữ mềm: sản phẩm biến khỏi thư viện, kịch bản/video cũ vẫn giữ liên kết. */
async function archiveProduct(product: LibraryProduct): Promise<void> {
  if (archivingId.value) return;
  const confirmed = await askConfirm({
    title: 'Lưu trữ sản phẩm',
    message: `“${product.name}” sẽ ẩn khỏi thư viện nhưng kịch bản/video cũ vẫn giữ.`,
    confirmLabel: 'Lưu trữ',
    tone: 'bad',
  });
  if (!confirmed) return;
  archivingId.value = product.id;
  try {
    await productApi.archiveProduct(product.id);
    message.success(`Đã lưu trữ “${product.name}”.`);
    await refreshProducts();
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    archivingId.value = '';
  }
}

/** Sản phẩm mới luôn nằm đầu thư viện: bỏ lọc để người dùng thấy ngay. */
function handleProductCreated(): void {
  void refreshCategories();
  if (queryKeyword.value || queryCategory.value || page.value !== 1) {
    void router.replace({ query: { ...route.query, q: undefined, category: undefined, page: undefined } });
  } else void refresh();
}

async function refreshProducts(): Promise<void> {
  await Promise.all([refresh(), refreshCategories(), libraryLoaded.value ? refreshLibrary({ silent: true }) : undefined]);
}

function handleScriptsCreated(): void {
  showScriptDialog.value = false;
  void refresh();
}

let scriptStatusTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  scriptStatusTimer = setInterval(() => {
    if (!loading.value && products.value.some((product) => product.aiScriptStatus === 'writing')) {
      void refresh(true);
    }
  }, 5000);
});
onBeforeUnmount(() => {
  clearInterval(scriptStatusTimer);
  clearTimeout(searchTimer);
});
</script>

<template>
  <PageHeader title="Thư viện sản phẩm" description="Sản phẩm bạn muốn quảng bá. AI dùng thông tin ở đây để viết kịch bản.">
    <template #actions>
      <button class="btn" :disabled="loading" @click="refreshProducts()">
        <AppIcon name="rotate-ccw" :size="16" :class="loading ? 'animate-spin' : ''" /> Làm mới
      </button>
      <button class="btn" @click="showScriptDialog = true">
        <AppIcon name="sparkles" :size="17" /> Tạo kịch bản
      </button>
      <button class="btn btn-primary" @click="showCreateDialog = true">
        <AppIcon name="plus" :size="17" /> Tạo sản phẩm
      </button>
    </template>
  </PageHeader>

  <section class="card overflow-hidden">
    <div class="flex flex-wrap items-center gap-2 border-b border-line px-5 py-4">
      <div class="relative min-w-60 flex-1">
        <AppIcon name="search" :size="17" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input v-model="keyword" class="field w-full pl-9" type="search" maxlength="200" placeholder="Tìm theo tên sản phẩm, thương hiệu…" />
      </div>
      <AppSelect v-model="category" :options="categoryOptions" class="min-w-[170px]" aria-label="Lọc danh mục" />
    </div>

    <p v-if="failed" class="p-4 text-bad" role="alert">
      Không tải được sản phẩm. <button class="btn btn-sm ml-2" @click="refresh()">Thử lại</button>
    </p>
    <UTable
      v-else
      :data="products"
      :columns="columns"
      :ui="{ ...TABLE_UI, base: 'w-full min-w-[980px] border-collapse' }"
      :loading="loading && products.length === 0"
      :meta="{ class: { tr: 'hover:bg-hover' } }"
    >
      <template #name-cell="{ row }">
        <div class="flex items-center gap-3">
          <ProductThumb :name="row.original.name" :color="row.original.color" :image-url="row.original.imageUrl ?? null" :size="44" />
          <div class="min-w-0">
            <p class="font-medium">{{ row.original.name }}</p>
            <p class="text-[0.85rem] text-muted">{{ row.original.brand }}</p>
          </div>
        </div>
      </template>

      <template #price-cell="{ row }">
        {{ formatCurrency(row.original.price) }}
      </template>

      <template #affiliateUrl-cell="{ row }">
        <button class="inline-flex items-center gap-1.5 font-medium text-primary hover:underline" @click="copyAffiliateLink(row.original)">
          <AppIcon name="link" :size="15" /> Sao chép link
        </button>
      </template>

      <template #clips-cell="{ row }">
        <span v-if="(row.original.clips?.length ?? 0) > 0" class="badge bg-ok-soft text-ok">
          <AppIcon name="film" :size="13" /> {{ row.original.clips?.length }} clip
        </span>
        <span v-else-if="row.original.hasClip" class="badge bg-ok-soft text-ok">
          <AppIcon name="check" :size="13" /> Đã có clip
        </span>
        <span v-else class="badge bg-hover text-muted">Chưa có</span>
      </template>

      <template #aiScriptStatus-cell="{ row }">
        <span v-if="row.original.aiScriptStatus === 'writing'" class="badge bg-primary-soft text-primary" role="status">
          <AppIcon name="rotate-ccw" :size="13" class="motion-safe:animate-spin" /> Đang tạo kịch bản
        </span>
        <span v-else-if="row.original.aiScriptStatus === 'ready'" class="badge bg-ok-soft text-ok">Sẵn sàng</span>
        <span v-else-if="row.original.aiScriptStatus === 'failed'" class="badge bg-bad-soft text-bad">Tạo thất bại</span>
        <span v-else class="text-muted">Chưa tạo bằng AI</span>
      </template>

      <template #actions-header><span class="sr-only">Thao tác</span></template>
      <template #actions-cell="{ row }">
        <div class="flex items-center justify-end gap-1">
          <button class="icon-btn size-8" :aria-label="`Sửa ${row.original.name}`" title="Sửa sản phẩm" @click="editing = row.original">
            <AppIcon name="pencil" :size="16" />
          </button>
          <button
            class="icon-btn size-8 text-muted hover:text-bad"
            :disabled="archivingId === row.original.id"
            :aria-label="`Lưu trữ ${row.original.name}`"
            title="Lưu trữ sản phẩm"
            @click="archiveProduct(row.original)"
          >
            <AppIcon :name="archivingId === row.original.id ? 'rotate-ccw' : 'trash-2'" :size="16" :class="archivingId === row.original.id ? 'animate-spin' : ''" />
          </button>
        </div>
      </template>

      <template #loading>
        <span class="inline-flex items-center gap-2 text-muted">
          <AppIcon name="rotate-ccw" :size="16" class="animate-spin" /> Đang tải sản phẩm…
        </span>
      </template>

      <template #empty>
        <div class="flex flex-col items-center gap-3 text-center">
          <span class="grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary">
            <AppIcon name="package" :size="26" />
          </span>
          <div>
            <p class="font-semibold text-fg">Không tìm thấy sản phẩm phù hợp</p>
            <p class="mt-1 text-[0.9rem] text-muted">Thử từ khoá khác hoặc thêm sản phẩm mới vào thư viện.</p>
          </div>
          <button class="btn btn-primary btn-sm" @click="showCreateDialog = true">
            <AppIcon name="plus" :size="15" /> Tạo sản phẩm
          </button>
        </div>
      </template>
    </UTable>
    <AppPagination :pagination="pagination" :disabled="loading || failed" @change="page = $event" />
  </section>

  <p class="mt-5 flex items-start gap-2 rounded-lg bg-primary-soft/60 p-4 text-[0.92rem]">
    <AppIcon name="info" :size="18" class="mt-0.5 text-primary" />
    <span>
      <strong>Clip thật tạo nên sự khác biệt.</strong> Video có cảnh quay thật của bạn thường có tỉ lệ xem hết cao hơn video chỉ dùng ảnh.
      <span v-if="clipTotal > 0" class="text-muted"> Thư viện đang có {{ clipTotal }} clip.</span>
    </span>
  </p>

  <AiScriptDialog :open="showScriptDialog" @close="showScriptDialog = false" @created="handleScriptsCreated" />
  <CreateProductDialog :open="showCreateDialog" @close="showCreateDialog = false" @created="handleProductCreated" />
  <EditProductDialog
    :open="Boolean(editing)"
    :product="editing"
    @close="editing = null"
    @saved="refreshProducts()"
  />
</template>
