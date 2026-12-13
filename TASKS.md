---
name: affilio-project
description: Tiến độ + khung toàn bộ dự án affilio (monorepo pnpm: core/api/worker/cli/web, Postgres + Temporal) và các quy tắc bắt buộc khi sửa code trong repo này. Dùng khi cần theo dõi việc đã làm, hiểu kiến trúc, luồng kịch bản → video, mô hình dữ liệu, cách chạy/kiểm tra, hoặc trước khi thêm tính năng mới.
---

# affilio — tiến độ, khung dự án & quy tắc

> Đọc hết file này trước khi sửa code. Mục 7 và mục 10 là quy tắc **bắt buộc**.

## 0. Tiến độ dự án (cập nhật 2026-12-07)

> Commit gần nhất đã push: xem `git log -1` — nhánh `main`.

### 0.1 Tổng quan

| Mảng | Trạng thái | Ghi chú |
|---|---|---|
| Nền tảng monorepo, Postgres, Temporal | ✅ Done | core/api/worker/cli/web chạy được |
| Thư viện sản phẩm (CRUD + ảnh) | ✅ Done | API thật, sửa/lưu trữ mềm, ảnh chính, lọc `?q=`/`?category=` |
| Thư viện kịch bản + tạo video từ kịch bản | ✅ Done | AI viết, sửa tay, archive, tạo video |
| Định dạng & mẫu (template riêng) | ✅ Done | Đọc API thật, tạo mẫu riêng, dùng định dạng để AI viết kịch bản |
| Hộp thư duyệt | ✅ Done | Đa trạng thái, sửa cảnh, duyệt, duyệt lại |
| Quản lý version + khôi phục | ✅ Done | Lịch sử, xem chi tiết, restore |
| Editor preview (Phase 1) | ✅ Done | Khung hình, timeline, text/music, upload ảnh cảnh |
| Render video thật bằng FFmpeg | ✅ Done | FFmpeg preview/final, có giọng đọc + chữ + nhạc (nhánh riêng) |
| Preview phát trong hộp duyệt | ✅ Done | `GET /videos/:id` trả `renders`; version chưa có mp4 → tự dựng preview |
| Text/Music burn vào video + TTS | ✅ Done | TTS Google/auto + fallback im lặng; burn chữ drawtext; mix nhạc nền (`node scripts/generate-music.mjs` để tạo 8 track) |
| Xuất bản, kênh, đo hiệu quả | ✅ Done | Kênh stub/oauth, đăng qua worker, lịch sử; đo hiệu quả nhập tay + trang /metrics |

### 0.2 Đã hoàn thành

#### Nền tảng & UI chung
- [x] Nuxt 4 SPA, Tailwind 4, Nuxt UI; theme đỏ + kem.
- [x] Màn Sản phẩm, Video, Kịch bản, Templates, Hộp thư duyệt.
- [x] Dialog tạo sản phẩm (ảnh, affiliate URL, thương hiệu, giá, mô tả, clip điện thoại kéo-thả).
- [x] Dialog tạo video từ kịch bản; `UTable` cho danh sách.
- [x] Nút **Tạo video mới** ở sidebar, Tổng quan, Hộp thư và nút **Tạo video** ở màn Video dùng chung một popup.
- [x] Pinia setup store, dùng `ref` (không dùng `reactive`).
- [x] Makefile + `scripts/dev-all.mjs` chạy api/web/worker.
- [x] Bộ lọc trang lấy từ route query.
- [x] Phân trang từ backend cho Sản phẩm, Kịch bản, Video, Định dạng & mẫu, Hộp thư duyệt, Kênh, Đăng tải, Hiệu quả và danh sách kênh ở Tổng quan. Các danh sách nội bộ nhận `page`/`limit` và trả `pagination` gồm `page`, `limit`, `total`; bộ lọc áp dụng trước khi phân trang. Video Facebook dùng con trỏ Graph API.
- [x] Màn Định dạng & mẫu đọc template thật từ `GET /api/templates` (kèm cờ `system`), tab lọc lấy từ `?tab=`.
- [x] Tạo định dạng riêng của workspace: `POST /api/templates` + `createTemplate` ở core (id `tpl_`, version 1, active) với popup khung cảnh/giọng điệu/giọng đọc/hiệu ứng.
- [x] Nút **Dùng định dạng này** mở popup AI viết kịch bản với định dạng chọn sẵn (`initialTemplateId`).
- [x] Thư viện sản phẩm đọc từ `GET /api/products` (kèm `imageUrl` ảnh chính), không còn dùng mock.
- [x] Sửa sản phẩm `PATCH /api/products/:id`, lưu trữ mềm `DELETE /api/products/:id` (`archived_at`) + nút lưu trữ trong bảng.
- [x] Ảnh sản phẩm: upload/xoá qua `/api/products/:id/images`, thumbnail trong bảng và popup sửa.
- [x] Thêm cột `brand`, `price` cho bảng `product` (migration `0004`) và trả trong API.
- [x] Tìm kiếm/danh mục lấy từ `?q=`/`?category=`; clip sản phẩm vẫn tạm giữ ở client (chưa có backend).
- [x] Bỏ hẳn mảng `PRODUCTS` mock trong `data/mock.ts`; màn Kênh gợi ý sản phẩm bằng dữ liệu thật từ API.
- [x] Popup xác nhận dùng chung `askConfirm` + `ConfirmDialog` (mount ở layout) thay toàn bộ `window.confirm`; `AppModal` giữ ngăn xếp để Esc chỉ đóng modal trên cùng.

