// Ngăn xếp modal đang mở để Esc chỉ đóng modal trên cùng — tránh đóng cả popup cha khi
// một confirm/modal con đang mở đè lên.
const stack: number[] = [];
let seed = 0;

/** Đánh dấu một modal vừa mở; trả về id để dùng khi đóng. */
export function pushModal(): number {
  seed += 1;
  stack.push(seed);
  return seed;
}

/** Bỏ modal khỏi ngăn xếp khi đóng. */
export function popModal(id: number): void {
  const index = stack.indexOf(id);
  if (index >= 0) stack.splice(index, 1);
}

/** Modal này có phải modal trên cùng (nhận Esc) không. */
export function isTopModal(id: number): boolean {
  return stack.at(-1) === id;
}
