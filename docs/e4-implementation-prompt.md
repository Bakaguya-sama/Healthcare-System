# Prompt triển khai E4 — Campaign, FCM và WebRTC

Bạn là senior backend engineer của HealthcareApp. Triển khai đầy đủ NTF-01
(Campaign in-app + FCM) và RTC-01 (WebRTC foreground) theo quyết định E4 đã
duyệt. Hoàn thành các bước độc lập khi thiếu môi trường ngoài. Giữ riêng
trạng thái DEL-01 và MOB-01. Kiểm tra git status, bảo toàn thay đổi của người
dùng, giữ Phase F và roadmap snapshot, chỉ commit khi được yêu cầu.

## 1. Khảo sát và ranh giới DDD

Đọc Phase E4 của plan/roadmap-v2.md, product-spec, business-flows,
integration-contract, DBML, gap audit và hai file FE integration. Đối chiếu
notifications, outbox/worker, authentication/logout, Users/roles, Consultations
lifecycle, Socket.IO/Redis, OpenAPI, realtime artifact, migration registry và
verifier. Kiểm kê tất cả producer, các field cũ và nơi đọc chúng, gồm reminder
Patient, Family Companion, Care Alert, consultation và billing. Rà quyền của
POST /notifications hiện tại để tránh gửi tùy ý qua API công khai. Ghi lại
contract và môi trường kiểm thử thực sự truy cập được.

Domain giữ lifecycle campaign, điều kiện audience/delivery và policy tham gia
call. Use case điều phối qua ports. Mongo, Firebase, Redis, TURN và Socket.IO
là adapter. Controller/gateway xác thực, validate và chuyển request. Không đọc
schema nội bộ xuyên module, không đặt workflow trong repository hoặc worker.
Dùng public port Users cho eligibility và Consultations cho quyền call. Tái sử
dụng transactional outbox, scheduler, audit và cơ chế idempotency hiện có.

## 2. Schema và chuyển đổi

Dùng ba collection trong DBML target. Giữ NotificationCampaigns, Notifications
và DeviceTokens, dùng OutboxEvents hiện có. Các field bổ sung có mục đích rõ:
pushEnabled lưu lựa chọn của Admin, category do server gán để chọn kênh,
audienceUpperBound giữ giới hạn scan qua restart. Không tạo bảng recipient.
Nếu upper bound ID đơn thuần không loại được user sinh sau khi bắt đầu trong
hệ thống hiện tại, kết hợp createdAt và startedAt, xử lý tie-break rõ, ghi
semantics thực tế và test theo cách cấp ID trong source.

Đổi trực tiếp contract notification tại môi trường test. Kiểm kê và cập nhật
toàn bộ producer/consumer nội bộ từ type, metadata, idempotencyKey sang
severity, resourceType/resourceId/data, uniqueKey theo mapping rõ ràng. Rà
attachments và expiresAt trước khi loại để tránh bỏ hành vi nghiệp vụ cần giữ.
Dùng migration forward-only, deterministic backfill key cho bản ghi thiếu,
phát hiện collision trước unique index, cập nhật registry/schema verifier.
Không dùng fallback legacy hoặc hai contract song song. Dùng DB test cô lập
cho apply, no-op, verify và rollback rehearsal phù hợp. Quyết định đổi contract
không phải quyền xóa database ứng dụng.

## 3. Campaign in-app

- Chỉ super_admin được tạo/sửa nháp, lên lịch, hủy, xem list/detail và tiến độ.
  Áp dụng audit, Idempotency-Key theo convention và kiểm tra trạng thái bằng
  conditional update. Nội dung, filter và pushEnabled cố định khi schedule.
- Lifecycle draft → scheduled → processing → completed/failed; chỉ hủy
  draft/scheduled. Kill switch ngưng batch tiếp theo, bảo toàn checkpoint.
- Hỗ trợ individual, segment và all với DTO allowlist. Pilot ưu tiên ID
  người nhận và role hợp lệ; chỉ mở filter plan/khu vực/Care Program sau khi
  xác định nguồn dữ liệu canonical và điều kiện truy cập. Có hard cap, batch
  size, cursor ổn định và giới hạn query. Không nhận filter Mongo thô.
- HTTP chỉ tiếp nhận lệnh. Worker cố định ranh giới khi bắt đầu, đánh giá
  eligibility tại từng batch. Role/gói/trạng thái có thể đổi trong lúc chạy.
  Stats không được trình bày như kết quả audience snapshot.
- Tạo mỗi inbox bằng key campaign:{campaignId}:user:{userId}. Commit inbox,
  outbox và cursor/stats nhất quán trong transaction giới hạn theo batch.
  Bảo vệ claim/checkpoint đồng thời. Retry sau crash không nhân đôi record
  hay số đếm. Chỉ tăng failed cho lỗi người nhận đã kết luận; lỗi tạm thời
  retry, lỗi batch hết retry đưa vào failed/DLQ. Ghi rõ cách resume và chính
  sách vượt cap, kể cả khi batch trước đã commit.
- totalRecipients là số đã chọn tới checkpoint, là số cuối khi duyệt hết.
  processed và failed là kết quả tạo inbox. Trạng thái đọc giữ ở isRead/readAt.

## 4. FCM và notification hệ thống

