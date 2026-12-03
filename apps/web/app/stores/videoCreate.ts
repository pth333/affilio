import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * Trạng thái mở popup Tạo video dùng chung toàn app.
 * Sidebar, Tổng quan, Video và Hộp thư đều mở cùng một popup thay vì điều hướng.
 */
export const useVideoCreateStore = defineStore('videoCreate', () => {
  const open = ref(false);
  /** Tăng sau mỗi lần tạo thành công để trang đang mở tự tải lại danh sách. */
  const createdCount = ref(0);

  function show(): void {
    open.value = true;
  }

  function hide(): void {
    open.value = false;
  }

  function markCreated(count: number): void {
    createdCount.value += count;
    open.value = false;
  }

  return { open, createdCount, show, hide, markCreated };
});
