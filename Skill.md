---
name: affilio-project
description: Khung toàn bộ dự án affilio (monorepo pnpm: core/api/worker/cli/web, Postgres + Temporal) và các quy tắc bắt buộc khi sửa code trong repo này. Dùng khi cần hiểu kiến trúc, luồng kịch bản → video, mô hình dữ liệu, cách chạy/kiểm tra, hoặc trước khi thêm tính năng mới.
---

# affilio — khung dự án & quy tắc

> Đọc hết file này trước khi sửa code. Mục 7 và mục 10 là quy tắc **bắt buộc**.

## 1. Dự án làm gì

Công cụ sản xuất video ngắn (TikTok/Reels) bán hàng affiliate, tối ưu cho một người vận hành nhiều kênh:

```
sản phẩm → kịch bản (AI viết / tự viết) → kiểm luật cứng → duyệt kịch bản
        → tạo video → render preview → duyệt → render final → đăng → đo hiệu quả
```

Trạng thái thật của code: **phần kịch bản + duyệt + máy trạng thái đã chạy; phần render video vẫn là stub** (xem mục 11). Đừng hứa "đã xuất được mp4" khi chưa làm bước render.

## 2. Cấu trúc monorepo

pnpm workspace (`packages/*`, `apps/*`), Node ≥ 24, `pnpm@12.5.1`, toàn bộ ESM + TypeScript chạy bằng `tsx` (không build step cho backend).

| Đường dẫn | Vai trò | Ghi chú |
|---|---|---|
| `packages/core` | Domain dùng chung: config (zod), logger (pino), DB (Drizzle + Postgres), schema + migrations, storage, providers (LLM/ảnh), spec video + luật cứng, template, script, video (máy trạng thái), temporal client, helper render (ffmpeg args) | Không import Fastify/Nuxt. Export qua `@affilio/core` |
| `apps/api` | REST `/api/*` (Fastify 5), 4 tầng | Cổng dev **3100** |
| `apps/worker` | Temporal worker: workflow (sandbox) + activity (I/O) | 4 workflow, 3 task queue |
| `apps/cli` | CLI `pnpm cli …` thao tác trực tiếp DB + start workflow | Dùng chung domain với API |
| `apps/web` | Nuxt 4 + Tailwind 4 + Nuxt UI (`UTable`), SPA hộp duyệt | Cổng dev **3001**, proxy `/api` → API |
| `deploy/` | `docker-compose.dev.yml` (Postgres + Temporal + UI), `docker-compose.yml` (prod: + api/worker/web/caddy), Caddyfile, backup |
| `scripts/dev-all.mjs` | Bật hạ tầng Docker + chờ healthy + migrate + chạy 3 service | `make dev` gọi file này |
| `Makefile` | Lệnh nhanh (`make help`) | Mục 8 |
| `.github/` | CI (typecheck, lint, test, build, docker) + deploy | — |

File quan trọng nhất:

| File | Nội dung |
|---|---|
| `packages/core/src/db/schema.ts` | **27 bảng** + toàn bộ enum/hằng (trạng thái, nguồn phiên bản,…) |
| `packages/core/src/spec/schema.ts` | `VideoSpec` (schema 4) + validate; cảnh, visual, voice, mascot |
| `packages/core/src/spec/rules.ts` | 7 luật cứng + ngưỡng (8–90s, tối đa 2 clip AI ≤ 5s, danh sách cụm cấm) |
| `packages/core/src/template/index.ts` | Định dạng kịch bản: content schema, 4 template mặc định, seed, prompt builders |
| `packages/core/src/script/index.ts` | Thư viện kịch bản: phiên bản, AI viết, sửa, lưu trữ, tạo video từ kịch bản |
| `packages/core/src/video/index.ts` | Máy trạng thái video, `transitionVideo`, `createVersion`, duyệt `reviewVideo` |
| `packages/core/src/video/draft.ts` | `requestDraft`, `suggestDraftScript`, `assembleSpec`, `productImageIds` |
| `packages/core/src/temporal/*` | TASK_QUEUES, WORKFLOW_TYPES, workflowId idempotent, client |
| `packages/core/src/render/index.ts` | Preset, `sceneHash`, `motionFilter` (zoompan), ffmpeg args, `runFfmpeg` |
| `apps/api/src/app.ts` | Dựng Fastify, map lỗi, gắn route (AppDeps) |
| `apps/worker/src/workflows.ts` | 4 workflow (deterministic) |
| `apps/worker/src/activities.ts` | Toàn bộ I/O: LLM, DB, render, markFailed |