#### Storage & media
- [x] Storage abstraction `local` / `r2`; chọn bằng `STORAGE_DRIVER`.
- [x] R2 S3-compatible (aws4fetch), cache local cho ffmpeg, `materialize()` tải tệp từ R2 khi cần.
- [x] Ảnh sản phẩm, ảnh cảnh upload và ảnh AI đều lưu qua Storage → R2 khi bật.
- [x] `/api/media/*` đọc từ R2 (cache local) và vẫn kiểm tra workspace.
- [x] `.env.example` có đủ `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT`, `R2_CACHE_DIR`.
- [x] Presign upload (SigV4 query signing): `POST …/presign` → browser PUT thẳng R2 → `POST …/confirm`; áp cho ảnh sản phẩm, ảnh cảnh và clip cảnh.
- [x] Fallback relay base64 khi driver `local`/R2 chưa có CORS/PUT lỗi, để dev không cần R2 vẫn upload được.
- [x] `Storage.presignPut()` + `head()`; CLI `storage:cors --origins …` đặt CORS bucket (token hiện tại cần quyền bucket-admin, nếu 403 thì dán CORS trong dashboard).
- [x] Key do server cấp; confirm kiểm tra prefix workspace/tài nguyên, `<uuid>.<ext>`, kích thước thật từ HEAD (ảnh 5MB, clip 25MB/60s).

#### Kịch bản & Temporal
- [x] Thư viện kịch bản: AI viết, viết tay, sửa, archive, tạo video từ đúng version.
- [x] Màn Sản phẩm hiển thị trạng thái tạo kịch bản AI theo từng sản phẩm và tự làm mới khi còn kịch bản đang viết.
- [x] Chuyển xử lý nền sang Temporal: draft, render final, revise, script write.
- [x] Workflow ID idempotent theo đối tượng; retry 3 lần; mark failed.
- [x] Groq cho sinh kịch bản; provider ảnh Cloudflare.
- [x] Sinh/chuẩn bị ảnh cảnh AI trước preview/final.

