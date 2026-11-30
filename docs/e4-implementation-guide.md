# Hướng dẫn implementation E4: Notification và WebRTC

Tài liệu mô tả source hiện tại, không thay thế bằng chứng triển khai trong `evidence/phase-e4-ntf-rtc-2026-11-27.md` và checklist review. Đường dẫn bên dưới tính từ root repository.

## Notification và campaign

```mermaid
flowchart LR
  Admin --> Controller --> CampaignService --> CampaignRepository --> MongoDB
  Worker --> CampaignService
  CampaignRepository --> Inbox[Notification từng người]
  CampaignRepository --> Outbox
  Outbox --> Realtime
  Outbox --> PushService --> FCM
  FCM --> Device[Thiết bị]
```

`Notification` là record của một người nhận; inbox là cách xem và quản lý tập record đó theo ownership, read state và pagination. Campaign là lệnh tạo nhiều record riêng; FCM chỉ là kênh delivery, không thay thế inbox. Client nhận hint realtime/pointer rồi tải lại dữ liệu qua API được xác thực.

- `apps/api/src/modules/notifications/presentation/controllers/notification-campaigns.controller.ts` xác thực Admin và nhận idempotency key; `notification-campaign.dto.ts` định nghĩa payload, filter và response. `notification-campaigns.service.ts` kiểm tra command, điều phối audience và worker; `domain/campaign/notification-campaign.ts` chứa quy tắc lifecycle. Port `notification-campaign.repository.ts` xác định các thao tác persistence.
- `infrastructure/mongoose/schemas/notification-campaign.schema.ts` định nghĩa dữ liệu và index; `repositories/mongoose-notification-campaign.repository.ts` ghi receipt, audit và thay đổi campaign trong transaction, đồng thời commit inbox, outbox và checkpoint của batch. Receipt được kiểm tra trước validation thời gian khi replay. Request mới vẫn phải đặt lịch tối thiểu một phút trước thời điểm hiện tại.
- Audience được duyệt theo `(createdAt, userId)` và upper bound đã lưu. Worker giới hạn batch và tổng số người; khi đạt hard cap mà còn recipient, campaign fail có kiểm soát. Retry dùng cursor đã lưu; kill switch dừng batch tiếp theo. `apps/api/src/infrastructure/outbox/outbox-worker.service.ts` điều phối dispatch, retry và dead letter.
- `presentation/controllers/notifications.controller.ts`, `presentation/dto/create-notification.dto.ts` và `application/services/notifications.service.ts` xử lý list, detail và read/delete theo người nhận; port `notification-inbox.repository.ts` và `repositories/mongoose-notification-inbox.repository.ts` thực hiện truy vấn. `domain/entities/notification.entity.ts` định nghĩa record và index. `presentation/gateways/notifications.gateway.ts` và `infrastructure/realtime/notification-realtime-channel.ts` gửi hint.
- `application/services/deliver-notification-push.service.ts` áp dụng policy trong `domain/policies/notification-push.policy.ts`, kiểm tra owner trước gửi và cập nhật trạng thái. Port `notification-push.port.ts` tách provider khỏi use case; `repositories/mongoose-notification-push.repository.ts` lấy thiết bị và cập nhật delivery; `providers/firebase-push.provider.ts` giải mã và gửi banner chung. `accepted` là provider chấp nhận, không chứng minh thiết bị hiển thị.
- Care Task và consultation recovery tạo notification qua outbox worker; Family Companion dùng `family-health-sharing-notification.service.ts` và `mongoose-family-reminder-delivery.store.ts`; Care Alert dùng `infrastructure/notification/care-alert-notification.template.ts`; HealthMetric dùng `health-metric-alert.service.ts`; consultation dùng `consultations.service.ts`. Text hệ thống được viết bằng tiếng Anh; campaign do Admin nhập không dịch. Category policy quyết định push hay chỉ in-app.

## Thiết bị và phân trang

`presentation/controllers/device-tokens.controller.ts` và `dto/device-token.dto.ts` tiếp nhận đăng ký, list và xóa; `application/services/device-token.service.ts` kiểm tra actor và điều phối port `device-token.repository.ts`. `schemas/user-device.schema.ts` cùng `repositories/mongoose-device-token.repository.ts` lưu collection `userdevices`. `infrastructure/notification/push-token.crypto.ts` hash token để dedup và mã hóa AES-256-GCM với nonce ngẫu nhiên; adapter FCM và công cụ rotation có kiểm soát là các nơi giải mã. Đăng ký cùng token chuyển owner; invalid-token cleanup so khớp owner và ciphertext trước xóa. List/đăng ký trả version opaque dẫn xuất có khóa từ envelope; DELETE yêu cầu `X-Device-Version` và so khớp ciphertext một lần nữa khi xóa để request cũ không xóa đăng ký đã refresh. Một push đã qua kiểm tra owner vẫn có thể đang bay khi account switch.