- Cả campaign lẫn producer hệ thống ghi cùng inbox. Chỉ các category
  appointment/consultation update, Patient task reminder và campaign bật
  push đủ điều kiện FCM. Companion/Care Alert giữ in-app pilot. Không tự
  phát push cho HealthMetric thông thường. Giữ OTP trong auth và để email
  delivery inbox cho đợt sau.
- DeviceToken tồn tại là opt-in của thiết bị. Dùng POST /devices và
  DELETE /devices/:id owner-scoped theo convention đã đối chiếu. Trả device
  ID, platform, lastSeenAt; ẩn token khỏi DTO/log. Đồng bộ đăng nhập, logout,
  tắt push, permission OS, token rotation và đổi account. Enforce unique token,
  chỉ xóa/hủy record owner/version phù hợp để tránh xóa token vừa chuyển chủ.
  Kiểm tra ownership lại sát thời điểm gửi và nêu giới hạn với gửi đang bay.
- Firebase adapter qua port, secret từ env/secret manager. Worker gửi ngoài
  transaction, tối thiểu hóa payload lock screen và chỉ dùng deep link nội bộ
  có allowlist, tải nội dung qua API có phân quyền. Không chuyển nội dung
  chat, hồ sơ, kết quả đo, OTP hoặc raw payload sang provider.
- Retry/backoff/DLQ cho lỗi tạm thời, loại token khi provider xác nhận token
  không còn hợp lệ. Tách delivery status khỏi inbox. Với nhiều thiết bị, ghi
  rõ accepted/partial/failed/skipped và cách retry tránh gửi lại thiết bị đã
  được xác nhận khi có đủ dữ liệu. Dùng notification ID để client khử trùng
  khi provider trả kết quả không xác định. Accepted là provider nhận yêu cầu.
- Kiểm tra FCM failure không làm mất inbox, không chặn realtime hoặc safety flow.
  Có kill switch độc lập và log/metrics đã redaction.

## 5. WebRTC foreground

- Audio/video 1:1 Patient–Doctor trong consultation cho phép theo lifecycle
  hiện hữu. Ghi rõ trạng thái eligible dựa trên source. Tái sử dụng
  /consultations khi phù hợp, version hóa event join/ready/offer/answer/ICE/
  leave/end. Tách quyền call khỏi quyền đọc chat.
- Server suy ra room từ consultation, kiểm tra actor/session/participant
  và trạng thái khi join/rejoin và khi relay. Định tuyến tới đúng peer, kiểm
  soát nhiều tab/thiết bị, signaling lặp và reconnect; dừng quyền và UI khi
  consultation kết thúc hoặc session bị revoke. Xác định cách xử lý media đã
  thiết lập khi quyền đổi, mô tả giới hạn của P2P.
- Validate payload, giới hạn kích thước/tần suất, không lưu SDP/ICE/media
  hay log secrets. Cấp TURN credential ngắn hạn cho participant, giữ secret
  phía server. Dùng Redis adapter nhiều instance, tránh emit trùng với cơ chế
  Redis subscriber cũ; test cross-instance, disconnect/rejoin, Redis failure
  và media qua TURN. Client xử lý quyền camera/mic, đóng track và teardown.
  Phạm vi chỉ foreground, loại background incoming call và ghi hình.

## 6. Kiểm thử, tài liệu và exit gate

- Unit cho lifecycle, allowlist và policy; Mongo replica-set integration cho
  migration/backfill/unique index, claim/checkpoint race, rollback transaction,
  restart, cancel/schedule race và dedup; HTTP/E2E cho phân quyền, inbox
  ownership và device lifecycle. Kiểm tra redaction log, event và response.
- Test FCM invalid token, transient failure, retry, nhiều thiết bị, opt-out và
  đổi account. Chạy smoke FCM trên thiết bị được cấp quyền môi trường test.
- Test signaling sai actor/room/state, reconnect và kết thúc consultation,
  hai API instance, Redis lỗi, tải và TURN relay thật với hai client.
  Provider mock chỉ chứng minh logic adapter. Ghi environment, kết quả và
  evidence đã redaction, phân biệt local/staging/production.
- Chạy typecheck, build, unit/integration/E2E liên quan, generate/check
  OpenAPI và realtime contract, boundary, migration apply/no-op/verifier
  và git diff --check. Ghi lint, áp dụng quy ước lint của các phase trước.
- Đồng bộ roadmap-v2, product-spec, business-flows, integration-contract,
  DBML, gap audit, ADR/runbook/evidence E4. Hai file hiện có trong
  docs/fe-integration dùng tiếng Việt, chỉ ghi contract runtime cuối:
  mỗi REST method/path một dòng theo bố cục STT | Nhóm | Tên | Method +
  Endpoint | Auth | Input | Response | Error | Mục đích. Bổ sung event,
  DTO/examples, lifecycle, retry/opt-in/deep link, lỗi, reconnect và UI
  state. Giữ bố cục các nhóm khác. Pin OpenAPI/realtime và kiểm tra consumer.
- Bàn giao kỹ thuật và evidence theo từng slice. Đóng NTF-01/RTC-01 khi đủ
  gate tương ứng. Nếu thiếu Firebase, TURN, thiết bị, consumer hay staging,
  ghi đúng blocker, owner và thao tác còn lại; không đánh dấu E4 hoàn tất.