#### Hộp thư duyệt
- [x] Hộp thư lấy dữ liệu thật, tự refresh.
- [x] Hiển thị **tất cả trạng thái** video: chờ duyệt, đang render, lỗi, ready/published/needs_changes/khác.
- [x] Duyệt / từ chối / yêu cầu sửa; sửa tay từng cảnh; nhờ AI sửa cảnh.
- [x] Video lỗi vẫn nằm trong hộp duyệt để duyệt lại.
- [x] Nút **Tạo lại video** ở màn Video cho video lỗi.
- [x] Duyệt lại video lỗi; video đã duyệt ở lại hộp thư với trạng thái đang render.
- [x] Video chỉ rời hộp thư khi render xong; màn Video ẩn `approved`/`rendering`.
- [x] Toast thông báo khi render lỗi và khi render xong.
- [x] Chọn tất cả + duyệt hàng loạt video chờ duyệt và duyệt lại video lỗi.
- [x] Card Quyết định giữ đúng vị trí cuối cột, sticky đáy trên desktop.
- [x] Bỏ hiển thị lịch sử duyệt khỏi card kiểm tra.
- [x] Ẩn ô prompt ảnh AI; nút **Tạo lại ảnh** nằm cùng hàng **Lưu cảnh** / **Nhờ AI sửa lời thoại**.
- [x] Đổi tên nút AI thành **Nhờ AI sửa lời thoại** để phân biệt với ảnh; lưu cảnh tự chuyển preview về đúng cảnh và cập nhật ngay.
- [x] Tạo lại ảnh dùng biến thể mới (`visual.variant`) để cùng prompt vẫn sinh ảnh khác.

#### Version & khôi phục
- [x] Nút **Phiên bản** ngang hàng nút Danh sách video.
- [x] Tab trượt từ phải (~1/4 màn hình), danh sách version.
- [x] Click version để xổ chi tiết; bấm lại để thu gọn.
- [x] Chi tiết version: nguồn, thời gian, kích thước, text/music, cảnh, kiểm tra tự động.
- [x] Khôi phục version cũ thành version mới (append-only); video về chờ duyệt.
- [x] API `GET /videos/:id/versions`, `GET /videos/:id/versions/:versionId`, `POST /videos/:id/restore`.

#### Editor preview & timeline
- [x] Preview lớn kiểu màn hình/editor, không còn khung điện thoại nhỏ.
- [x] Tự co theo viewport để xem trọn video.
- [x] Timeline nằm trong cùng khung preview.
- [x] Chọn khung hình: 9:16, 16:9, 1:1, 4:5 kèm độ phân giải.
- [x] Đổi khung hình → vùng preview đổi kích thước ngay; lưu version mới.
- [x] Đổi khung hình được cả khi video `ready`/`failed`/`needs_changes` (quay về chờ duyệt).
- [x] Timeline dạng clip có thumbnail, số cảnh, thời lượng.
- [x] Bấm clip timeline → preview chuyển đúng cảnh, không nhảy xuống editor.
- [x] Upload ảnh riêng cho từng cảnh từ timeline (png/jpeg/webp ≤ 5MB).
- [x] Upload **clip** cho cảnh (mp4/webm/mov ≤ 25MB, ≤ 60s) từ timeline hoặc danh sách cảnh; cảnh chuyển `visual.type='video'`, giữ tiếng gốc của clip.
- [x] Timeline/khung preview phát clip nguồn (muted) khi chưa có mp4; sửa lỗi ảnh bìa đè lên `<video>` làm mất nút play.
- [x] Ảnh cảnh lưu asset kind `scene_image`, dedupe sha256, gắn vào spec, khóa cảnh `user_edit`.

#### Text / Music (Phase 1)
- [x] Thư viện 7 font tiếng Việt, chia nhóm không chân/có chân/viết tay.
- [x] Chọn nội dung chữ, font, cỡ, màu, vị trí, nền mờ; preview chữ.
- [x] Thư viện 8 track/4 thể loại nhạc, chọn track + âm lượng.
- [x] Lưu vào `spec.edit`: `textLayers`, `audioTracks`, `outputSize`; tạo version mới.
- [x] API `PATCH /videos/:id/edit`, `PATCH /videos/:id/output-size`.

