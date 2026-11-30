# Runbook E4: Notification campaign, FCM và WebRTC foreground

## Phạm vi và flags

| Năng lực | Flag | Giá trị mặc định | Tác dụng khi tắt |
| --- | --- | --- | --- |
| Fan-out campaign | `NOTIFICATION_CAMPAIGNS_ENABLED` | `false` | Từ chối API campaign và dừng batch kế tiếp; giữ cursor/checkpoint |
| Gửi FCM | `NOTIFICATION_FCM_ENABLED` | `false` | Inbox vẫn tạo; push được đánh dấu `skipped` |
| Call/signaling | `RTC_ENABLED` | `false` | Từ chối ICE/TURN và thao tác call |

Không bật flag ở production chỉ từ file cấu hình. Thay đổi secret qua secret manager, không qua chat hoặc commit.

## Chuẩn bị NTF-01

1. Xác nhận API và worker cùng dùng MongoDB replica set, Redis cùng namespace và cùng phiên bản OpenAPI/realtime contract.
2. Chạy migration, verifier, health probe và kiểm tra index trước khi bật flag.
3. Cấu hình `FCM_PROJECT_ID` và Firebase Application Default Credentials qua secret manager/identity của workload. Không đặt service-account JSON vào repo hoặc log.
4. Dùng app/thiết bị test được cấp quyền push; xác nhận opt-in ở app lẫn OS. Không dùng token production trong kiểm thử.
5. Bật `NOTIFICATION_CAMPAIGNS_ENABLED` trước, tạo campaign synthetic nhỏ cho một account test, kiểm tra cursor, inbox, outbox và retry. Chỉ sau đó mới tạo campaign lớn trong audience hard cap.
6. Kiểm tra `totalRecipients`, `stats.processed/failed`, status và failure reason. Đây là số đã qua checkpoint, không phải estimate audience.
7. Bật `NOTIFICATION_FCM_ENABLED` riêng. Gửi một campaign test `pushEnabled=true`, xác nhận thiết bị hiện banner chung, nhận pointer notification ID rồi tải nội dung qua API inbox. Kiểm tra invalid token, lỗi tạm thời, retry, nhiều thiết bị, opt-out và account switch.
8. Xác nhận log/FCM payload không có nội dung notification, token, PHI hoặc provider response thô.

## Vận hành campaign và retry

- State: `draft → scheduled → processing → completed|failed`; hủy chỉ khi `draft` hoặc `scheduled`.
- Audience được cố định tại `startedAt`: chỉ user có `createdAt < startedAt`, có cursor/upper bound `(createdAt,userId)`. Đồng bộ clock giữa API instance là bắt buộc để thời điểm biên nhất quán.
- Mỗi batch tối đa 100 người; tối đa 10 campaign mỗi tick; hard cap 50.000 người. Inbox/outbox/checkpoint commit cùng transaction.
- Retry lỗi batch tại cùng cursor, tối đa 8 lần. Sau đó campaign thành `failed`; điều tra failure reason an toàn trước khi tạo command tiếp. Không sửa cursor trực tiếp trong database.
- Kill switch dừng batch tiếp theo và giữ cursor; sau khi khắc phục, bật lại để worker resume. Không dùng kill switch để xóa inbox đã commit.
- Outbox retry FCM không gửi lại thiết bị đã được provider xác nhận trong notification delivery state. `accepted` nghĩa provider tiếp nhận request, không chứng minh thiết bị hiển thị.
- Token không hợp lệ được gỡ có điều kiện theo token+owner hiện tại. Nếu có token rotation/account switch đang diễn ra, kiểm tra owner trước khi can thiệp thủ công.

## Device token và quyền riêng tư

