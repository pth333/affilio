/**
 * Cắt lời thoại thành đoạn nhỏ cho các TTS có giới hạn ký tự/request.
 * Tách ở dấu câu gần cuối cửa sổ để giọng đọc tự nhiên hơn; không đủ chỗ mới cắt giữa câu.
 */
export function splitForTts(text: string, limit = 180): string[] {
  const source = text.trim();
  if (source.length <= limit) return source ? [source] : [];

  const chunks: string[] = [];
  let rest = source;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('? '),
      window.lastIndexOf('! '),
      window.lastIndexOf(', '),
      window.lastIndexOf(' '),
    );
    const end = cut > limit * 0.4 ? cut + 1 : limit;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter((chunk) => chunk.length > 0);
}