#### Render thật (FFmpeg)
- [x] Cài FFmpeg 9.1 (winget) + `FFMPEG_BIN` trong config/`.env`; worker truyền binary cho `runFfmpeg`.
- [x] `renderSpecVideo`: mỗi cảnh → clip `ảnh + zoompan` theo `motion` → ghép bằng concat demuxer (`-c copy`, không re-encode).
- [x] Preview 540×960@25 và final 1080×1920@30; thời lượng cảnh theo `estimateSceneDuration`.
- [x] Lưu `ws/<ws>/renders/<video>/<version>-preview|final.mp4` vào Storage → `asset(kind=render)` + dòng `render` (`preset_version=1`, `done`).
- [x] Idempotent: asset dedupe theo sha256, dòng `render` được cập nhật thay vì nhân đôi; heartbeat sau mỗi cảnh.
- [x] Cảnh `ai_clip` chưa có provider → dùng nền màu để video vẫn ra được.
- [x] `GET /api/videos/:id` trả `renders.preview/final` (URL `/api/media/...`) + `sceneImages` (sceneId → URL ảnh).
- [x] UI: khung xem trước phát `<video controls>` khi có mp4, fallback ảnh cảnh.
- [x] Version chưa có mp4 → tự dựng preview: `POST /api/videos/:id/preview`, workflow `videoPreviewWorkflow` (idempotent theo versionId), nhãn “Đang dựng preview…”.
- [x] Đổi prompt ảnh AI một cảnh: `POST /api/videos/:id/scenes/:sceneId/image/generate {versionId, prompt}` → version mới + sinh ảnh ngay (chỉ cảnh đó).
- [x] `STORAGE_DIR` tương đối tính từ gốc repo → api/worker dùng chung một thư mục (trước đó mỗi bên một chỗ nên ảnh 404).
- [x] Cảnh `video` (clip tải lên/AI có asset): chuẩn hoá khung/fps/codec, cắt theo `scene.duration`, map tiếng clip hoặc chèn `anullsrc`, rồi concat.
- [x] `probeMediaInfo` (duration + có audio) và `clipSceneDuration` (min với thời lượng cảnh).
- [x] Chống giật zoom/pan: canvas trước `zoompan` 4× cho preview, 3× cho final; `RENDER_PRESET_VERSION` tăng khi đổi filter.
- [x] Heartbeat định kỳ trong lúc ffmpeg chạy (cảnh clip dài/burn/mix) để Temporal không kill activity.
- [x] `scene.duration` được lưu vào spec khi tạo kịch bản, tính lại khi sửa lời thoại hoặc AI revise; render dùng đúng giá trị này.
- [x] Preview do **backend enqueue** sau mọi thao tác tạo version; UI bỏ trigger `/preview`, chỉ poll detail (kèm fallback một lần sau ~20s).
- [x] TTS đa giọng Edge (HoaiMy/NamMinh) theo `voice.name` của template, áp `voice.rate`; fallback Edge → Google → im lặng.
- [x] Kịch bản LLM: tăng `LLM_SCRIPT_MAX_TOKENS`/`LLM_REVISE_MAX_TOKENS`, vá JSON bị cắt cụt ở cuối, báo lỗi rõ khi cắt giữa chuỗi.

- [x] Migration `0006_cheerful_jackpot`: thêm `render.spec_hash` + index `render_cache_idx` (cache preview theo spec + khung hình).

#### Ảnh AI bám sản phẩm
- [x] Ảnh AI dùng **ảnh sản phẩm chính làm tham chiếu** (image-to-image flux-2, multipart input_image tự dò); imageKey gồm reference asset nên đổi ảnh sản phẩm là sinh lại.
- [x] Prompt kèm câu "Keep the exact product shown in the reference image"; model text-to-image (flux-1) bỏ qua ảnh tham chiếu.
- [ ] Thử field/prompt thật với Cloudflare để tinh chỉnh độ bám sản phẩm (cần mạng).

- [x] Bỏ cờ chết `spec.cta.enabled` (không luật/render/UI nào dùng); nhãn scene `cta` đổi thành "Kết bài".
- [x] Prompt ảnh AI nhấn mạnh giữ đúng sản phẩm tham chiếu (tên/màu/logo/chi tiết) và chỉ tả bối cảnh/góc chụp.

#### Xuất bản theo nền tảng
- [x] Tách adapter publish: `publish/publisher.ts` (interface + `createPublisher` chọn theo **platform** khi `mode=oauth`, stub chung cho mọi platform) và mỗi nền tảng một file: `facebook.ts` / `tiktok.ts` / `youtube.ts` / `shopee.ts`.
- [x] Facebook adapter thật (Meta Graph API): upload Page video bằng multipart `source` + `description`, credential `pageId` + Page access token trong `channel.credentials`; TikTok/YouTube/Shopee báo "chưa hỗ trợ" rõ ràng.

