# Bản đồ trạng thái Affilio

Dùng `node scripts/states.mjs` từ thư mục gốc với Node 24 trở lên để lấy JSON về video, kịch bản, lượt đăng và kênh. Lệnh đọc [quy tắc dùng chung](../packages/core/src/state.ts) trực tiếp, không mở DB hay chạy workflow. Các khóa mô tả điều kiện theo trạng thái. Khi thực hiện thao tác, API còn đối chiếu workspace, phiên bản, tài nguyên và luật nghiệp vụ.

Bản đồ dưới đây nhóm theo đối tượng, sự kiện và nơi quyết định. Phạm vi rà soát tĩnh gồm `apps/{web,api,worker,cli}` và `packages/core/src`. Một luồng được tính khi lịch sử sự kiện thay đổi thao tác có thể thực hiện hoặc kết quả được phép ghi. Các bộ lọc, hộp thoại và yêu cầu tải dùng cùng cơ chế được nhóm lại. Không suy diễn luồng đang chạy chỉ từ enum trong schema, dữ liệu mẫu hoặc hành vi bên trong thư viện.

## Nghiệp vụ và công việc nền

Đường dẫn trong cột cuối tính từ `packages/core/src` nếu không bắt đầu bằng `apps/`.

| Luồng | Điều kiện, sự kiện và kết quả | Nơi tra cứu |
|---|---|---|
| Sản phẩm | Tạo → sửa → lưu trữ bằng `archivedAt`. Truy vấn danh sách và tạo nháp loại sản phẩm đã lưu trữ. | `apps/api/src/repositories/product.repository.ts`, `video/draft.ts` |
| Ảnh sản phẩm | Ảnh đầu mặc định là ảnh chính. Đổi ảnh chính gỡ cờ cũ trong transaction. Ảnh đại diện dự phòng theo thứ tự. | `apps/api/src/services/product-image.service.ts`, `apps/api/src/repositories/product-image.repository.ts` |
| Tải ảnh và clip | Xin URL → PUT → xác nhận. Xin URL hoặc PUT lỗi có thể dùng API trung gian. Xác nhận lỗi phải trả lỗi để tránh ghi trùng. | `apps/web/app/utils/upload.ts`, `apps/api/src/services/upload.service.ts`, `video.service.ts` |
| Tệp cục bộ và R2 | Đọc cache → thiếu thì tải → lưu cache. Ghi R2 trước khi cập nhật cache. Tệp thiếu khác lỗi truyền dữ liệu. | `storage/index.ts`, `storage/keys.ts` |
| Định dạng | Khởi tạo hệ thống hoặc tạo riêng ở `active`. Tra cứu chọn bản active mới nhất, video ghi lại phiên bản. | `template/index.ts` |
| Kịch bản | Viết tay bắt đầu ở `ready`. AI bắt đầu ở `writing`, kết thúc ở `ready` hoặc `failed`. Có thể viết lại hoặc lưu trữ từ cả hai. Bản đã lưu trữ dừng. | `state.ts#SCRIPT_TRANSITIONS`, `script/index.ts` |
| Phiên bản kịch bản | Sửa bản hiện tại khi sẵn sàng. Nội dung không đổi giữ nguyên phiên bản. Tạo video kiểm lại luật, sao chép spec và lưu liên kết nguồn. | `script/index.ts` |
| Tạo nháp và kiểm luật | AI đi từ `queued` qua `drafting` tới `auto_check`. Từ kịch bản đã xác nhận bắt đầu ngay ở `auto_check`. Luật không đạt loại nháp AI. Bản xác nhận vẫn dựng preview và giữ kết quả kiểm tra. | `state.ts#draftOutcome`, `apps/worker/src/activities.ts#draftVideo` |
| Phiên bản video | Khóa dòng khi lưu, so nội dung, dùng lại bản trùng khi cho phép. Khôi phục, đổi giọng, ảnh, clip hoặc tỉ lệ có thể đưa video về chờ duyệt. | `video/index.ts#createVersion`, `restoreVideoVersion` |
| Sửa cảnh | Kiểm tra phiên bản, cảnh và khóa. Sửa tay hoặc đổi lớp phủ khi chờ duyệt. Nhờ AI sửa đi qua `needs_changes → revising → auto_check → previewing`. Nếu không khởi động được việc sửa, quay về chờ duyệt. | `spec/patch.ts`, `video/index.ts#requestSceneRevision`, `apps/worker/src/activities.ts` |
| Duyệt | Đối chiếu bản đang xem trong transaction. Bản lỗi còn phiên bản chỉ được duyệt lại. Từ chối có thể xóa nháp, giữ video có lịch sử đăng hoặc thử nghiệm. Ghi chú gắn với cảnh và phiên bản. | `video/index.ts#reviewVideo`, `apps/api/src/services/video.service.ts`, `apps/cli/src/main.ts` |
| Preview | Dựng lần đầu ở `previewing`, dựng lại ở `pending_review`. Bản cũ có thể dùng để xem tạm. Kiểm tra lại phiên bản khi hoàn tất. | `apps/worker/src/activities.ts#renderPreview`, `apps/web/app/stores/review.ts#watchPreview` |
| Render cuối | `approved → rendering → ready`. Lần đầu và lần thử lại đều phải khớp mã phiên bản tác vụ, hiện tại và đã duyệt. Kết quả muộn không đổi trạng thái phiên bản mới. | `state.ts#canRunFinalRender`, `video/index.ts#transitionVideo` |
| Cache dựng phim | Tìm theo nội dung và preset, kiểm tra tệp còn tồn tại. Trúng cache thì gắn kết quả, thiếu thì tạo ảnh, âm thanh, dựng và lưu. | `render/cache.ts`, `render/images.ts`, `render/audio.ts`, `apps/worker/src/activities.ts` |
| Hạn mức AI | Giữ chỗ → gọi → quyết toán hoặc hoàn chỗ khi lỗi. Không đủ hạn mức trả `retryAt`, workflow đợi rồi thử lại. | `providers/index.ts#callProvider`, `apps/worker/src/workflows.ts` |
| Điều phối Temporal | ID theo đối tượng hoặc phiên bản. Dùng lại workflow đang chạy, cho phép chạy lại sau thất bại. Phân biệt hoãn, bỏ qua, lỗi có retry và kết thúc. | `temporal/{shared,index}.ts`, `apps/worker/src/{workflows,types}.ts` |
| Kênh | Kết nối hoặc cập nhật → lưu trữ, khôi phục hoặc ngắt. Chỉ đăng trực tiếp lên kênh Facebook còn kết nối và chưa lưu trữ. | `publish/publications.ts`, `state.ts#canPublishToChannel` |
| Kết nối Facebook | Bắt đầu → quay lại → đổi mã → lấy Page → lưu kênh. Có nhánh hủy, lỗi từng bước và không có Page. Web xử lý kết quả rồi dọn query. | `apps/api/src/services/publish.service.ts`, `apps/web/app/composables/useFacebookConnectionResult.ts` |
| Lượt đăng | Video `ready` hoặc `published` cần bản final có asset. Trước `finish`, worker lưu ID video, ID phiên upload và chuyển sang `uploading`. Nếu Meta trả `80001` ở `finish`, Temporal đợi theo header giới hạn rồi gửi lại `finish` cho cùng phiên. Kết quả chưa rõ → `needs_confirmation`, các lần thử sau chỉ kiểm tra ID video. Facebook xác nhận hoặc người dùng nhập link → `published`. | `state.ts#PUBLICATION_EVENTS`, `publish/publications.ts`, `apps/worker/src/publish.ts` |
| Đo lường | Ghi từng snapshot theo mốc của lượt đăng. Báo cáo dùng phép tổng hợp theo kênh và khoảng thời gian. | `publish/metrics.ts#addMetricSnapshot`, `apps/web/app/pages/metrics.vue` |
| Vòng đời dịch vụ | Khởi động → nhận việc → dừng và đóng kết nối. Readiness của API kiểm tra DB. Worker dừng các hàng đợi còn chạy khi có lỗi. | `apps/api/src/server.ts`, `apps/api/src/services/health.service.ts`, `apps/worker/src/main.ts` |

