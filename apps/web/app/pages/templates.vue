<script setup lang="ts">
// Màn Định dạng & mẫu: danh sách template thật từ API (hệ thống + của workspace), lọc theo tab trên URL,
// tạo định dạng riêng và dùng một định dạng để giao AI viết kịch bản.
import type { TemplateItem } from '~/api/template';

definePageMeta({ title: 'Định dạng & mẫu' });

const TABS = [
  { key: 'all', label: 'Tất cả mẫu' },
  { key: 'system', label: 'Mẫu hệ thống' },
  { key: 'mine', label: 'Mẫu của tôi' },
] as const;
type TemplateTab = (typeof TABS)[number]['key'];

const route = useRoute();
const router = useRouter();

/** Tab hợp lệ từ URL (?tab=system|mine); thiếu hoặc lạ → xem tất cả. */
function parseTab(value: unknown): TemplateTab {
  const text = Array.isArray(value) ? value[0] : value;
  return text === 'system' || text === 'mine' ? text : 'all';
}

const tab = ref<TemplateTab>(parseTab(route.query.tab));
const templates = ref<TemplateItem[]>([]);
const loading = ref(false);
const showCreate = ref(false);
const showAi = ref(false);
/** Định dạng đang chọn để AI viết kịch bản (mở popup với mẫu này). */
const aiTemplateId = ref('');

const visible = computed(() =>
  templates.value.filter((item) => tab.value === 'all' || (tab.value === 'system' ? item.system : !item.system)),
);

async function loadTemplates(): Promise<void> {
  loading.value = true;
  try {
    const { items } = await templateApi.getTemplates();
    templates.value = items;
  } catch {
    // interceptor đã hiện thông báo lỗi
  } finally {
    loading.value = false;
  }
}

/** Đổi tab chỉ ghi lên URL; watch bên dưới là nơi duy nhất áp lại bộ lọc. */
function selectTab(key: TemplateTab): void {
  const query = { ...route.query };
  if (key === 'all') delete query.tab;
  else query.tab = key;
  void router.replace({ query });
}

watch(
  () => route.query.tab,
  (value) => {
    tab.value = parseTab(value);
  },
);

/** Tạo xong: tải lại danh sách và chuyển sang tab "Mẫu của tôi" để thấy ngay bản vừa tạo. */
function handleCreated(): void {
  void loadTemplates();
  if (tab.value !== 'mine') selectTab('mine');
}

/** Dùng định dạng này để AI viết kịch bản cho sản phẩm (popup chọn sẵn mẫu). */
function useTemplate(item: TemplateItem): void {
  aiTemplateId.value = item.id;
  showAi.value = true;
}

onMounted(() => void loadTemplates());
</script>

<template>
  <PageHeader
    title="Định dạng & mẫu"
    description="Khung kịch bản đã được kiểm chứng. Chọn một định dạng, AI sẽ viết theo cấu trúc đó."
  >
    <template #actions>
      <button class="btn" :disabled="loading" @click="loadTemplates()">
        <AppIcon name="rotate-ccw" :size="16" :class="loading ? 'animate-spin' : ''" /> Làm mới
      </button>
      <button class="btn btn-primary" @click="showCreate = true">
        <AppIcon name="plus" :size="16" /> Tạo mẫu
      </button>
    </template>
  </PageHeader>

  <div class="tabs mb-5" role="tablist">
    <button
      v-for="item in TABS"
      :key="item.key"
      role="tab"
      class="tab"
      :class="{ 'tab-active': tab === item.key }"
      :aria-selected="tab === item.key"
      @click="selectTab(item.key)"
    >
      {{ item.label }}
    </button>
  </div>

  <p v-if="loading && templates.length === 0" class="card p-8 text-center text-muted">
    <AppIcon name="rotate-ccw" :size="16" class="mr-2 inline animate-spin" /> Đang tải định dạng…
  </p>
  <p v-else-if="visible.length === 0" class="card p-8 text-center text-muted">
    <template v-if="tab === 'mine'">
      Bạn chưa tạo định dạng nào — bấm “Tạo mẫu” để bắt đầu từ khung cảnh có sẵn.
    </template>
    <template v-else>Chưa có định dạng nào để hiển thị.</template>
  </p>

  <div v-else class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
    <article v-for="item in visible" :key="`${item.id}@${item.version}`" class="card flex flex-col overflow-hidden">
      <div
        class="grid h-28 place-items-center"
        :style="{ background: `linear-gradient(135deg, ${pickAccentColor(item.name)}26, ${pickAccentColor(item.name)}59)` }"
      >
        <span class="text-[2rem] font-extrabold tracking-[-0.04em]" :style="{ color: pickAccentColor(item.name) }">
          {{ getInitials(item.name, 2) }}
        </span>
      </div>
      <div class="flex flex-1 flex-col p-5">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="font-semibold">{{ item.name }}</h3>
          <span
            class="badge"
            :class="item.system ? 'bg-hover text-muted' : 'bg-primary-soft text-primary-strong'"
          >
            {{ item.system ? 'Hệ thống' : 'Của tôi' }}
          </span>
          <span class="badge bg-hover text-muted">v{{ item.version }}</span>
        </div>
        <p class="mt-1 line-clamp-2 text-[0.9rem] text-muted">{{ item.content.tone }}</p>
        <p class="mt-3 text-[0.85rem]">
          <span v-for="(scene, index) in item.content.scenes" :key="index">
            <span class="font-medium">{{ SCENE_ROLE_LABEL[scene.role] ?? scene.role }}</span>
            <span v-if="index < item.content.scenes.length - 1" class="mx-1 text-muted">→</span>
          </span>
        </p>
        <dl class="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3 text-[0.88rem]">
          <div>
            <dt class="text-muted">Số cảnh</dt>
            <dd class="font-semibold">{{ item.content.scenes.length }}</dd>
          </div>
          <div>
            <dt class="text-muted">Câu tối đa/cảnh</dt>
            <dd class="font-semibold">{{ item.content.maxSentencesPerScene }}</dd>
          </div>
          <div>
            <dt class="text-muted">Giọng đọc</dt>
            <dd class="font-semibold">{{ templateVoiceLabel(item.content.voice.name) }}</dd>
          </div>
          <div>
            <dt class="text-muted">Hiệu ứng</dt>
            <dd class="font-semibold">
              {{ MOTION_LABEL[item.content.motion ?? ''] ?? item.content.motion ?? '—' }}
            </dd>
          </div>
        </dl>
        <button class="btn btn-sm mt-4 w-full" @click="useTemplate(item)">Dùng định dạng này</button>
      </div>
    </article>
  </div>

  <CreateTemplateDialog :open="showCreate" @close="showCreate = false" @created="handleCreated" />
  <AiScriptDialog :open="showAi" :template-id="aiTemplateId" @close="showAi = false" />
</template>