## 3. Hạ tầng chạy cùng nhau

| Thành phần | Dev | Ghi chú |
|---|---|---|
| Postgres 16 | `deploy/docker-compose.dev.yml`, cổng 5432 | DB/user/pass mặc định `affilio` |
| Temporal server | `temporalio/auto-setup`, cổng **7233** | Tự tạo DB `temporal` + `temporal_visibility`, namespace `default` |
| Temporal UI | `temporalio/ui`, http://localhost:**8233** | — |
| Storage | thư mục `STORAGE_DIR` (dev `./storage` theo cwd tiến trình) | DB chỉ lưu `storage_key` tương đối |
| API / Web / Worker | chạy trực tiếp bằng pnpm (không container ở dev) | 3100 / 3001 / — |

Prod: `deploy/docker-compose.yml` gồm `postgres`, `temporal-schema` (job tạo schema), `temporal`, `temporal-init` (tạo namespace), `temporal-ui`, `api`, `worker`, `web`, `caddy`.

## 4. Mô hình dữ liệu (27 bảng)

Quy ước:
- Khoá chính `text` = ULID có tiền tố theo bảng (`ws_`, `p_`, `vid_`, `sc_`, `vv_`, …).
- Thời gian: `timestamptz`, lưu UTC; `created_at` default `now()`.
- Dữ liệu có cấu trúc thay đổi → `jsonb` (spec, rules, settings, payload), validate bằng zod trước khi ghi.
- Cột enum lưu **text, KHÔNG có CHECK constraint** — giá trị hợp lệ do tầng ứng dụng (TS enum + zod) bảo đảm.
- Mọi bảng nghiệp vụ có `workspace_id`; mọi truy vấn lọc theo workspace của phiên (không nhận từ client).
- Xoá: ưu tiên đánh dấu (`product.archived_at`, `script.status='archived'`); chỉ cascade ở bảng phụ thuộc.

| Nhóm | Bảng |
|---|---|
| Tài khoản | `workspace`, `app_user`, `membership` |
| Sản phẩm & tệp | `product`, `asset`, `product_image`, `scene_cache` |
| Kịch bản | `script`, `script_version` (append-only, có `rules`/`passed` tại thời điểm lưu) |
| Video | `video`, `video_version` (append-only), `video_check`, `review`, `review_note`, `render` |
| Định dạng | `template` (PK `id+version`, bất biến), `hook_template` |
| Lô & hàng đợi | `batch`, `batch_item`, `jobs` (hàng đợi Postgres cũ, đã ngừng dùng) |
| AI & chi phí | `ai_call_log`, `quota_usage` (hạn mức theo ngày UTC) |
| Xuất bản & đo | `publication`, `metric_snapshot`, `experiment`, `experiment_variant` |
| Hệ thống | `audit_log` |

Quan hệ chính: `workspace → product → {product_image → asset} → script → script_version → video → video_version → {video_check, review, render} → publication → metric_snapshot`. `video.script_id/script_version_id` ghi nguồn kịch bản; `video_version.source='from_script'` khi chép từ kịch bản.

## 5. Các luồng nghiệp vụ

### 5.1 Thư viện kịch bản (mới, là luồng chính)
```
POST /api/scripts            người dùng tự viết (narrations theo template)  → script ready
POST /api/scripts/ai         AI viết cho 1..n sản phẩm → script writing + workflow scriptWrite
POST /api/scripts/:id/regenerate   AI viết lại (ready|failed → writing, workflowId theo version nguồn)
PUT  /api/scripts/:id        sửa lời thoại (gửi versionId đang xem; lệch → 409 stale_version)
POST /api/scripts/:id/archive     ẩn (ready|failed → archived)
GET  /api/scripts, GET /api/scripts/:id
```
Workflow `scriptWriteWorkflow` → activity `draftScript` (LLM theo template → spec → kiểm luật → `script_version` source `ai_draft`) → `ready` (hoặc `failed`).

### 5.2 Từ kịch bản ra video
```
POST /api/scripts/:id/videos {versionId}
  → kiểm luật lại với dữ liệu hiện tại (không qua → 400 kèm issues là danh sách luật)
  → tạo video (auto_check) + video_version (source from_script, chép spec/hash) + audit
  → start videoDraftWorkflow {videoId, versionId}
  → activity dùng spec có sẵn (KHÔNG gọi AI) → previewing → renderPreview → pending_review
```

