<script setup lang="ts">
import type { PublishChannel } from '~/types';

const props = defineProps<{ channel: PublishChannel; categories: string[] }>();
const emit = defineEmits<{ close: []; saved: [] }>();

const categorySelection = ref(props.channel.category ? `category:${props.channel.category}` : '');
const customCategory = ref('');
const categoryOptions = computed(() => {
  const categories = new Set(props.categories);
  if (props.channel.category) categories.add(props.channel.category);
  return [
    { value: '', label: 'Chưa thiết lập' },
    ...[...categories].map((category) => ({ value: `category:${category}`, label: category })),
    { value: 'custom', label: 'Nhập ngành hàng khác' },
  ];
});
const series = ref(props.channel.series ?? '');
const tone = ref(props.channel.tone ?? '');
const followers = ref(props.channel.followers?.toString() ?? '');
const saving = ref(false);

async function save(): Promise<void> {
  if (saving.value) return;
  const category = categorySelection.value === 'custom' ? customCategory.value : categorySelection.value.slice('category:'.length);
  saving.value = true;
  try {
    await channelApi.update(props.channel.id, {
      category: category.trim() || null,
      series: series.value.trim() || null,
      tone: tone.value.trim() || null,
      followers: followers.value === '' ? null : Number(followers.value),
    });
    message.success('Đã lưu định hướng kênh.');
    emit('saved');
  } catch {
    // Interceptor hiển thị lỗi từ API.
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal :open="true" :busy="saving" title="Chỉnh định hướng" :description="channel.name" @close="emit('close')">
    <form id="channel-profile" class="grid gap-4" @submit.prevent="save">
      <div>
        <label class="form-label" for="channel-category">Ngành hàng</label>
        <AppSelect v-model="categorySelection" button-id="channel-category" aria-label="Ngành hàng" :options="categoryOptions" class="w-full" :disabled="saving" />
        <input v-if="categorySelection === 'custom'" v-model.trim="customCategory" class="field mt-2 w-full"
          aria-label="Tên ngành hàng khác" placeholder="Nhập tên ngành hàng" maxlength="100" required :disabled="saving" />
      </div>
      <label>
        <span class="form-label">Series hiện tại</span>
        <input v-model="series" class="field w-full" placeholder="Ví dụ: Đồ công nghệ dưới 300K" maxlength="200" :disabled="saving" />
      </label>
      <label>
        <span class="form-label">Giọng điệu</span>
        <textarea v-model="tone" class="field min-h-20 w-full" maxlength="500" :disabled="saving" />
      </label>
      <label>
        <span class="form-label">Người theo dõi (nhập tay)</span>
        <input v-model="followers" class="field w-full" type="number" min="0" max="2147483647" step="1" :disabled="saving" />
      </label>
    </form>

    <template #footer>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn" :disabled="saving" @click="emit('close')">Hủy</button>
        <button type="submit" form="channel-profile" class="btn btn-primary" :disabled="saving || (categorySelection === 'custom' && !customCategory)">
          {{ saving ? 'Đang lưu…' : 'Lưu định hướng' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
