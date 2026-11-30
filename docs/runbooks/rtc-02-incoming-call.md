# Vận hành RTC-02

MongoDB lưu lời mời và metadata lịch sử. Migration `202611301200` tạo validator
và ba unique index. Index có điều kiện giữ tối đa một lời mời đang hoạt động mỗi
consultation. Khi accept, Mongo so sánh version, trạng thái và thời hạn theo
đồng hồ database. Cùng transaction ghi audit và outbox. Retry invite dùng cùng
`Idempotency-Key`. Một accept từ session family thắng có thể retry an toàn.
Các thay đổi về consultation/session được kiểm tra lại khi đọc, thao tác,
signaling và outbox reconcile. Redis hint gửi theo trạng thái mới nhất có thể
đến trễ hoặc mất. Client lấy lại trạng thái qua REST khi reconnect.

## Rollout

1. Apply migration, chạy lại no-op và verifier. Giữ hai flag RTC-02 tắt.
2. Triển khai consumer tương thích trước khi bật `RTC_INVITATIONS_ENABLED`.
   Cờ này yêu cầu `RTC_ENABLED` và thay đổi điều kiện join của luồng hiện hữu
   trên môi trường bật cờ. Bật cùng cấu hình ở API và worker.
3. Thử hai client với session độc lập. Xác nhận ringing, accept/reject,
   cancel/timeout, join, reconnect, revoke, consultation close và TURN relay
   thực qua ICE stats. Kết thúc call phải dừng tracks ở client và giữ lifecycle
   Consultation. Backend không thể ép dừng media P2P đã thiết lập.
4. Bật `RTC_ANDROID_RINGING_ENABLED` sau khi cấu hình FCM và có consumer
   Android. Worker phải đang chạy. Thiết bị phải dùng FCM token qua UserDevices
   và session family còn active.
5. Kiểm tra canary và rollback. Tắt Android ringing để ngừng push mới. Tắt
   invitations sau khi xử lý cuộc gọi đang diễn ra và sau khi FE đã chuyển lại
   hành vi RTC-01. API và worker cần khởi động lại với cấu hình mới.

## Android

Push lời mời là FCM data message ưu tiên cao, TTL giới hạn bởi hạn 30 giây.
Tạo incoming call UI từ payload tối thiểu, kiểm tra `expiresAt` và dedup theo
ID/version. Tôn trọng quyền và chế độ hiển thị trên lock screen. Tên và role
lấy từ backend, dùng nhãn chung nếu thiếu dữ liệu hoặc OS ẩn preview. Gọi
backend khi accept/decline, và đóng ringing khi nhận hint hoặc khi hết hạn.
Push cập nhật trạng thái dùng ưu tiên thường và TTL 10 giây. Delivery có thể
trùng hoặc trễ. Dùng đồng hồ thiết bị cho UI và REST để xác nhận hiệu lực.
Tích hợp Telecom/CallStyle trong Android app và kiểm tra hành vi trên các
phiên bản Android app hỗ trợ. Tham khảo [TelecomManager](https://developer.android.com/reference/android/telecom/TelecomManager)
và [FCM Android message priority](https://firebase.google.com/docs/cloud-messaging/android-message-priority).

Thời hạn 30 giây áp dụng ở server kể cả thiết bị offline. Rate limit và lease
signaling dùng Redis. Lời mời và outbox có thể được xử lý lại sau restart, nên
client phải bỏ event trùng và kiểm tra trạng thái trước khi join. Đồng bộ đồng hồ
API, MongoDB và worker. Alert khi outbox lag gần thời gian ringing. Độ trễ hoặc
lỗi provider không kéo dài lời mời.

Workspace HealthcareApp chỉ có app API và UI package dùng chung. Owner Web/Android
cần tích hợp consumer và ghi evidence với hai client. Owner hạ tầng cần TURN,
staging và rollback rehearsal. Owner Android cần FCM credential và thiết bị thật
để kiểm tra lock screen, app nền/khởi động lại, opt-out, timeout, push đến trễ
và nhiều thiết bị. Chỉ lưu trạng thái và kết quả đã redaction trong evidence.