## Trạng thái giao diện và đồng bộ

Các đường dẫn dưới đây tính từ `apps/web/app`.

| Luồng | Trạng thái và cách xử lý | Nơi tra cứu |
|---|---|---|
| Hộp duyệt | `idle → loading → loaded / error`. Chỉ hiện trống khi tải thành công. Gộp yêu cầu đồng thời, chia nhóm chờ duyệt, lỗi, render và còn lại. | `stores/review.ts#refreshInbox`, `pages/review.vue` |
| Điều hướng và lịch sử | Query chọn video → tải chi tiết và danh sách phiên bản → mở/đóng từng bản. Mỗi tài nguyên có bộ đếm riêng để bỏ qua phản hồi cũ kể cả A → B → A. | `utils/latestRequest.ts`, `components/review/ReviewVersionHistory.vue` |
| Thao tác duyệt | Rảnh hoặc một `ReviewOperation`. Các cờ bận và mã cảnh suy ra từ thao tác. Đổi phiên bản hủy quyết định đang chờ xác nhận. | `stores/review.ts`, `pages/review.vue` |
| Duyệt hàng loạt | Chọn tất cả chỉ áp dụng bản chờ duyệt. Lỗi chọn riêng. Đổi phiên bản bỏ chọn. Sau xác nhận xử lý từng mục và tổng hợp thành công, thất bại. | `components/review/ReviewInboxList.vue`, `stores/review.ts#approveSelected` |
| Preview chưa có tệp | Theo dõi từng phiên bản, kiểm tra mỗi 2,5 giây, yêu cầu dự phòng một lần, dừng khi có kết quả, đổi bản, rời trạng thái phù hợp hoặc hết lượt. | `stores/review.ts#watchPreview` |
| Cảnh và timeline | Chọn cảnh gây seek. Playback cập nhật highlight, bỏ qua khi đang seek. Bản nháp thoại, chuyển động, prompt, chữ và nhạc phụ thuộc phiên bản. | `components/review/{ReviewVideoPreview,SceneTimeline,SceneEditorList,ReviewOverlayPanel}.vue` |
| SSE | DB thông báo → API phát theo workspace → trang gộp sự kiện rồi tải lại. Theo dõi duyệt mở kết nối khi cần, đồng bộ khi mở lại, bỏ qua kết quả cũ, ngừng khi xong hoặc sau 45 phút. | `composables/{useRealtimeEvents,useApprovalWatch}.ts`, `apps/api/src/realtime/bus.ts` |
| Danh sách và lọc | Tải lần đầu, đổi lọc, tải thêm, làm mới nền, lỗi và thử lại. Video, kênh và hộp duyệt dùng query. Kịch bản có debounce và polling khi AI còn viết. | `pages/{videos/index,scripts/index,channels,index,metrics}.vue`, `composables/useChannels.ts` |
| Thư viện sản phẩm | Gộp tải ban đầu, phân trang, thêm, sửa, tải ảnh và lưu trữ. Clip cục bộ có vòng đời riêng. | `composables/useProductLibrary.ts`, `components/product/`, `pages/products.vue` |
| Soạn kịch bản và định dạng | Mở bản có sẵn hoặc tạo mới → chọn mẫu, nhập cảnh → lưu, viết lại hoặc lưu trữ. Thay mẫu giữ lời thoại tương ứng. | `components/script/ScriptEditorDialog.vue`, `components/template/CreateTemplateDialog.vue` |
| Tạo hàng loạt | Mở popup có lựa chọn sẵn → chọn nguồn AI hoặc kịch bản → gửi → tổng hợp thành công một phần hoặc toàn bộ. Số bản tạo thành công kích hoạt tải lại. | `stores/videoCreate.ts`, `components/video/CreateVideoDialog.vue`, `components/script/AiScriptForm.vue` |
| Quản lý kênh | Kết nối, sửa hồ sơ, mở gợi ý sản phẩm, lưu trữ hoặc khôi phục. Danh sách kênh hoạt động và kênh được phép đăng có điều kiện khác nhau. | `pages/channels.vue`, `components/channel/` |
| Đăng nhiều kênh và đăng tay | Giữ caption khi làm mới cùng video. Chốt dữ liệu khi gửi. Bỏ chọn kênh đã nhận yêu cầu, báo số đã gửi khi lỗi. Đăng tay tạo lượt rồi xác nhận URL. Lịch sử gồm cả lượt đang xử lý. | `pages/publishing.vue`, `api/publish.ts` |
| Giao diện dùng chung | Modal và drawer theo ngăn xếp. Xác nhận mới hủy yêu cầu cũ. Toast tự đóng. Select, sidebar và chủ đề có trạng thái riêng. | `utils/modalStack.ts`, `components/base/`, `composables/{useConfirm,useMessage,useTheme}.ts`, `layouts/default.vue` |

