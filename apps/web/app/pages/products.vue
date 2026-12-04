<script setup lang="ts">
// Thư viện sản phẩm thật từ API: tạo/sửa/lưu trữ, quản lý ảnh chính, tìm/lọc theo URL.
// Bảng dùng UTable (Nuxt UI) với giao diện chung TABLE_UI.
import type { TableColumn } from '@nuxt/ui';
import type { LibraryProductRow } from '~/composables/useProductLibrary';

definePageMeta({ title: 'Sản phẩm' });

const route = useRoute();
const router = useRouter();
const { products, loading, ensureLoaded, archiveProduct } = useProductLibrary();

/** Đọc query param dạng chuỗi; mảng/undefined trả rỗng. */
function queryText(value: unknown): string {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' ? text : '';
}

const keyword = ref(queryText(route.query.q));
const category = ref(queryText(route.query.category));
const showCreateDialog = ref(false);
const editingProduct = ref<LibraryProductRow | null>(null);
const deletingProduct = ref<LibraryProductRow | null>(null);
const deleteBusy = ref(false);

const columns: TableColumn<LibraryProductRow>[] = [
  { accessorKey: 'name', header: 'Sản phẩm' },
  { accessorKey: 'category', header: 'Danh mục', meta: { class: { th: 'w-36', td: 'w-36 text-muted' } } },
  { id: 'affiliateUrl', header: 'Link affiliate' },
  { id: 'images', header: 'Ảnh', meta: { class: { th: 'w-28', td: 'w-28' } } },
  { id: 'actions', header: '', meta: { class: { th: 'w-24', td: 'w-24 text-right' } } },
];

const categories = computed(() => [...new Set(products.value.map((product) => product.category))].sort());
const filtered = computed(() => {
  const query = keyword.value.trim().toLowerCase();
  return products.value.filter(
    (product) =>
      (!category.value || product.category === category.value) &&
      (!query || `${product.name} ${product.description ?? ''} ${product.category}`.toLowerCase().includes(query)),
  );
});

async function copyAffiliateLink(product: Pick<LibraryProductRow, 'affiliateUrl'>): Promise<void> {
  if (await copyToClipboard(product.affiliateUrl)) message.success('Đã sao chép vào bộ nhớ tạm');
  else message.error('Trình duyệt chưa cho phép sao chép. Hãy sao chép thủ công.');
}

/** Bộ lọc là nguồn trong URL để mở lại/back-forward vẫn đúng. */
watch([keyword, category], () => {
  const query = { ...route.query };
  const q = keyword.value.trim();
  if (q) query.q = q;
  else delete query.q;
  if (category.value) query.category = category.value;
  else delete query.category;
  if (query.q === route.query.q && query.category === route.query.category) return;
  void router.replace({ query });
});

watch(
  () => [route.query.q, route.query.category] as const,
  ([q, value]) => {
    const nextKeyword = queryText(q);
    const nextCategory = queryText(value);
    if (keyword.value !== nextKeyword) keyword.value = nextKeyword;
    if (category.value !== nextCategory) category.value = nextCategory;
  },
);

/** Sản phẩm mới luôn nằm đầu thư viện: bỏ lọc để người dùng thấy ngay. */
function handleProductCreated(): void {
  keyword.value = '';
  category.value = '';
}

function handleProductUpdated(): void {
  editingProduct.value = null;
}

async function confirmArchive(): Promise<void> {
  const product = deletingProduct.value;
  if (!product || deleteBusy.value) return;
  deleteBusy.value = true;
  try {
    await archiveProduct(product.id);
    message.success(`Đã lưu trữ “${product.name}”.`);
    deletingProduct.value = null;
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    deleteBusy.value = false;
  }
}

onMounted(() => void ensureLoaded());
</script>

