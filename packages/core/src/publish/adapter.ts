/** Adapter chưa nối API thật: ném lỗi ngay khi tạo publisher, để worker ghi `failed` với lý do rõ. */
export function unsupportedPublisher(platform: string, api: string): never {
  throw new Error(
    `đăng trực tiếp lên ${platform} chưa hỗ trợ: cần ${api} và credential trong channel.credentials (mode=oauth)`,
  );
}
