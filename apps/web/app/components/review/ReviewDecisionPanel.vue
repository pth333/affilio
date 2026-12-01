<script setup lang="ts">
// Thẻ quyết định: duyệt lần đầu khi chờ duyệt; video lỗi còn phiên bản thì "Duyệt lại" để render lại bản cuối.
// Nút Duyệt dùng btn-primary (đỏ) để đồng màu với phần còn lại của website.
defineProps<{ canApprove: boolean; canReject: boolean; busy: boolean; retrying: boolean; rendering: boolean }>();
const emit = defineEmits<{ approve: []; reject: [] }>();
</script>

<template>
  <div class="card p-5">
    <p class="mb-3 font-semibold">Quyết định</p>
    <button class="btn btn-primary w-full" :disabled="!canApprove || busy" @click="emit('approve')">
      <AppIcon
        :name="rendering || retrying ? 'rotate-ccw' : 'check'"
        :size="16"
        :class="rendering ? 'animate-spin' : ''"
      />
      {{ rendering ? 'Đang render' : retrying ? 'Duyệt lại' : 'Duyệt video' }}
    </button>
    <button v-if="canReject" class="btn btn-bad mt-2 w-full" :disabled="busy" @click="emit('reject')">
      <AppIcon name="x" :size="16" /> Từ chối
    </button>
    <p v-if="rendering" class="mt-3 text-[0.85rem] text-muted">
      Video đang render bản cuối; xong sẽ chuyển sang mục Video.
    </p>
    <p v-else-if="!canApprove" class="mt-3 text-[0.85rem] text-muted">
      {{
        retrying
          ? 'Video lỗi chưa có phiên bản để duyệt lại. Dùng nút tạo lại ở màn Video để tạo bản mới.'
          : 'Chỉ duyệt được khi video đang chờ duyệt và đúng phiên bản đang xem.'
      }}
    </p>
  </div>
</template>