### 5.3 Tạo video trực tiếp
```
POST /api/videos {productId, templateId?, spec?}
  spec có  → workflow dùng spec đó (không gọi AI)
  spec không → workflow gọi AI viết (hành vi cũ, CLI dùng đường này)
GET /api/videos?status=&cursor=&limit=      (phân trang con trỏ)
GET /api/videos/:id                          video + product + version + check + notes + reviews
```

### 5.4 Gợi ý kịch bản tại chỗ (dialog tạo video)
```
GET  /api/templates                          định dạng đang dùng được
POST /api/videos/script {productId, templateId}   gọi LLM ngay, CHƯA tạo video → {spec, rules, template}
```

### 5.5 Duyệt & sửa
```
POST  /api/videos/:id/review {versionId, decision}   approve|reject|needs_changes
PATCH /api/videos/:id/scenes/:sceneId {versionId, narration}   sửa tay → video_version user_edit
POST  /api/videos/:id/scenes/:sceneId/revise {versionId, instruction?}  AI sửa 1 cảnh → workflow revise
POST  /api/videos/:id/notes {versionId, sceneId, text}
```
`approve` → xếp `videoRenderFinalWorkflow`; cổng duyệt: chỉ render final khi `approved_version_id = current_version_id` (`canFinalRender`).

### 5.6 Sản phẩm & ảnh
```
GET/POST /api/products
POST /api/products/:id/images {dataUrl, alt?, isPrimary?}   data URL base64 png/jpeg/webp ≤ 5MB
GET  /api/products/:id/images                               thứ tự theo product_image.position
DELETE /api/products/:id/images/:imageId                    chỉ xoá liên kết, giữ tệp
GET  /api/media/<storageKey>                                chỉ phục vụ khoá trong ws/<workspaceId>/
```

## 6. Bất biến nghiệp vụ (đừng phá)

- **Máy trạng thái video**: 14 trạng thái trong `VIDEO_TRANSITIONS`; mọi chuyển trạng thái phải qua `transitionVideo` (có điều kiện `from`). Không `update video set status` trực tiếp.
- **Máy trạng thái kịch bản**: `writing → ready|failed`, `ready|failed → writing|archived`; qua `transitionScript`.
- **Append-only**: `script_version`, `video_version`, `review` chỉ INSERT. `version_no` unique theo cha; `spec_hash` để so sánh/không tạo bản trùng.
- **Template bất biến theo version**: sửa = thêm version mới; `id+version` là PK. Kịch bản/video lưu `template_id` + `template_version`.
- **Idempotency workflow**: `workflowId` cố định theo đối tượng (`video.draft:<videoId>`, `script.write:<scriptId>:<version|initial>`, `video.render_final:<versionId>`, `video.revise:<versionId>:<sceneId>`), chính sách `USE_EXISTING` + `ALLOW_DUPLICATE_FAILED_ONLY`.
- **Luật cứng** (`checkHardRules`) luôn chạy: `duration_range` 8–90s, `affiliate_link`, `ai_label`, `no_overclaim` (danh sách cụm cấm), `product_image_owner`, `mascot_within_scene`, `ai_clip_limit` (≤2 clip, ≤5s/clip). Cảnh `demo`/`proof` **bắt buộc** visual `image` + `asset_id` thật.
- **Cache & dedupe**: `sceneHash` (narration + voice + visual + motion + mascot + subtitle + duration + preset + presetVersion) → `scene_cache`; `asset` dedupe theo `(workspace_id, sha256)`; `product_image` unique `(product_id, asset_id)` và partial unique "một ảnh chính/sản phẩm".
- **Kiểm tra quyền sở hữu**: mọi truy vấn theo `workspace_id`; media chỉ trong `ws/<workspaceId>/`.

## 7. Quy tắc code (bắt buộc)

### Import
- Trong một package: `#src/...` (Node subpath imports). **Cấm** `./`, `../` (ESLint `no-restricted-imports`).
- Giữa package: `@affilio/core`. Web dùng alias `~/`.
- Type-only import dùng `import type` / `inline type` (`verbatimModuleSyntax`), luôn ghi đuôi `.ts`.

### API — 4 tầng, không nhảy tầng
```
routes/     khai báo method + path → controller (không logic)
controllers/  đọc request → validate (zod) → gọi service → chọn status/body
services/     nghiệp vụ, phối hợp repository + @affilio/core, ném AppError
repositories/ chỉ truy vấn Drizzle, không biết HTTP, không nghiệp vụ
```
- Validate: toàn bộ schema zod ở `apps/api/src/schemas.ts`; controller dùng `validate(schema, req.x)` (400 kèm `issues`).
- Lỗi: `badRequest|notFound|conflict|tooManyRequests` → `AppError`; `app.ts` map thành `{error, message, issues?}`. Không tự `reply.code(...)` rải rác.
- Helper dùng lại: `apps/api/src/shared.ts` (`AppError`, `validate`, `toPage`, `Page`).
- `AppDeps` (`app.ts`) chứa `db`, `handle`, `config`, `storage`, `providers`, `temporal`, `session`; controller lấy qua `req.server.deps`.

