// Popup xác nhận dùng chung: gọi `await askConfirm({...})` ở bất kỳ đâu, giao diện do ConfirmDialog
// (mount một lần ở layout) hiển thị. Trả `true` khi người dùng bấm nút xác nhận, `false` khi huỷ/đóng.
import { ref } from 'vue';

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** Nhãn nút xác nhận; mặc định "Xác nhận". */
  confirmLabel?: string;
  /** Nhãn nút huỷ; mặc định "Huỷ". */
  cancelLabel?: string;
  /** Màu nút xác nhận: primary (mặc định), bad cho thao tác xoá, warn cho thao tác cần lưu ý. */
  tone?: 'primary' | 'bad' | 'warn';
}

/** Trạng thái popup cho ConfirmDialog — chỉ composable này được ghi. */
export const confirmState = ref<ConfirmOptions | null>(null);

let resolvePending: ((confirmed: boolean) => void) | null = null;

/** Mở popup xác nhận; nếu đang có popup khác thì đóng nó với kết quả `false` trước. */
export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  if (resolvePending) settleConfirm(false);
  return new Promise<boolean>((resolve) => {
    resolvePending = resolve;
    confirmState.value = options;
  });
}

/** Đóng popup và trả kết quả cho promise đang chờ. */
export function settleConfirm(confirmed: boolean): void {
  const resolve = resolvePending;
  resolvePending = null;
  confirmState.value = null;
  resolve?.(confirmed);
}
