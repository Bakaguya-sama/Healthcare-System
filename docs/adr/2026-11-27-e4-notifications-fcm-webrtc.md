# ADR: Notification campaign, FCM và WebRTC foreground

- Ngày: 27/11/2026
- Trạng thái: Đã duyệt cho phạm vi NTF-01 và RTC-01; rollout còn chờ evidence môi trường ngoài
- Phạm vi: E4 NTF-01 (campaign/in-app/FCM) và RTC-01 (cuộc gọi foreground)

## Bối cảnh

HealthcareApp đã có inbox in-app và outbox. E4 cần thêm campaign có fan-out an toàn, push opt-in theo thiết bị và signaling cuộc gọi Consultation. DEL-01 (Web Patient/Doctor/Admin và Payment Return consumer) và MOB-01 (ứng dụng mobile) được theo dõi riêng; việc backend có contract không đồng nghĩa các consumer đã triển khai.

## Quyết định

### Notification và campaign

1. Dùng ba collection runtime `notificationcampaigns`, `notifications` và `userdevices`; dùng `OutboxEvents` hiện có. Không tạo collection recipient. Migration chuyển record `devicetokens` cũ sang `userdevices` sau khi mã hóa và kiểm tra từng record; rollout cần chạy theo runbook.
2. Contract notification được đổi trực tiếp trong dữ liệu test. Inbox dùng `severity`, category do server gán, `resourceType`, `resourceId`, `data`, `delivery`, `uniqueKey`, `isRead` và `readAt`. Các producer nội bộ chuyển đổi đồng bộ; không duy trì fallback contract cũ.
3. Chỉ `super_admin` quản lý campaign. Audience chỉ nhận `individual`, `segment` theo Patient/Doctor hoặc `all`; không nhận filter Mongo hoặc filter plan/khu vực/Care Program trong pilot.
4. HTTP chỉ nhận command. Worker chọn audience theo batch 100, cursor ổn định `(createdAt,userId)` và hard cap 50.000. Tập được duyệt bị chặn tại thời điểm bắt đầu bằng `{createdAt,userId}`; chỉ user có `createdAt < startedAt` thuộc tập, rồi mỗi batch kiểm tra lại eligibility. Vì timestamp do API instance ghi, đồng bộ clock giữa instance là điều kiện vận hành. Stats là số đã commit tới cursor, không phải audience estimate.
5. `pushEnabled` là ý định của Admin; push vẫn cần opt-in thiết bị, account đang hoạt động, category allowlist và `NOTIFICATION_FCM_ENABLED`. Chỉ appointment, consultation update, Patient task reminder và campaign được bật push đủ điều kiện. Family Companion, Care Alert và HealthMetric thông thường giữ in-app; OTP ở luồng auth, email notification nằm ngoài phạm vi.
6. Inbox là source of truth. FCM chỉ hiển thị banner chung không nhạy cảm và gửi con trỏ notification ID/deep link tổng quát; client tải nội dung từ API đã phân quyền. Không gửi title/message của inbox, HealthMetric, Care Alert, chat, hồ sơ, OTP hoặc token tới FCM. Collapse key/tag dùng notification ID để giảm push lặp.
7. Device API trả `id`, `platform`, `lastSeenAt` và version opaque; token, hash và ciphertext được ẩn khỏi DTO và log. Token unique toàn hệ thống; đăng ký lại cùng token chuyển owner. Remove kiểm tra owner và version để tránh xóa registration đã thay đổi. Client phải đăng ký lại khi rotation/account switch và gỡ khi logout hoặc tắt push.
8. Delivery status tách khỏi trạng thái đọc inbox. Kết quả FCM phân biệt `accepted`, `partial`, `failed`, `skipped`; accepted chỉ có nghĩa provider nhận request. Retry bỏ qua thiết bị đã được xác nhận để giảm gửi trùng; token invalid được gỡ theo điều kiện owner/token hiện tại. Notification không mất nếu FCM lỗi.
9. Campaign có trạng thái `draft → scheduled → processing → completed|failed`; chỉ draft/scheduled được hủy. Nội dung, audience và lựa chọn push cố định sau schedule. Kill switch dừng batch kế tiếp và giữ checkpoint. Retry batch tối đa 8 lần tại cursor trước khi đánh failed; cap audience được xử lý như trạng thái kết thúc rõ ràng.
10. Mongo transaction ghép inbox, outbox và checkpoint/stats trong cùng batch. Unique key `campaign:{campaignId}:user:{userId}` và conditional checkpoint bảo vệ retry/concurrent worker.
11. Migration dùng forward-only: `202611271100` đổi schema/index runtime; `202611271120` cho phép `readAt: null`; `202611301000` chuyển thiết bị sang UserDevices mã hóa; `202611301100` bổ sung session family. Không sửa semantics/checksum migration đã phát hành.