### Core (domain)
- Hàm nghiệp vụ trả **outcome** `{ ok: true, … } | { ok: false, reason, message }` — không ném HTTP error; tầng API mới đổi sang mã HTTP.
- Giao dịch: dùng `db.transaction(async (tx) => …)`, nhận `Executor` (`Db | Tx`) ở hàm dùng chung.
- Mọi thứ tái sử dụng được (hash, prompt, rules, id, date, storage helper) phải nằm **một file** trong module tương ứng, không copy-paste (CLAUDE.md).
- Không import Node API vào `temporal/shared.ts` (file này bị bundle vào workflow sandbox).

### Worker (Temporal)
- Workflow: **deterministic**, không I/O, không `Date.now()` trực tiếp (dùng `sleep`, activity). Chỉ import giá trị từ `@temporalio/workflow` + `@affilio/core/temporal/shared`; còn lại `import type`.
- Activity: phần có I/O, phải **idempotent** (Temporal retry) — kiểm trạng thái trước khi ghi, trả `skipped` khi việc không còn cần.
- Thêm workflow mới: export hàm trong `apps/worker/src/workflows.ts` (tên hàm = workflow type) → thêm vào `WORKFLOW_TYPES` + hàm `start*Workflow` + `workflowId` trong `core/src/temporal`.
- Hết lượt thử → activity `markVideoFailed` để UI thấy và cho chạy lại.

### Web (Nuxt)
- Trang **không** gọi URL trực tiếp: khai báo endpoint trong `app/api/<resource>.ts` (product, script, template, video) rồi dùng `productApi`, `scriptApi`, `templateApi`, `videoApi`.
- Lỗi HTTP tự hiện qua interceptor (`utils/http.ts`); chỗ gọi không cần try/catch trừ khi cần xử lý riêng (truyền `{ silent: true }`).
- UI: dùng class chung (`panel`, `btn`, `btn-primary`, `field`, `form-label`, `badge`) + token màu ở `app/assets/main.css`; nhãn tiếng Việt cho rule/role/decision ở `utils/helpers.ts`.
- Dữ liệu mock (`data/mock.ts`) chỉ để dựng UI — cái gì đã có API thì lấy từ API.
- Trạng thái dùng chung qua composable (`useProductLibrary`, `useReviewInbox`), không copy state.

### DB / migration
```
sửa schema.ts → pnpm db:generate → commit file migration + meta snapshot
```
- **Không sửa migration đã commit**; CI sẽ báo nếu schema lệch migration.
- Thêm bảng mới: schema + migration + (nếu là dữ liệu hệ thống) hàm seed idempotent + ít nhất 1 test ở core.

### TypeScript / style
- `strict`, `noUncheckedIndexedAccess` (nhớ xử lý `undefined` khi index mảng/record), `noImplicitOverride`.
- ESLint: cấm `any`, cấm biến/biến số không dùng, `eqeqeq`, `no-empty` (catch rỗng phải có comment hoặc xử lý).
- Comment và thông báo lỗi **tiếng Việt**, định danh code **tiếng Anh**.
- Không thêm dependency nếu thư viện chuẩn/đã có làm được.

## 8. Lệnh

| Lệnh | Việc |
|---|---|
| `make dev` / `pnpm dev` | Bật Postgres + Temporal + UI (Docker), chờ healthy, `db:migrate`, rồi chạy api(3100) + web(3001) + worker |
| `make infra` / `node scripts/dev-all.mjs --infra-only` | Chỉ bật hạ tầng + migrate rồi thoát |
| `node scripts/dev-all.mjs --no-infra` / `--no-migrate` | Bỏ Docker / bỏ migrate |
| `make api` `make web` `make worker` | Chạy riêng từng service |
| `make db-up` / `make db-down` | Bật Postgres / tắt hạ tầng (giữ dữ liệu) |
| `make db-migrate` / `make check` / `make build` | migrate+seed / typecheck+lint+test / build web |
| `pnpm cli <lệnh>` | CLI: `product:add`, `product:list`, `draft <productId>`, `list`, `show`, `review`, `jobs`, `workflows` |
| `pnpm typecheck` `pnpm lint` `pnpm test` | Cổng kiểm tra (chạy trước khi báo xong) |

