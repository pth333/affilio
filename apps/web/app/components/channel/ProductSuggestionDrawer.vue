<script setup lang="ts">
import { useVideoCreateStore } from '~/stores/videoCreate';
import type { ProductSuggestion, PublishChannel } from '~/types';

const props = defineProps<{ channel: PublishChannel | null; suggestions: ProductSuggestion[]; loading: boolean; loaded: boolean }>();
const emit = defineEmits<{ close: []; edit: []; retry: [] }>();
const videoCreate = useVideoCreateStore();

const maxPrice = computed(() => parseMaxPrice(props.channel?.series ?? ''));

function createVideo(suggestion: ProductSuggestion): void {
  if (!props.channel || props.channel.archivedAt) return;
  videoCreate.show({ channelId: props.channel.id, productId: suggestion.product.id });
  emit('close');
}

async function copySuggestedLink(suggestion: ProductSuggestion): Promise<void> {
  if (await copyToClipboard(suggestion.product.affiliateUrl)) message.success('Đã sao chép link affiliate');
  else message.error('Trình duyệt chưa cho phép sao chép. Hãy sao chép thủ công.');
}
</script>

<template>
  <AppDrawer :open="Boolean(channel)" :title="channel ? `Gợi ý sản phẩm cho ${channel.name}` : 'Gợi ý sản phẩm'" @close="emit('close')">
    <template #heading>
      <template v-if="channel">
        <ProductThumb :name="channel.name" :color="pickAccentColor(channel.name)" :size="44" />
        <div class="min-w-0 flex-1">
          <p class="eyebrow flex items-center gap-1.5 text-primary"><AppIcon name="sparkles" :size="13" /> Gợi ý sản phẩm</p>
          <h2 class="truncate text-[1.2rem] font-bold tracking-[-0.01em]">{{ channel.name }}</h2>
        </div>
      </template>
    </template>

    <template #header-details>
      <div v-if="channel?.category" class="mt-4 flex flex-wrap gap-1.5">
        <span class="badge bg-primary-chip text-primary-chip-fg"><AppIcon name="layers" :size="12" /> {{ channel.category }}</span>
        <span v-if="maxPrice !== null" class="badge bg-primary-chip text-primary-chip-fg">
          <AppIcon name="trending-up" :size="12" /> ≤ {{ formatCurrency(maxPrice) }}
        </span>
        <span class="badge bg-primary-chip text-primary-chip-fg"><AppIcon name="film" :size="12" /> Ưu tiên có clip</span>
      </div>
    </template>

    <template v-if="channel">
      <div v-if="!channel.category" class="pt-6 text-center">
        <p class="text-muted">Thiết lập ngành hàng của kênh để xem gợi ý.</p>
        <button type="button" class="btn mt-3" @click="emit('edit')">Chỉnh định hướng</button>
      </div>
      <p v-else-if="loading && !loaded" class="pt-6 text-center text-muted" role="status">Đang tải sản phẩm…</p>
      <div v-else-if="!loaded" class="pt-6 text-center">
        <p role="alert">Không tải được thư viện sản phẩm.</p>
        <button type="button" class="btn mt-3" @click="emit('retry')">Thử lại</button>
      </div>
      <template v-else-if="suggestions.length">
        <p class="mb-3 text-[0.9rem] text-muted">
          <strong class="text-fg">{{ suggestions.length }}</strong> sản phẩm phù hợp · xếp theo điểm
        </p>
        <ul class="space-y-3">
          <li
            v-for="(s, index) in suggestions"
            :key="s.product.id"
            class="rounded-xl border border-line p-4 transition-colors hover:border-primary/40"
            :class="index === 0 ? 'bg-primary-soft/40' : 'bg-surface'"
          >
            <div class="flex items-start gap-3">
              <ProductThumb :name="s.product.name" :color="s.product.color" :image-url="s.product.imageUrl" :size="44" />
              <div class="min-w-0 flex-1">
                <p class="font-semibold leading-snug">{{ s.product.name }}</p>
                <p class="mt-0.5 text-[0.85rem] text-muted">
                  {{ s.product.brand }} · <span class="font-medium text-fg">{{ formatCurrency(s.product.price) }}</span>
                </p>
              </div>
              <ScoreBadge :score="s.score" />
            </div>

            <ProgressBar class="mt-3" :value="s.score" :label="`Độ phù hợp ${s.score}%`" />

            <div class="mt-3 flex flex-wrap gap-1.5">
              <span
                v-for="r in s.reasons"
                :key="r.label"
                class="badge text-[0.75rem]"
                :class="r.matched ? 'bg-ok-soft text-ok' : 'bg-warn-soft text-warn'"
              >
                <AppIcon :name="r.matched ? 'check' : 'triangle-alert'" :size="12" /> {{ r.label }}
              </span>
            </div>

            <div class="mt-4 flex gap-2">
              <button class="btn btn-sm flex-1" @click="copySuggestedLink(s)"><AppIcon name="link" :size="15" /> Sao chép link</button>
              <button v-if="!channel.archivedAt" class="btn btn-sm btn-primary flex-1" @click="createVideo(s)">
                <AppIcon name="sparkles" :size="15" /> Tạo video
              </button>
            </div>
          </li>
        </ul>
      </template>

      <div v-else class="flex h-full flex-col items-center justify-center px-4 text-center">
        <span class="mb-4 grid size-14 place-items-center rounded-2xl bg-hover text-muted"><AppIcon name="package" :size="26" /></span>
        <p class="font-semibold">Chưa có sản phẩm phù hợp</p>
        <p class="mt-1 text-[0.9rem] text-muted">Thư viện chưa có sản phẩm thuộc ngành “{{ channel.category }}”.</p>
        <NuxtLink to="/products" class="btn btn-sm mt-5" @click="emit('close')"><AppIcon name="plus" :size="15" /> Thêm sản phẩm</NuxtLink>
      </div>
    </template>

    <template #footer>
      Điểm dựa trên ngành hàng, mức giá của series và clip có sẵn.
    </template>
  </AppDrawer>
</template>
