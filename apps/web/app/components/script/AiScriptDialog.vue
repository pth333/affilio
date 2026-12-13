<script setup lang="ts">
import type { ScriptTemplate } from '~/types';

const props = defineProps<{ open: boolean; fixedTemplate?: Pick<ScriptTemplate, 'id' | 'name'> }>();
const emit = defineEmits<{ close: []; created: [number] }>();

const busy = ref(false);

function handleSubmitted(count: number): void {
  emit('created', count);
  emit('close');
}
</script>

<template>
  <AppModal
    :open="props.open"
    :busy="busy"
    :width="820"
    eyebrow="Kịch bản mới"
    title="AI viết kịch bản"
    :description="props.fixedTemplate
      ? `AI sẽ viết theo định dạng “${props.fixedTemplate.name}”. Kết quả sẽ xuất hiện ở mục Kịch bản.`
      : 'AI viết ở nền - bạn đóng popup và làm việc khác. Xong, kịch bản hiện ở danh sách với nhãn “Mới” để bạn xem/sửa rồi tạo video.'"
    @close="emit('close')"
  >
    <AiScriptForm v-if="props.open" v-model:busy="busy" :fixed-template="props.fixedTemplate" @cancel="emit('close')" @submitted="handleSubmitted" />
  </AppModal>
</template>
