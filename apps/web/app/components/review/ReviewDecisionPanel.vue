<script setup lang="ts">
// Thẻ quyết định: duyệt lần đầu khi chờ duyệt; video lỗi còn phiên bản thì "Duyệt lại" để render lại bản cuối.
// Nút Duyệt dùng btn-primary (đỏ) để đồng màu với phần còn lại của website.
defineProps<{ canApprove: boolean; canReject: boolean; busy: boolean; retrying: boolean; rendering: boolean }>();
const emit = defineEmits<{ approve: []; reject: [] }>();
</script>

<template>
  <div class="card p-4">
    <p class="mb-2.5 font-semibold">Quyết định</p>
    <button
      class="btn w-full"
      :class="canApprove || rendering || retrying ? 'btn-primary' : ''"
      :disabled="!canApprove || busy"
      @click="emit('approve')"
    >
      <AppIcon
        :name="rendering || retrying ? 'rotate-ccw' : canApprove ? 'check' : 'circle-check'"
        :size="16"
        :class="rendering ? 'animate-spin' : ''"
      />
      {{ rendering ? 'Đang render' : retrying ? 'Duyệt lại' : canApprove ? 'Duyệt video' : 'Không cần duyệt' }}
    </button>
    <button v-if="canReject" class="btn btn-bad mt-2 w-full" :disabled="busy" @click="emit('reject')">
      <AppIcon name="x" :size="16" /> Từ chối
    </button>
    <p v-if="rendering" class="mt-2.5 text-[0.8rem] text-muted">
      Video đang render bản cuối; xong sẽ chuyển sang mục Video.
    </p>
    <p v-else-if="!canApprove" class="mt-2.5 text-[0.8rem] text-muted">
      {{
        retrying
          ? 'Video lỗi chưa có phiên bản để duyệt lại. Dùng nút tạo lại ở màn Video để tạo bản mới.'
          : 'Chỉ duyệt được khi video đang chờ duyệt.'
      }}
    </p>
  </div>
</template>