#### Facebook OAuth (đăng Page)
- [x] Config: `FB_APP_ID`, `FB_APP_SECRET`, `FB_OAUTH_REDIRECT`, `FB_OAUTH_SCOPES`, `FB_GRAPH_VERSION`, `WEB_APP_URL`, `CREDENTIALS_KEY` (AES-256-GCM).
- [x] API: `GET /api/channels/facebook/oauth/start` (state ký HMAC theo workspace, TTL 10 phút) và `GET /api/channels/facebook/oauth/callback` (đổi code → lấy Page + Page token → lưu mỗi Page thành kênh mode `oauth`, credential mã hoá) → redirect `/publishing?facebook=…`.
- [x] UI Đăng tải: nút **Kết nối Facebook**, form token tay chuyển vào mục "thủ công", báo kết quả sau redirect và refresh danh sách kênh.
- [x] `createPublisher` giải mã credential (`CREDENTIALS_KEY`) trước khi gọi adapter; plaintext cũ vẫn đọc được.
- [x] Callback Facebook chuyển hướng bằng mã lỗi cố định. Chi tiết SQL và token nằm ngoài URL và toast. API ghi mã lỗi PostgreSQL khi có.

#### Realtime (SSE)
- [x] `pg_notify('affilio_events')` trong `transitionVideo`/`markVideoFailed`/`completePublication`/`failPublication` (chỉ phát sau commit) → API LISTEN → `GET /api/events` (SSE, ping 15s).
- [x] Web: composable `useRealtimeEvents`; bỏ polling ở Hộp thư duyệt (6s), Đăng tải (4s), màn Video (5s) và `useApprovalWatch` (8s).
- [x] Video lỗi bấm **Tạo lại**: cột trạng thái đổi ngay "Đang tạo lại…" (quay icon), giữ tới khi SSE cập nhật hoặc 20s.
- [ ] Trang Kịch bản còn polling 5s (chưa có event `script`) — cần phát thêm từ `transitionScript`.

#### Domain/API mới
- [x] State machine: `failed → approved`, `failed → pending_review`.
- [x] `RESTORABLE_VIDEO_STATUSES`, `OUTPUT_SIZE_STATUSES`, `SCENE_IMAGE_STATUSES`.
- [x] Asset kind `scene_image`.
- [x] `POST /videos/:id/scenes/:sceneId/image` upload ảnh cảnh.
- [x] Restore version, output-size, scene-image đều tạo version mới + audit.
- [x] Kiểm tra typecheck core/api/worker/web + ESLint đều pass.

### 0.3 Việc tiếp theo (ưu tiên)

- [ ] **TTS**: implement provider TTS để video có tiếng (hiện video im lặng).
- [ ] **Burn text/music**: dùng `edit.textLayers`/`audioTracks`, font file thật, mix nhạc.
- [ ] **Áp dụng outputSize** vào preset render (9:16/16:9/1:1/4:5) — hiện chỉ 9:16.
- [ ] **`scene_cache`**: dùng `sceneHash` để tái sử dụng clip cảnh (hiện render lại toàn bộ mỗi lần).
- [ ] **Kiểm thử R2 thật**: chạy một bucket R2 thật, xác nhận PUT/GET/HEAD/LIST/DELETE và cache local (ảnh/video đã dùng `materialize`).
- [ ] **Biến thể ảnh AI**: giữ nguyên prompt nhưng lấy ảnh khác (nonce trong `imageKey` + mapping).
- [ ] Timeline nâng cao: kéo/thả, trim, split, nhiều text layer, track nhạc.
- [ ] Thư viện nhạc có file audio thật + nghe thử; upload nhạc riêng.
- [ ] So sánh version; chính sách restore cho `rejected_auto`/`published`.
- [ ] Kênh đăng bài, xuất bản, đo hiệu quả.
- [ ] Chạy `pnpm test` + `pnpm build` trong CI/môi trường có quyền ghi.

### 0.4 Hạn chế hiện tại

