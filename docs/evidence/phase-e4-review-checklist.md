# E4 review checklist

Trạng thái khảo sát ban đầu; các mục chưa kiểm chứng giữ trạng thái mở.

## Công việc chi tiết còn phải đối chiếu

- [ ] Campaign: lifecycle, quyền super_admin, receipt/replay, giới hạn recipient, audience và retry đồng thời.
- [ ] Thiết bị: migration plaintext, collision, session family, account switch, encryption, key rotation và redaction.
- [ ] Notification: kiểm kê mọi producer, ngôn ngữ tiếng Anh, category, outbox và nội dung safety.
- [ ] DDD: review use case/repository, tên file và ranh giới cross-context; kiểm tra tách notification khỏi outbox.
- [ ] List: kiểm tra validation, stable sort, pagination và contract FE của campaign, thiết bị và inbox.
- [ ] WebRTC: kiểm tra actor, session, lifecycle, lease, payload, Redis, revoke, disconnect và TURN.
- [ ] Migration: chạy apply/no-op/verifier và kiểm tra dữ liệu cũ trên replica set cô lập.
- [ ] Contract/docs: đồng bộ DBML, ADR, runbook, OpenAPI, realtime, FE và giải thích chi tiết từng file/biến môi trường.
- [ ] Chạy test, build, typecheck, contract, boundary và diff; ghi evidence theo môi trường thực tế.
- [ ] FCM thiết bị thật, TURN hai client, staging/rollback và consumer validation: xác nhận quyền/môi trường hoặc ghi blocker riêng cho owner.

| Hạng mục | Hiện trạng source | Sai lệch/công việc | Kiểm chứng |
| --- | --- | --- | --- |
| Campaign và idempotency | Receipt trong transaction; schedule kiểm tra receipt trước validation thời gian | Tiếp tục review lifecycle/race | Replay sau thời gian đặt và concurrency batch pass local |
| UserDevices và FCM | UserDevices có ciphertext, version và binding session family; có công cụ rotation hai khóa | Re-register legacy; rollout/rotation thực tế và device smoke cần owner môi trường | Test family, rotation, migration, registry/no-op/verifier pass local với dữ liệu giả |
| Notification hệ thống | Nhiều producer, template Care Alert đã tách khỏi outbox | Chuỗi đã tìm thấy được chuyển sang tiếng Anh; tiếp tục kiểm kê | Unit template/provider và regression worker/family pass local |
| Cấu trúc DDD và tên | Schema và repository đã tách | Review workflow và các boundary còn lại | Boundary check pass local; chưa kết luận review DDD đầy đủ |
| Pagination | Campaign, inbox và device có phân trang | FE device consumer cần cập nhật; offset không phải snapshot | Device nhiều trang/timestamp trùng và input sai pass local |
| WebRTC | Có gateway, Redis adapter và call policy | Review payload, quyền, lifecycle và race | Chưa hoàn tất |
| Migration và verifier | Có migration E4 | Kiểm tra môi trường và thêm migration tiến khi cần | Chưa hoàn tất |
| Contract, docs, FE và hướng dẫn | Có tài liệu E4 | Đồng bộ theo runtime và giải thích từng luồng | Chưa hoàn tất |
| Kiểm thử và vận hành | Có evidence local trước đây | Chạy lại kiểm tra liên quan; FCM/TURN/staging/consumer cần evidence riêng | Chưa hoàn tất |

## Kiểm tra bổ sung 2026-11-30

- Lượt kiểm tra tiếp theo: `pnpm --filter api build`, `openapi:check`, `realtime:check` pass; ba suite HTTP/E2E campaign authorization, inbox ownership và device session có 3 test pass trên local. Có cảnh báo Mongoose deprecation. Đây không phải kiểm tra consumer FE hoặc staging.

- Kiểm tra lại local: `test:integration` cho campaign, device token, user-device migration, key rotation và Redis signaling: 5 suite/19 test pass; unit gateway, campaign service và push delivery: 3 suite/19 test pass. `typecheck` và `boundary:check` pass. MongoDB và Redis local đang chạy; đây không phải FCM hoặc TURN smoke thật.

