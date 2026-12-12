/** Mỗi tài nguyên có một bộ đếm riêng. Bỏ qua cả kết quả, lỗi và finally của lần tải cũ. */
export function createLatestRequest() {
  let generation = 0;
  return {
    begin() {
      const id = ++generation;
      return () => id === generation;
    },
    invalidate() {
      generation++;
    },
  };
}
