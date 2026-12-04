import { z } from 'zod';

/**
 * Schema riêng cho thao tác cập nhật sản phẩm để không phải sửa file schemas.ts dùng chung
 * (file đó đang được thay đổi song song cho module đăng tải).
 */

const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    affiliateUrl: httpUrl.optional(),
    sourceUrl: httpUrl.nullable().optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    category: z.string().trim().max(100).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Cần ít nhất một trường để cập nhật' });

export type UpdateProductInput = z.infer<typeof updateProductSchema>;