- Video **chưa có tiếng**: chưa có TTS provider; chưa burn chữ/nhạc lên mp4.
- Render luôn dùng khung 9:16; `edit.outputSize` chưa áp vào preset.
- `scene_cache` chưa dùng → mỗi lần render dựng lại toàn bộ cảnh (~1–2s/cảnh).
- Cảnh `ai_clip` chưa có provider sinh clip → render nền màu.
- Text/music mới lưu spec; thư viện nhạc chưa có file audio để phát.
- Font preview dùng Google Fonts; render chưa ánh xạ sang file font.
- R2 cần bucket + API token; cache local (`R2_CACHE_DIR`) dùng cho ffmpeg.
- Timeline mới là dải clip chọn/upload, chưa phải editor kéo-thả đa track.
- Chưa chạy build/test đầy đủ trong phiên gần nhất (sandbox chặn ghi `.nuxt`/`.vite-temp`).


## 1. Dự án làm gì

Công cụ sản xuất video ngắn (TikTok/Reels) bán hàng affiliate, tối ưu cho một người vận hành nhiều kênh:

```
sản phẩm → kịch bản (AI viết / tự viết) → kiểm luật cứng → duyệt kịch bản
        → tạo video → render preview → duyệt → render final → đăng → đo hiệu quả
```

Trạng thái thật của code: **kịch bản + duyệt + render video (preview/final bằng FFmpeg) đã chạy**; còn thiếu **TTS (video chưa có tiếng), burn chữ/nhạc, áp outputSize vào preset** (xem mục 11).

## 2. Cấu trúc monorepo

pnpm workspace (`packages/*`, `apps/*`), Node ≥ 24, `pnpm@12.5.1`, toàn bộ ESM + TypeScript chạy bằng `tsx` (không build step cho backend).

| Đường dẫn | Vai trò | Ghi chú |
|---|---|---|
| `packages/core` | Domain dùng chung: config (zod), logger (pino), DB (Drizzle + Postgres), schema + migrations, storage, providers (LLM/ảnh), spec video + luật cứng, template, script, video (máy trạng thái), temporal client, helper render (ffmpeg args) | Không import Fastify/Nuxt. Export qua `@affilio/core` |
| `apps/api` | REST `/api/*` (Fastify 5), 4 tầng | Cổng dev **3100** |
| `apps/worker` | Temporal worker: workflow (sandbox) + activity (I/O) | 5 workflow, 3 task queue |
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
| `apps/worker/src/workflows.ts` | 5 workflow (deterministic): draft, preview, render final, revise, script write |
| `apps/worker/src/activities.ts` | Toàn bộ I/O: LLM, DB, render, markFailed |

## 3. Hạ tầng chạy cùng nhau

| Thành phần | Dev | Ghi chú |
|---|---|---|
| Postgres 16 | `deploy/docker-compose.dev.yml`, cổng 5432 | DB/user/pass mặc định `affilio` |
| Temporal server | `temporalio/auto-setup`, cổng **7233** | Tự tạo DB `temporal` + `temporal_visibility`, namespace `default` |
| Temporal UI | `temporalio/ui`, http://localhost:**8233** | — |
| Storage | local: `STORAGE_DIR` (tương đối tính từ **gốc repo**); R2: `STORAGE_DRIVER=r2` + `R2_*` | R2 S3-compatible; giữ cache local `R2_CACHE_DIR` cho ffmpeg |
| FFmpeg | `FFMPEG_BIN` (mặc định `ffmpeg`) | Bắt buộc để render; dev cài bằng winget `Gyan.FFmpeg` |
| API / Web / Worker | chạy trực tiếp bằng pnpm (không container ở dev) | 3100 / 3001 / — |

Prod: `deploy/docker-compose.yml` gồm `postgres`, `temporal-schema` (job tạo schema), `temporal`, `temporal-init` (tạo namespace), `temporal-ui`, `api`, `worker`, `web`, `caddy`.

Workflow Deploy chép `deploy/temporal/dynamicconfig.yaml` lên `/opt/affilio/temporal/dynamicconfig.yaml` để Compose mount cấu hình cho Temporal Server.

Script backup truyền file nén `storage` từ container worker tới tiến trình chạy trên VPS. Tiến trình trên VPS ghi file vào `backups/` và đổi tên sau khi nén thành công.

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
                                             + sceneImages (sceneId → URL ảnh) + renders (preview/final)