### WebRTC

1. Phạm vi là audio/video 1:1 foreground trong Consultation, không có incoming call nền, ghi hình hoặc lưu media/signaling.
2. API/gateway suy ra peer và room từ Consultation; client không tự chỉ định room/peer. Mỗi join, heartbeat và relay xác minh active JWT session, account active, participant và lifecycle call-eligible. Quyền call độc lập quyền đọc chat.
3. Socket event có namespace `call.v1.*`; signaling relay chỉ tới peer. Lease Redis giới hạn một socket đang gọi trên mỗi participant; Redis Pub/Sub chuyển event giữa API instance. Session revoke hoặc Consultation kết thúc đóng quyền signaling tiếp theo.
4. API ICE cấp TURN credential HMAC ngắn hạn từ secret server-side. Media đi P2P/TURN và không qua MongoDB. Sau revoke, server chặn signal mới và phát end; không thể đảm bảo dừng media P2P đã thiết lập trước khi client nhận lệnh teardown.
5. Realtime contract được pin `2.1.0`. Các consumer phải xử lý join/ready/offer/answer/ICE/leave/end, reconnect, disconnect, session revoke và teardown media tracks.
6. `NOTIFICATION_CAMPAIGNS_ENABLED`, `NOTIFICATION_FCM_ENABLED` và `RTC_ENABLED` mặc định false và là kill switch độc lập. Local login/inbox không phụ thuộc FCM/RTC.

**Quyết định tiếp theo 30/11/2026:** RTC-02 mở rộng invitation/ringing cho
foreground và Android background theo thứ tự foreground → Android; iOS ngoài phạm
vi RTC-02. Lock screen được
hiện tên và role người gọi. Backend RTC-02 dùng MongoDB cho lời mời và outbox,
Redis cho hint và lease theo call ID, và FCM cho thiết bị Android. Xem roadmap-v2
và runbook RTC-02 để theo dõi gate nghiệm thu client.

## Ranh giới DDD

- Domain giữ campaign lifecycle, audience allowlist, push-category policy và Consultation call eligibility.
- Application use case điều phối campaign batch, device registration, push delivery và call authorization qua public application ports.
- Infrastructure chứa Mongoose/transaction, outbox, Firebase Admin, Redis signaling/lease và TURN credential adapter logic.
- Presentation chứa DTO, authorization guard, HTTP controller và Socket gateway. Controller/gateway không đọc schema nội bộ của bounded context khác.
- Users cung cấp public eligibility query; Authentication cung cấp active-session port; Consultation cung cấp participant/lifecycle query.

## Hệ quả và rollout

- Cần rollout lần lượt: migration/verifier → API/worker với flags tắt → in-app campaign → device opt-in → FCM → TURN/RTC. Bật từng flag sau smoke tương ứng.
- Chỉ local Mongo replica-set/Redis, synthetic HTTP/integration test và generated contract chứng minh được trong worktree. Chúng không thay thế staging, FCM device smoke, TURN relay với hai client, hoặc FE/mobile consumer validation.
- NTF-01 và RTC-01 chưa được đánh dấu hoàn tất trước khi có evidence bên ngoài nêu trên. DEL-01/MOB-01 giữ trạng thái độc lập.

Metered được hỗ trợ qua provider port với credential cấu hình sẵn, không tạo credential theo cuộc gọi. Credential được cấp cho client sau authorization và không có expiry do backend xác định; cần rotation thủ công và kiểm thử relay riêng. Tài liệu provider: [tạo credential](https://www.metered.ca/docs/turn-server-service/creating-turn-credentials/) và [rotation](https://www.metered.ca/docs/turnserver-guides/rotating-turn-credentials/), kiểm tra ngày 2026-11-30.