Ctrl+C chỉ dừng 3 service của app; hạ tầng Docker vẫn chạy (`make db-down` để tắt).

## 9. Kiểm tra trước khi kết luận

1. `pnpm typecheck` — core/api/worker/cli; nếu sửa web thì `pnpm --filter @affilio/web typecheck`.
2. `pnpm lint`.
3. `pnpm test` (vitest: spec, render, queue, video, storage, providers, script ở core; workflow ở worker).
4. Sửa schema → đã `db:generate` + `db:migrate`, kiểm bảng bằng `\d`.
5. Sửa API → gọi thử endpoint thật (curl/UI) và thử 1 case lỗi (404/400/409).
6. Không để lại dữ liệu test trong DB dev; dọn file tạm.

## 10. Quy tắc làm việc với người dùng (bắt buộc)

- **Chỉ làm trong phạm vi yêu cầu** (CLAUDE.md). Không refactor ngoài scope, không thêm abstraction "để sau", không đổi schema/luồng nếu chưa được nhờ.
- **Hàm có khả năng tái sử dụng → viết vào một file** dùng chung, không lặp code (CLAUDE.md).
- **Không tự push.** Commit xong phải báo và **chờ người dùng đồng ý** mới push (kể cả `--force-with-lease`). Sửa lịch sử đã push cũng phải hỏi.
- **Không tự ý xoá/đổi dữ liệu thật**: DB dev, volume Postgres, thư mục storage, template/asset đang dùng. Thao tác phá huỷ phải hỏi trước.
- **Không chiếm tài nguyên đang chạy**: kiểm tra cổng 3100/3001 trước khi chạy dev server; không kill tiến trình của người dùng.
- Khi bí mật (`.env`, token CF, mật khẩu DB) — không in ra, không commit; `.env` đã nằm trong `.gitignore`.
- Báo cáo ngắn gọn: đã đổi gì (file + hành vi), kiểm chứng bằng gì (lệnh + kết quả), còn gì chưa làm / cần quyết.

## 11. Phần CHƯA hoàn thiện (đừng nói là đã có)

| Phần | Hiện trạng |
|---|---|
| Render video | `renderPreview`/`renderFinal` là **stub**: chỉ đổi trạng thái, chưa gọi ffmpeg, chưa tạo file |
| Helper render | `buildImageSceneArgs`, `motionFilter`, `buildMascotOverlayArgs`, `runFfmpeg` **mới có + test**, chưa được activity gọi |
| Concat + nhạc + phụ đề | Chưa có hàm; chưa có transition (`xfade`) — dự kiến hard cut |
| Ảnh AI | `providers.image` có (Cloudflare flux + stub) nhưng **chưa nối** vào luồng render |
| TTS | Chỉ có interface `TtsProvider`, **chưa có implementation** → video chưa có tiếng |
| `scene_cache`, bảng `render`, `asset kind=render` | Có schema, **chưa ai ghi** |
| Kênh (channel) | Web dùng mock `CHANNELS`; chưa có bảng `channel`, `video` chưa có `channel_id` |
| Lô, thử nghiệm, xuất bản, đo lường, hook template | Có bảng, **chưa có luồng/API** |
| Template do người dùng tạo | Chỉ đọc + seed 4 bản hệ thống; chưa có API tạo/sửa |
| `jobs` (hàng đợi Postgres) | Còn code + bảng nhưng đã thay bằng Temporal (`@deprecated`) |

## 12. Checklist khi thêm một tính năng

1. Xác định tầng cần sửa: schema → core domain → API (route/controller/service/repository) → worker (workflow/activity) → web (api module/type/composable/page).
2. Schema: `schema.ts` → `pnpm db:generate` → seed nếu là dữ liệu hệ thống → test.
3. Core: hàm thuần/transaction trả outcome, tái dùng helper hiện có (`checkHardRules`, `productImageIds`, `templateContentFor`, `product_image`, `sceneHash`, …).
4. API: schema zod → service map `reason` → `AppError` → controller mỏng → route mới.
5. Worker: nếu là việc dài → workflow mới (đăng ký `WORKFLOW_TYPES` + `workflowId` idempotent + activity idempotent).
6. Web: `api/<resource>.ts` + type trong `types.ts` + composable nếu state dùng chung + UI dùng class sẵn có.
7. Chạy mục 9, cập nhật README (lệnh/biến env mới) và chính file này nếu kiến trúc đổi.