POST /api/videos/:id/preview {versionId}     dựng preview cho version chưa có mp4 → workflow videoPreview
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
POST  /api/videos/:id/scenes/:sceneId/image/generate {versionId, prompt}  đổi prompt ảnh AI của 1 cảnh → version mới + sinh ảnh ngay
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

### 5.7 Editor & quản lý version (mới)
```
GET  /api/videos/:id/versions                       danh sách version + currentVersionId
GET  /api/videos/:id/versions/:versionId            chi tiết spec/check + sceneImages
POST /api/videos/:id/restore {versionId}            khôi phục version cũ → version mới, pending_review
PATCH /api/videos/:id/edit {versionId, edit}        textLayers/audioTracks/outputSize → version mới
PATCH /api/videos/:id/output-size {versionId,size}  9:16|16:9|1:1|4:5 → version mới
POST /api/videos/:id/scenes/:sceneId/image {versionId,dataUrl}  upload ảnh cảnh
```
- `edit` nằm trong `VideoSpec.edit`, gồm `textLayers[]`, `audioTracks[]`, `outputSize`.
- `scene_image` là asset kind mới; ảnh dedupe theo sha256 và gắn vào `scene.visual.asset_id`.
- Restore/output-size/scene-image cho phép ở `pending_review`, `needs_changes`, `ready`, `failed`; các trạng thái này quay về `pending_review`.
- Sửa text/music chỉ cho `pending_review` (qua panel Chữ & nhạc).

## 6. Bất biến nghiệp vụ (đừng phá)

- Quy tắc dùng chung của video, kịch bản, lượt đăng và kênh nằm trong `packages/core/src/state.ts`. Xem [bản đồ trạng thái](docs/state-machines.md) hoặc chạy `node scripts/states.mjs` để xuất JSON. Worker chỉ render bản cuối khi phiên bản tác vụ khớp cả bản hiện tại và bản đã duyệt.
- **Máy trạng thái video**: 14 trạng thái trong `VIDEO_TRANSITIONS`; mọi chuyển trạng thái phải qua `transitionVideo` (có điều kiện `from`). Không `update video set status` trực tiếp. `failed` được chuyển sang `approved` (duyệt lại) và `pending_review` (khôi phục/đổi size/ảnh).
- **Máy trạng thái kịch bản**: `writing → ready|failed`, `ready|failed → writing|archived`; qua `transitionScript`.
- **Append-only**: `script_version`, `video_version`, `review` chỉ INSERT. `version_no` unique theo cha; `spec_hash` để so sánh/không tạo bản trùng.
- **Template bất biến theo version**: sửa = thêm version mới; `id+version` là PK. Kịch bản/video lưu `template_id` + `template_version`.
- **Idempotency workflow**: `workflowId` cố định theo đối tượng (`video.draft:<videoId>`, `video.preview:<versionId>`, `script.write:<scriptId>:<version|initial>`, `video.render_final:<versionId>`, `video.revise:<versionId>:<sceneId>`), chính sách `USE_EXISTING` + `ALLOW_DUPLICATE_FAILED_ONLY`.
- **Luật cứng** (`checkHardRules`) luôn chạy: `duration_range` 8–90s, `affiliate_link`, `ai_label`, `no_overclaim` (danh sách cụm cấm), `product_image_owner`, `mascot_within_scene`, `ai_clip_limit` (≤2 clip, ≤5s/clip). Cảnh `demo`/`proof` **bắt buộc** visual `image` + `asset_id` thật.
- **Cache & dedupe**: `sceneHash` (narration + voice + visual + motion + mascot + subtitle + duration + preset + presetVersion) → `scene_cache`; `asset` dedupe theo `(workspace_id, sha256)`; `product_image` unique `(product_id, asset_id)` và partial unique "một ảnh chính/sản phẩm". Ảnh cảnh upload cũng dedupe theo sha và dùng asset kind `scene_image`.
- **Version & restore**: `video_version` append-only; restore tạo version mới (`source='restore'`), không sửa/xoá bản cũ; version mới chưa được duyệt nên phải duyệt lại trước khi render final.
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
- **Không tự commit, không tự push.** Mọi lần `git commit` hoặc `git push` (kể cả `--force-with-lease`, sửa lịch sử) phải hỏi và được người dùng đồng ý trước. Sửa code xong thì báo diff + kiểm chứng, chờ duyệt.
- **Không tự ý xoá/đổi dữ liệu thật**: DB dev, volume Postgres, thư mục storage, template/asset đang dùng. Thao tác phá huỷ phải hỏi trước.
- **Không chiếm tài nguyên đang chạy**: kiểm tra cổng 3100/3001 trước khi chạy dev server; không kill tiến trình của người dùng.
- Khi bí mật (`.env`, token CF, mật khẩu DB) — không in ra, không commit; `.env` đã nằm trong `.gitignore`.
- Báo cáo ngắn gọn: đã đổi gì (file + hành vi), kiểm chứng bằng gì (lệnh + kết quả), còn gì chưa làm / cần quyết.

