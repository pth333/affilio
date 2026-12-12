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
      message.error(typeof reason === 'string' && reason ? `Kết nối Facebook lỗi: ${reason}` : 'Kết nối Facebook chưa hoàn tất.');
    }

    await router.replace({ query });
    onResult?.(facebook === 'connected');
  });
}