- `POST /api/v1/notifications/devices` đăng ký/refresh token; `GET` liệt kê metadata; `DELETE /:id` yêu cầu header `X-Device-Version` từ đăng ký/list và chỉ gỡ đúng phiên bản của chính user. Version đổi khi refresh/account switch; nếu version cũ, client phải tải lại và xác nhận ý định. Triển khai client hỗ trợ header trước server vì đây là thay đổi phá vỡ contract cũ.
- `GET` dùng `page` và `limit` (mặc định 1 và 20, tối đa 100); dựa vào `pagination.hasNextPage` để lấy trang tiếp. Client cũ phải cập nhật vì trang đầu không còn trả toàn bộ thiết bị.
- `userdevices` là collection runtime; `tokenHash` SHA-256 dùng để dedup token có entropy cao, `tokenCiphertext` là AES-256-GCM với nonce ngẫu nhiên. Chỉ adapter FCM giải mã. Inject `PUSH_TOKEN_ENCRYPTION_KEY` là 32 byte ngẫu nhiên mã hóa hex (64 ký tự) từ secret manager cho API, worker và migration; không dùng khóa test ở môi trường khác. Đăng ký thiết bị cần khóa ngay cả khi FCM tắt.
- Migration `202611301000` xử lý từng dòng `devicetokens`, xác minh bản mã và owner trước khi xóa dòng plaintext; `202611301100` cho phép binding session family và không xóa legacy. Dừng khi thiếu khóa, collision hoặc dữ liệu sai. Tắt đăng ký/gửi trong thời gian chuyển đổi, sao lưu có kiểm soát, chạy migration/verifier trên bản sao trước và chỉ áp target được phê duyệt. Không drop collection cũ trước khi xác nhận không còn dữ liệu. Sau lỗi, xử lý collision bởi owner có quyền rồi chạy lại; không xóa tay dữ liệu chưa xác minh.
- Envelope v1 hỗ trợ hai khóa trong giai đoạn chuyển đổi: `PUSH_TOKEN_ENCRYPTION_KEY` là khóa ghi hiện tại, `PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY` là khóa đọc bổ sung; cả hai lấy từ secret manager, mỗi khóa 64 ký tự hex. Nếu mất khóa cũ, token cũ không thể giải mã; tắt FCM, điều tra và yêu cầu đăng ký lại theo quy trình được phê duyệt.
- Rotation online theo hai đợt triển khai: (1) trên mọi API/worker, giữ primary cũ và cấu hình previous là khóa mới, xác nhận tất cả instance đã nhận cả hai; (2) chuyển mọi instance sang primary mới và previous cũ, xác nhận không còn writer primary cũ. Chỉ sau đó chạy `pnpm --filter api devices:rotate-key` với URI target được xác định và hai khóa qua environment/secret manager. Công cụ giải mã, xác minh hash, mã hóa lại và compare-and-swap; chỉ in số lượng. Nếu có conflict, bản ghi chưa đổi hoặc lỗi, giữ cả hai khóa và chạy lại. Chỉ bỏ previous sau khi lệnh báo `conflicted=0`, `remaining=0`, kiểm tra health và xác nhận không còn writer cũ. Không chạy trên production khi chưa có authority và backup được xác định.
- Version xóa thay đổi khi chuyển primary hoặc mã hóa lại; client phải tải danh sách/version mới khi gặp lỗi. Trong rollout hai đợt, request tới instance có primary khác nhau có thể bị từ chối do version khác; retry sau khi rollout đồng bộ. Không tự động thử xóa lại nếu chưa xác nhận ý định người dùng.
- Đăng ký thiết bị yêu cầu session active và gắn session family. Refresh thay session trong transaction; logout/revoke thu hồi các session active trong family, kể cả khi access token logout được cấp trước refresh. Worker kiểm tra family còn session active ngay trước gửi. Thiết bị legacy không có family bị chặn gửi và cần client đăng ký lại; push đã qua bước kiểm tra vẫn có thể đang bay khi logout.
- Worker kiểm tra owner và ciphertext ngay trước gửi, nhưng account switch có thể xảy ra sau kiểm tra khi push đã bay; payload lock-screen chung không chứa nội dung lâm sàng.
- Không đưa token vào ticket/log/chat/evidence. Khi logout, user đổi account, tắt push trong app hoặc mất quyền OS, client gỡ/đăng ký lại theo trạng thái mới.
- FCM chỉ hiện banner chung không nhạy cảm và nhận `{ notificationId, route: "inbox" }`; nội dung được tải sau khi app xác thực. ID được dùng cho cơ chế collapse; không gửi nội dung inbox/PHI. Category allowlist: appointment, consultation update, Patient task reminder, campaign được bật push.
- Companion, Care Alert và HealthMetric thường chỉ in-app. OTP và email notification không thuộc worker FCM.

## Chuẩn bị RTC-01