## 11. Phần CHƯA hoàn thiện (đừng nói là đã có)

| Phần | Hiện trạng |
|---|---|
| Render video | ✅ **Đã chạy thật**: preview 540×960@25 và final 1080×1920@30 bằng FFmpeg; ghi `render` + `asset(kind=render)` |
| Preview trong hộp duyệt | ✅ Phát `<video>` từ `renders.preview/final`; version chưa có mp4 tự gọi `POST /videos/:id/preview` |
| Helper render | ✅ Đã dùng trong activity: `buildImageSceneArgs`, `motionFilter`, `buildColorSceneArgs`, `buildConcatArgs`, `writeConcatList`, `runFfmpeg` |
| Concat + nhạc + phụ đề | Concat đã có (hard cut `-c copy`); **chưa có nhạc/phụ đề/transition `xfade`** |
| Ảnh AI | ✅ Đã đưa vào FFmpeg qua `ensureSceneImages` (Cloudflare flux; flux-2 dùng multipart); chưa có "biến thể cùng prompt" |
| TTS | Chỉ có interface `TtsProvider`, **chưa có implementation** → video chưa có tiếng |
| Editor text/music/outputSize | Đã lưu trong `spec.edit` và tạo version; **chưa burn chữ/nhạc, chưa áp dụng size vào render** |
| Upload ảnh cảnh | Đã có API + UI timeline, gắn asset `scene_image`; video ready/failed quay về chờ duyệt |
| `scene_cache` | Có bảng nhưng **chưa dùng** → render lại toàn bộ cảnh mỗi lần |
| `render` + `asset kind=render` | ✅ Đã ghi (preview/final, preset_version=1) |
| Lưu trữ R2 | Đã có driver R2 + cache local; render dùng `storage.materialize()`; chưa test với bucket thật |
| Lịch sử/khôi phục version | Đã có tab phiên bản và restore append-only; chưa hỗ trợ `rejected_auto`/`published` |
| Kênh (channel) | ✅ Đã có bảng `channel` + API `/api/channels` + trang `/channels` |
| Lô, thử nghiệm, xuất bản, đo lường, hook template | Có bảng, **chưa có luồng/API** |
| Template do người dùng tạo | ✅ Đã có API tạo bản riêng (`POST /api/templates`, append-only, version 1); **chưa có sửa/xoá** mẫu đã tạo |
| `jobs` (hàng đợi Postgres) | Còn code + bảng nhưng đã thay bằng Temporal (`@deprecated`) |

## 12. Checklist khi thêm một tính năng

1. Xác định tầng cần sửa: schema → core domain → API (route/controller/service/repository) → worker (workflow/activity) → web (api module/type/composable/page).
2. Schema: `schema.ts` → `pnpm db:generate` → seed nếu là dữ liệu hệ thống → test.
3. Core: hàm thuần/transaction trả outcome, tái dùng helper hiện có (`checkHardRules`, `productImageIds`, `templateContentFor`, `product_image`, `sceneHash`, …).
4. API: schema zod → service map `reason` → `AppError` → controller mỏng → route mới.
5. Worker: nếu là việc dài → workflow mới (đăng ký `WORKFLOW_TYPES` + `workflowId` idempotent + activity idempotent).
6. Web: `api/<resource>.ts` + type trong `types.ts` + composable nếu state dùng chung + UI dùng class sẵn có.
7. Chạy mục 9, cập nhật README (lệnh/biến env mới) và chính file này nếu kiến trúc đổi.
