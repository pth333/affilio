const FACEBOOK_ERRORS = new Map([
  ['cancelled', 'Bạn đã huỷ kết nối hoặc Facebook chưa cấp quyền truy cập.'],
  ['not_configured', 'Ứng dụng chưa được cấu hình kết nối Facebook.'],
  ['invalid_state', 'Phiên kết nối Facebook đã hết hạn. Hãy thử lại.'],
  ['exchange_failed', 'Facebook chưa xác nhận được quyền truy cập. Hãy thử kết nối lại.'],
  ['pages_failed', 'Không lấy được danh sách Page từ Facebook. Hãy kiểm tra quyền truy cập Page.'],
  ['save_failed', 'Đã truy cập được Page Facebook nhưng chưa lưu được kênh. Hãy thử lại sau.'],
]);

export function useFacebookConnectionResult(onResult?: (connected: boolean) => void): void {
  const route = useRoute();
  const router = useRouter();

  onMounted(async () => {
    const { facebook, pages, reason, ...query } = route.query;
    if (facebook !== 'connected' && facebook !== 'no_pages' && facebook !== 'error') return;

    if (facebook === 'connected') {
      message.success(`Đã kết nối Facebook${typeof pages === 'string' && pages ? ` (${pages} Page)` : ''}.`);
    } else if (facebook === 'no_pages') {
      message.error('Tài khoản Facebook chưa có Page nào để đăng video.');
    } else {
      message.error((typeof reason === 'string' ? FACEBOOK_ERRORS.get(reason) : undefined) ?? 'Kết nối Facebook chưa hoàn tất.');
    }

    await router.replace({ query });
    onResult?.(facebook === 'connected');
  });
}