1. Với provider shared-secret, cấu hình `RTC_TURN_URLS`, `RTC_TURN_SHARED_SECRET` (tối thiểu 32 ký tự) và `RTC_TURN_CREDENTIAL_TTL_SECONDS` trong secret/config manager. Metered dùng cấu hình riêng mô tả bên dưới. Chỉ cấp credential cho participant hợp lệ.
2. Kiểm tra TURN relay từ hai client test trên hai mạng có NAT khác nhau; ghi nhận candidate pair đã dùng relay. Unit/mock signaling không phải bằng chứng media relay.
3. Khởi chạy tối thiểu hai API instance dùng cùng Redis; xác minh join/offer/answer/ICE/leave qua hai instance và chỉ đúng peer nhận event.
4. Kiểm tra một account chỉ giữ một socket call active; reconnect cần join/heartbeat mới. Đóng tab/app phải release lease hoặc chờ TTL cleanup.
5. Rehearse session revoke, Consultation end/cancel và Redis failure. Server chặn signaling tiếp theo; client phải dừng capture, đóng peer connection và mọi media track.
6. Không lưu hoặc log SDP, ICE candidate, TURN secret/credential hay media. Không ghi hình; không hỗ trợ incoming call nền trong slice này.

## Rollback / kill switch

1. Tắt `NOTIFICATION_FCM_ENABLED` để ngừng gửi push nhưng giữ inbox; xác nhận outbox không bị xác nhận nhầm như đã gửi.
2. Tắt `NOTIFICATION_CAMPAIGNS_ENABLED` để ngừng batch mới; checkpoint giữ nguyên. Không xóa campaign hoặc notification đã commit.
3. Tắt `RTC_ENABLED` để từ chối call/credential mới. Kết nối media P2P đã hình thành cần client teardown; flag không tự thu hồi media packet đang đi trực tiếp.
4. Giữ API/worker nhất quán khi đổi config. Theo dõi redacted error, queue age/lag, retry/DLQ, campaign cursor và FCM delivery status.
5. Chỉ resume sau khi nguyên nhân được xử lý và rehearsal đúng slice đã pass.

## Smoke/evidence checklist

Ghi môi trường (`local`, `staging`, `production`), actor, thời điểm, build/contract version, lệnh/endpoint, kết quả, log link đã redaction và rollback outcome. Không ghi token, nội dung inbox, PHI, SDP/ICE hay secret.

- [ ] Migration apply/no-op/verifier và API/worker health.
- [ ] Campaign synthetic nhỏ: create/schedule/process/resume/cancel boundary.
- [ ] FCM thật: accepted, invalid token, transient retry, multi-device, opt-out và account switch trên thiết bị test.
- [ ] Hai client thật: permission camera/mic, TURN relay, reconnect, session revoke, consultation end và teardown.
- [ ] Consumer FE/mobile loading/empty/error/forbidden, inbox pagination/deep-link, campaign Admin states và call lifecycle.
- [ ] Kill switch từng flag và rollback/recovery.

Evidence hiện có được ghi tại `docs/evidence/phase-e4-ntf-rtc-2026-11-27.md`; local synthetic evidence không được gọi là staging/production smoke.

## Metered TURN (cấu hình sẵn)

Chọn `RTC_TURN_PROVIDER=metered`; cấu hình `RTC_METERED_STUN_URLS`, `RTC_METERED_TURN_URLS`, `RTC_METERED_TURN_USERNAME`, `RTC_METERED_TURN_CREDENTIAL` trong secret manager hoặc `.env` local không commit. Khởi động lại API sau khi thay cấu hình. `RTC_TURN_PROVIDER=shared-secret` giữ cơ chế cũ.

Tạo credential tại Metered Dashboard → TURN Server → Credentials, lấy ICE servers và đợi propagation tới hai phút trước kiểm thử. Xác thực bằng allocation, rồi test hai client buộc `iceTransportPolicy: relay` và xác nhận media qua relay; cấu hình hợp lệ không chứng minh relay hoạt động. Kiểm tra quota/billing trên Metered. Nếu lộ credential, vô hiệu hóa ngay và triển khai credential thay thế; khi rotation thông thường, chuẩn bị credential mới trước, đợi propagation, cập nhật API rồi thu hồi credential cũ sau khoảng chồng lấp phù hợp. Tắt RTC để rollback; kết nối P2P hiện hữu cần client teardown. Credential được cấp cho client và có thể bị sao chép đến khi hết hạn hoặc bị thu hồi.

Tài liệu Metered kiểm tra ngày 2026-11-30: [Creating credentials](https://www.metered.ca/docs/turn-server-service/creating-turn-credentials/), [Rotation](https://www.metered.ca/docs/turnserver-guides/rotating-turn-credentials/). Không gọi API quản lý Metered trong adapter này.
