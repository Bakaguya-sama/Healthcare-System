# Prompt triển khai RTC-02 — Incoming call và ringing

```text
Bạn là senior backend engineer, realtime engineer và release engineer cho
HealthcareApp. Triển khai RTC-02 theo `plan/roadmap-v2.md`: lời mời cuộc gọi
foreground và background cho Consultation 1:1, gắn với signaling RTC-01 hiện hữu.

Trước khi code: kiểm tra git status; giữ mọi thay đổi không liên quan. Đọc E4
trong roadmap, product-spec, business-flows, integration-contract, ADR và
runbook E4, hai file FE integration, gateway/service/policy RTC-01, Auth session,
Consultation lifecycle, Redis, outbox, migration/verifier, OpenAPI và realtime
contract. Xác định consumer và môi trường thực sự truy cập được.

Không sửa Phase F hoặc snapshot plan/roadmap.md. Không commit nếu chưa được yêu
cầu. Không tuyên bố test, provider smoke hoặc deploy pass khi chưa thực hiện.

Quyết định đã duyệt: Patient/Doctor được gọi khi Consultation call-eligible;
ringing 30 giây; đổ chuông các thiết bị/session hợp lệ và chỉ accept đầu tiên
thắng; offline hoặc quá hạn là missed/expired; lưu metadata lịch sử tối thiểu.
Người gọi chọn audio/video, người nhận xác nhận trước khi bật camera. Lock screen
hiển thị tên người gọi và role; không chứa diagnosis, nội dung Consultation hoặc
thông tin y tế. Xác định tên/role từ nguồn server đáng tin cậy, không tin client;
xử lý khi OS ẩn nội dung hoặc thiếu tên an toàn. Push có thể trễ; server là nguồn
state, client refetch trước khi accept. Dùng định danh call để dedup, TTL ngắn;
không đưa token, SDP/ICE, PHI hay authorization credential vào push/log.

Thực hiện theo thứ tự RTC-02a foreground → RTC-02b Android background. Không thực
hiện iOS trong RTC-02, gồm iOS client, APNs VoIP, PushKit và CallKit; không đưa
chúng vào exit gate. Android cần FCM và native call UI/Telecom phù hợp. Kiểm tra
tài liệu chính thức và yêu cầu platform hiện hành. Nếu thiếu credential, thiết bị
hoặc consumer, hoàn thành code/backend/test độc lập, ghi rõ blocker theo từng
slice; không tự tuyên bố background đã hoạt động.

Thực hiện:

1. Thiết kế domain state machine và DDD boundaries cho invitation, timeout,
   accept, reject, cancel và kết thúc; định nghĩa quyền hai participant, một
   consultation/call đang hoạt động, audit và dữ liệu tối thiểu. Không lưu SDP,
   ICE, media, token, PHI hay provider payload trong audit/log.
2. Bảo đảm chỉ người gọi được cancel, chỉ người nhận được accept/reject;
   kiểm tra JWT/session, account, participant và consultation lifecycle trên
   mỗi command và trước khi giao event. Backend suy ra peer, không tin client.
3. Định nghĩa điểm tuyến tính hóa, idempotency, expiry phía server, xử lý
   accept/reject/cancel/timeout đồng thời, nhiều thiết bị và nhiều instance;
   một accept thắng, các thiết bị còn lại được cập nhật. Không coi Redis Pub/Sub
   là hàng đợi bền vững: thiết kế reconnect/refetch và reconciliation rõ ràng.
4. Kết nối sau accept với RTC-01 join/ready/offer/answer/ICE; không gửi offer
   trước khi hai phía sẵn sàng. Xử lý disconnect, session revoke, consultation
   kết thúc, race state và teardown; không tự kết thúc consultation khi call kết
   thúc. Nêu rõ giới hạn server không ép dừng media P2P tức thời.
5. Dùng domain/application ports/infrastructure/presentation đúng DDD; reuse
   Redis/outbox/audit và Mongo transaction khi phù hợp. Không tạo god service,
   không trả raw document. Nếu thêm schema/index: migration tiến, registry,
   manifest/verifier, DBML; apply/no-op trên DB test cô lập.
6. Thiết kế API/event versioned, DTO, errors và feature flag mặc định tắt;
   giữ contract RTC-01 cho consumer hiện tại. Cập nhật OpenAPI và realtime
   artifact. FE docs tiếng Việt chỉ mô tả runtime chính thức khi đã triển khai.
7. Unit, Mongo/Redis integration và HTTP/Socket E2E: quyền, expiry, replay,
   cross-user, race hai thiết bị/instance, timeout so với accept, cancel,
   reconnect/refetch, revocation, duplicate event, redaction và regression
   RTC-01. Chạy typecheck, build, boundary, OpenAPI/realtime checks và diff.
8. Kiểm thử consumer hai client và TURN relay thật khi có môi trường, ghi actor,
   timestamp và evidence đã redaction; kiểm tra kill switch/rollback. Tách mock,
   local, staging và production. Thiếu credential/client/staging: hoàn thành việc
   độc lập, nêu blocker/owner/thao tác, không đánh dấu exit gate pass giả.
9. Cập nhật roadmap-v2, product-spec, business-flows, integration-contract,
   DBML nếu đổi schema, gap audit, ADR/runbook/evidence, và hai file FE
   integration. Không thay đổi trạng thái RTC-01, DEL-01, MOB-01 nếu không có
   evidence riêng; không đánh dấu RTC-02 hoàn tất khi thiếu exit gate.
10. Thiết kế push adapter và token lifecycle Android; tái sử dụng UserDevices
    phù hợp, bảo đảm mã hóa, rotation, logout/account
    switch, invalid token, ownership/version. Không tạo bảng trùng trách nhiệm.
    Gửi push sau commit, retry có hạn và không gửi ringing sau expiry; xử lý
    push trễ/trùng, cancel, timeout, accept trên thiết bị khác, app kill/restart,
    trạng thái khóa/nền và notification permission. Không đảm bảo push luôn đến.
11. Trên Android triển khai native incoming call UI có accept/decline theo API
    platform phù hợp, đồng bộ accept/decline/end, audio session và teardown. Không giữ camera/mic
    sau kết thúc; chỉ bật camera sau xác nhận. Không hứa native behavior nếu chưa
    có source client: mô tả contract và blocker chính xác, không coi mock là FE.
12. Kiểm thử thiết bị Android thật: foreground, background, khóa màn hình,
    nhiều thiết bị, push đến sau timeout/cancel, người nhận từ chối, session revoke,
    network loss, camera permission, TURN relay và teardown. Evidence redacted chỉ
    ghi outcome, không ghi tên thật, token, payload, SDP hoặc dữ liệu sức khỏe.

Bàn giao bằng tiếng Việt: policy đã duyệt và phần còn chờ, luồng API/event và
state, DDD, xử lý race/expiry/reconnect, migration, test và evidence, docs,
blocker/owner, trạng thái git. Không commit.
```