Migration `apps/api/src/database/migrations/202611301000-e4-user-devices.ts` chép và xác minh từng dòng legacy trước khi xóa plaintext; `migration-registry.ts` và `schema-manifest.ts` đăng ký migration, validator và index. Đăng ký mới gắn session family, worker chặn gửi nếu family không còn session active; thiết bị legacy chưa gắn family cần đăng ký lại. Rotation online dùng hai khóa và công cụ compare-and-swap `apps/api/src/scripts/rotate-push-token-key.ts`; trình tự rollout, collision, mất khóa và giới hạn thực tế nằm trong runbook.

List campaign và thiết bị dùng `page`, `limit` và `hasNextPage`, sort giảm dần theo thời gian và `_id`. Inbox hỗ trợ pagination theo DTO riêng. Thay đổi trang thiết bị giới hạn mặc định 20, tối đa 100: consumer cũ cần cập nhật để lấy trang sau. Offset pagination có thể bỏ sót hoặc lặp khi dữ liệu thay đổi giữa các request; không phải snapshot.

## WebRTC foreground

```mermaid
sequenceDiagram
  participant A as Patient
  participant S as API / Redis
  participant B as Doctor
  A->>S: join + session
  B->>S: join + session
  A->>S: ready / offer
  S->>B: relay có allowlist
  B->>S: answer / ICE
  S->>A: relay có allowlist
  A-->>B: media P2P hoặc TURN
  A->>S: leave
```

Signaling trao đổi thông tin thiết lập kết nối; STUN giúp tìm đường kết nối, TURN relay media khi đường trực tiếp không khả dụng. Media không đi qua gateway signaling. `consultations/presentation/gateways/consultations/consultations.gateway.ts` xử lý join, heartbeat, ready, offer, answer, ICE và leave, giới hạn payload, rate và relay tới peer. Server suy ra peer từ consultation và socket đích từ lease Redis; chỉ socket local khớp owner và lease nhận signaling, không phát SDP/ICE tới mọi tab của account. Offer/answer chỉ chuyển `type`, `sdp`, ICE chỉ chuyển `candidate`, `sdpMid`, `sdpMLineIndex`.

`application/services/consultations/consultation-call.service.ts` kiểm tra flag, active session, actor và lifecycle; `domain/policies/consultation-call.policy.ts` quy định state cho phép gọi. `application/ports/consultation-call-signaling.port.ts` và `infrastructure/redis-consultation-call-signaling.adapter.ts` quản lý lease, relay nhiều instance và revoke event. Client reconnect cần join/heartbeat lại; một actor có lease call, nên tab hoặc thiết bị khác phải xử lý từ chối/giành lease theo runtime. `authentication` phát revoke event; khi session bị revoke hoặc consultation kết thúc, signaling sau đó bị chặn và client phải teardown.

`getIceServers` cấp TURN credential ngắn hạn cho participant hợp lệ bằng shared secret; TTL mặc định 300 giây. Không log SDP, ICE hay credential. Server không thể đảm bảo dừng luồng P2P đã hình thành chỉ bằng revoke hoặc kill switch: client phải dừng camera/microphone, đóng peer connection và track. Cần test TURN thật giữa hai client trên mạng khác nhau; mock Redis không chứng minh media relay.

## Cấu hình và gate

`.env.example` có `NOTIFICATION_CAMPAIGNS_ENABLED`, `NOTIFICATION_FCM_ENABLED`, `FCM_PROJECT_ID`, `PUSH_TOKEN_ENCRYPTION_KEY`, `RTC_ENABLED`, `RTC_TURN_URLS`, `RTC_TURN_SHARED_SECRET`, `RTC_TURN_CREDENTIAL_TTL_SECONDS`; flags mặc định tắt. Nguồn secret, thao tác migration, key rotation và smoke/rollback được mô tả trong runbook. Không dùng token, credential hay dữ liệu sức khỏe thật làm ví dụ hoặc evidence.

Local integration, provider mock và HTTP E2E không chứng minh FCM thiết bị thật, TURN relay, consumer FE hay staging. Các gate này giữ trạng thái mở cho owner môi trường/thiết bị ghi bằng chứng riêng.
