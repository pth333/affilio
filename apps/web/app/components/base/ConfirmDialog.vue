<script setup lang="ts">
// Hộp thoại xác nhận dùng chung: mount một lần ở layout, mở bằng `askConfirm({...})`.
// Nút xác nhận đổi màu theo `tone` (bad = thao tác xoá).
const open = computed(() => confirmState.value !== null);
const confirmButtonClass = computed(() => {
  switch (confirmState.value?.tone) {
    case 'bad':
      return 'btn btn-bad';
    case 'warn':
      return 'btn btn-warn';
    default:
      return 'btn btn-primary';
  }
});
</script>

<template>
  <AppModal
    :open="open"
    :title="confirmState?.title ?? ''"
    :width="440"
    eyebrow="Xác nhận"
    @close="settleConfirm(false)"
  >
    <p v-if="confirmState?.message" class="text-[0.92rem] leading-relaxed text-muted">{{ confirmState.message }}</p>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <button type="button" class="btn" @click="settleConfirm(false)">
          {{ confirmState?.cancelLabel ?? 'Huỷ' }}
        </button>
        <button type="button" :class="confirmButtonClass" @click="settleConfirm(true)">
          {{ confirmState?.confirmLabel ?? 'Xác nhận' }}
        </button>
      </div>
    </template>
  </AppModal>
</template>