- ICE đã được sửa để chỉ relay `candidate`, `sdpMid` và `sdpMLineIndex`; kiểm tra kiểu và miền giá trị metadata. Test gateway có 4 ca pass. Cần tiếp tục review toàn bộ authorization và lifecycle RTC.
- Test integration thiết bị sử dụng khóa synthetic trong tiến trình test và khôi phục môi trường sau test. Ba suite thiết bị, campaign và Redis signaling: 8 test pass trên dịch vụ local; không phải provider smoke.
- Bốn suite unit campaign, push, call service và Care Alert template: 18 test pass.
- Typecheck, build, boundary, realtime check và `git diff --check` đã pass trước sửa ICE; cần chạy lại các gate chịu ảnh hưởng sau thay đổi. FCM thiết bị thật, TURN thật, staging và FE consumer chưa có evidence mới.
- Tại thời điểm kiểm tra ban đầu, danh sách thiết bị chưa có pagination; mục này đã được xử lý và kiểm thử ở lượt sau như ghi bên dưới. Không đánh dấu E4 hoàn tất.
- Sau sửa ICE: typecheck, build và `git diff --check` pass; hai suite HTTP E2E campaign authorization/inbox ownership có 2 test pass. Lint toàn API fail với 12 errors và 1.261 warnings (ngưỡng 402); lint không là gate chặn theo prompt.
- Lượt tiếp theo: migration registry apply/no-op/verifier và test migration, device pagination pass trên database cô lập; 6 test campaign integration pass, gồm schedule replay khi đã quá giờ; 36 test worker/family regression pass; 9 unit template/provider/pagination pass. Đây không phải evidence của môi trường deployment hay FCM/TURN thật.
- DELETE yêu cầu version để bảo vệ refresh/account switch, contract cũ cần cập nhật client trước triển khai. Đăng ký mới gắn session family và push kiểm tra family active; record legacy không có family không được gửi cho tới khi đăng ký lại. Có công cụ rotation hai khóa, chưa chạy trên môi trường triển khai.
- Sau thay đổi version: 3 test MongoDB device pass, bao gồm refresh xen giữa đọc và xóa; 11 unit crypto, validation device và Firebase mock pass. Version là HMAC của ciphertext envelope và đổi sau mỗi lần đăng ký; xóa dùng cả owner và ciphertext đã đọc để tránh race. Client bắt buộc gửi `X-Device-Version`.
- Session/rotation: 12 test integration trên MongoDB test cô lập pass (migration registry/no-op/verifier, auth revoke family, refresh transaction và key rotation kể cả race); 33 unit auth/crypto/push/device pass; HTTP E2E thiết bị pass, 2 HTTP E2E inbox/campaign và 8 test integration campaign/signaling pass. Refresh thay session trong transaction; revoke kiểm tra toàn family và giữ family khác. Push đã bay vẫn có thể đến sau revoke.
- **BLOCKED FCM thật:** owner Firebase/mobile cần cấp test project, workload identity và thiết bị đã opt-in, chạy smoke trong runbook. **BLOCKED TURN thật:** owner hạ tầng/mobile cần TURN và hai client trên mạng khác nhau, xác nhận candidate pair relay và teardown. Ngày kiểm tra, tiến trình và `.env` local không có cấu hình FCM/TURN; container đang chạy chỉ có MongoDB và Redis. Không có evidence staging/FE consumer mới.
- Review signaling bổ sung: trước sửa, gateway phát tới tất cả socket của tài khoản peer, có thể lộ SDP/ICE cho tab không giữ lease. Redis adapter nay gắn socket đích do server suy ra; gateway chỉ phát tới socket local đúng owner, kiểm tra session/quyền và lease hiện tại trước khi chuyển signal. `end` được định tuyến tới socket đã giữ lease để vẫn nhận teardown sau khi lease bị xóa. Hai suite unit liên quan: 11 test pass; Redis integration: 3 test pass. Cần smoke TURN và xác minh giao diện/teardown thật trước khi đóng gate RTC.
- Review campaign bổ sung: batch không có audience nay xử lý conflict/retry và kiểm tra kill switch giống batch thông thường; số `processed` không tăng khi không có recipient.