## Giới hạn và kiểm tra khi thay đổi

- [Schema](../packages/core/src/db/schema.ts) còn khai báo trạng thái cho `batch`, `batchItem`, `jobs` cũ, `hookTemplate`, `experiment`, `reviewNote` và `render`. Chưa thấy đủ đường ghi cho mọi giá trị. Ví dụ worker hiện lưu render thành công ở `done`. Không tự kích hoạt các đường chuyển chỉ vì schema có giá trị đó.
- Trạng thái video và lượt đăng tách riêng. Điều kiện ghi DB chặn kết quả muộn, nhưng không bảo đảm nền tảng bên ngoài chỉ nhận một lần khi mất phản hồi. Nếu mất kết nối lúc khởi động Temporal, đối chiếu ID workflow trước khi tạo lại. Việc ghi DB và khởi động workflow vẫn là hai bước.
- Khi thêm trạng thái, sửa [quy tắc](../packages/core/src/state.ts), nhãn trong [types.ts](../apps/web/app/types.ts), điều kiện SQL và nơi phát SSE liên quan. Giữ module dùng chung độc lập với Node và DB vì Nuxt nạp trực tiếp.
- Kiểm tra nhanh bằng `pnpm test`, `pnpm typecheck`, `pnpm lint` và `pnpm build`. Các ca trọng tâm nằm ở [quy tắc](../packages/core/src/state.test.ts), [workflow](../apps/worker/src/workflows.test.ts), [hộp duyệt](../apps/web/test/review.test.ts) và [SSE](../apps/web/test/approvalWatch.test.ts).