<template>
  <PageHeader title="Thư viện sản phẩm" description="Sản phẩm bạn muốn quảng bá. AI dùng thông tin ở đây để viết kịch bản.">
    <template #actions>
      <button class="btn btn-primary" @click="showCreateDialog = true">
        <AppIcon name="plus" :size="17" /> Tạo sản phẩm
      </button>
    </template>
  </PageHeader>

  <section class="card overflow-hidden">
    <div class="flex flex-wrap items-center gap-2 border-b border-line px-5 py-4">
      <div class="relative min-w-60 flex-1">
        <AppIcon name="search" :size="17" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input v-model="keyword" class="field w-full pl-9" type="search" placeholder="Tìm theo tên, mô tả, danh mục…" />
      </div>
      <select v-model="category" class="field" aria-label="Lọc danh mục">
        <option value="">Tất cả danh mục</option>
        <option v-for="item in categories" :key="item" :value="item">{{ item }}</option>
      </select>
      <span class="text-[0.82rem] text-muted">
        {{ loading ? 'Đang tải…' : `${filtered.length} sản phẩm` }}
      </span>
    </div>

    <UTable
      :data="filtered"
      :columns="columns"
      :loading="loading"
      :ui="{ ...TABLE_UI, base: 'w-full min-w-[760px] border-collapse' }"
      :meta="{ class: { tr: 'hover:bg-hover' } }"
    >
      <template #name-cell="{ row }">
        <div class="flex items-center gap-3">
          <ProductThumb :name="row.original.name" :color="row.original.color" :image-url="row.original.imageUrl ?? null" :size="44" />
          <div class="min-w-0">
            <p class="font-medium">{{ row.original.name }}</p>
            <p v-if="row.original.description" class="line-clamp-1 text-[0.82rem] text-muted">{{ row.original.description }}</p>
            <p v-else class="text-[0.82rem] text-muted">{{ row.original.brand }}</p>
          </div>
        </div>
      </template>

      <template #affiliateUrl-cell="{ row }">
        <button class="inline-flex items-center gap-1.5 font-medium text-primary hover:underline" @click="copyAffiliateLink(row.original)">
          <AppIcon name="link" :size="15" /> Sao chép link
        </button>
      </template>

      <template #images-cell="{ row }">
        <span v-if="row.original.imageCount > 0" class="badge bg-ok-soft text-ok">
          <AppIcon name="image" :size="13" /> {{ row.original.imageCount }} ảnh
        </span>
        <span v-else class="badge bg-hover text-muted">Chưa có</span>
      </template>

      <template #actions-header><span class="sr-only">Thao tác</span></template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
          <button class="icon-btn" :aria-label="`Sửa ${row.original.name}`" @click="editingProduct = row.original">
            <AppIcon name="pencil" :size="16" />
          </button>
          <button
            class="icon-btn text-muted hover:text-bad"
            :aria-label="`Lưu trữ ${row.original.name}`"
            @click="deletingProduct = row.original"
          >
            <AppIcon name="trash-2" :size="16" />
          </button>
        </div>
      </template>

      <template #empty>
        <div class="flex flex-col items-center gap-3 text-center">
          <span class="grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary">
            <AppIcon name="package" :size="26" />
          </span>
          <div>
            <p class="font-semibold text-fg">{{ loading ? 'Đang tải sản phẩm…' : 'Không tìm thấy sản phẩm phù hợp' }}</p>
            <p class="mt-1 text-[0.9rem] text-muted">
              {{ loading ? 'Vui lòng chờ trong giây lát.' : 'Thử từ khoá khác hoặc thêm sản phẩm mới vào thư viện.' }}
            </p>
          </div>
          <button v-if="!loading" class="btn btn-primary btn-sm" @click="showCreateDialog = true">
            <AppIcon name="plus" :size="15" /> Tạo sản phẩm
          </button>
        </div>
      </template>
    </UTable>
  </section>

  <p class="mt-5 flex items-start gap-2 rounded-lg bg-primary-soft/60 p-4 text-[0.92rem]">
    <AppIcon name="info" :size="18" class="mt-0.5 text-primary" />
    <span>Ảnh sản phẩm và mô tả càng rõ, AI càng viết kịch bản sát sản phẩm và đúng luật kiểm duyệt.</span>
  </p>

  <CreateProductDialog :open="showCreateDialog" @close="showCreateDialog = false" @created="handleProductCreated" />
  <EditProductDialog
    :open="editingProduct !== null"
    :product="editingProduct"
    @close="editingProduct = null"
    @updated="handleProductUpdated"
  />

  <AppModal
    :open="deletingProduct !== null"
    :title="`Lưu trữ “${deletingProduct?.name ?? ''}”?`"
    description="Sản phẩm sẽ bị ẩn khỏi thư viện; dữ liệu và ảnh vẫn được giữ lại."
    :width="460"
    :busy="deleteBusy"
    @close="deletingProduct = null"
  >
    <p class="text-[0.92rem] leading-relaxed text-fg/90">
      Bạn có thể tạo lại sản phẩm mới nếu cần. Các kịch bản/video cũ vẫn giữ liên kết tới sản phẩm này.
    </p>
    <template #footer>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn" :disabled="deleteBusy" @click="deletingProduct = null">Huỷ</button>
        <button type="button" class="btn btn-bad" :disabled="deleteBusy" @click="confirmArchive">
          <AppIcon :name="deleteBusy ? 'rotate-ccw' : 'trash-2'" :size="16" :class="deleteBusy ? 'animate-spin' : ''" />
          {{ deleteBusy ? 'Đang lưu trữ…' : 'Lưu trữ' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
