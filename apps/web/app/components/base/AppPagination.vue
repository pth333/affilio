<script setup lang="ts">
import type { Pagination } from '~/types';

const props = defineProps<{ pagination?: Pagination; disabled?: boolean; label?: string }>();
const emit = defineEmits<{ change: [page: number] }>();
const page = computed(() => props.pagination?.page ?? 1);
const pageCount = computed(() => props.pagination ? Math.ceil(props.pagination.total / props.pagination.limit) : 0);
</script>

<template>
  <nav v-if="pageCount > 1" class="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3" :aria-label="label ?? 'Phân trang'">
    <span class="text-sm text-muted tabular-nums" aria-live="polite">Trang {{ page }}/{{ pageCount }}</span>
    <div class="flex items-center gap-2">
      <button type="button" class="btn btn-sm" :disabled="disabled || page <= 1" @click="emit('change', page - 1)">
        <AppIcon name="chevron-left" :size="15" /> Trước
      </button>
      <button type="button" class="btn btn-sm" :disabled="disabled || page >= pageCount" @click="emit('change', page + 1)">
        Sau <AppIcon name="chevron-right" :size="15" />
      </button>
    </div>
  </nav>
</template>
