# Billing Admin, QueryDr và hoàn tiền toàn phần

Evidence lịch sử trước khi rút luồng hoàn tiền. Kiểm tra ngày 11/12/2026 theo múi giờ TP.HCM. Môi trường kiểm thử dùng MongoDB replica set cục bộ với dữ liệu synthetic.

## Quyết định runtime

- `/admin/billing/orders` và `/admin/billing/plans` yêu cầu `super_admin`. Evidence và Plan Admin cũ đã được chuyển sang nhóm Admin. Không còn route alias. Patient giữ các route checkout và đọc quyền.
- Patient và Admin dùng chung quy tắc lọc trạng thái, cửa sổ tạo đơn và phân trang. Xem ghi chú ngày 14/12/2026 cho contract chi tiết Admin hiện hành.
- QueryDr dùng ngày checkout đã gửi khi ký URL, cùng merchant và checksum. Đơn lịch sử thiếu thời điểm đã ký yêu cầu review. VNPAY có thể trả giao dịch thanh toán gốc hoặc trạng thái chưa quyết định khi kiểm tra refund. Chỉ bản ghi full refund xác minh được mới đảo grant.
- Một hồ sơ refund trên mỗi đơn. Refund dùng policy từ snapshot lúc checkout. Lưu `refund_paused` cho đúng grant trả phí. AI reservation và Consultation ledger được kiểm tra theo grant. Các quyền lợi Care chưa có ledger quy được về đúng grant được đưa vào `review_required`. Admin ghi lý do ngoại lệ khi đã kiểm tra bằng chứng. Reservation còn mở hoặc AI usage chưa kết luận chặn approve.
- Lưu claim trước khi gửi yêu cầu refund. Khi mất phản hồi, các lượt retry tra kết quả thay vì gửi lại refund. Kết quả chưa rõ giữ `manual_review` và giữ hold. Chỉ bật `BILLING_REFUNDS_ENABLED` sau sandbox và Finance/Legal.

## Evidence kiểm thử

| Kiểm tra | Kết quả |
| --- | --- |
| `pnpm --filter api typecheck`, `build`, `boundary:check` | PASS |
| `pnpm --filter api test:unit billing` | PASS 9 suites, 27 test. Tích hợp VNPAY dùng callback và HTTP fixture có HMAC synthetic. |
| `pnpm --filter api test:integration cc7-payment patient-payment-order-read patient-billing-read billing-care-program-access consultation-usage-ledger scheduled-booking` | PASS 6 suites, 58 test. MongoDB replica set và HTTP JWT thật, provider giả lập. Bao gồm QueryDr/IPN đồng thời, idempotency, mất phản hồi refund, approve/reject race, trang rỗng và explain tìm theo orderCode. |
| `pnpm --filter api openapi:generate`, `openapi:check`, TypeScript FE, `git diff --check` | PASS. Đối chiếu JSON toàn bộ xác nhận các thay đổi OpenAPI có sẵn ngoài Billing vẫn giữ nguyên về nội dung. |
| `database:migrate` hai lượt, `database:verify` | PASS apply/no-op/verifier. Schema `202612121000`, 58 collection, 157 managed index. |
| Worker smoke cục bộ | PASS. Outbox worker thật nhận một event qua BullMQ/Redis cô lập theo prefix, gọi provider giả lập đúng một lần, cập nhật order `refunded` và event `delivered`. |
| ESLint phạm vi ba service Billing mới | Exit 0, 2 cảnh báo nội suy ObjectId trong template literal. |

## Kiểm chứng bản rút gọn chi tiết Admin ngày 14/12/2026

- Tách service đọc theo Patient và Admin. Giữ route, quyền, receipt và lệnh đối soát hiện tại. Chi tiết Admin trả dữ liệu đơn cùng tóm tắt refund khi có. Tín hiệu đối soát tiếp tục ở danh sách Admin.
- `pnpm --filter api typecheck`, `build`, `boundary:check`, `openapi:generate`, `openapi:check`, kiểm tra TypeScript FE và `git diff --check` đều exit 0. So với artifact đầu lượt, chỉ operation GET chi tiết Admin và schema liên quan thay đổi.
- `pnpm --filter api test:unit --testPathPatterns=modules/billing` chạy 28 test trong 9 suite, tất cả pass.
- `pnpm --filter api test:integration --runTestsByPath test/cc7-payment.integration-spec.ts test/patient-payment-order-read.integration-spec.ts` chạy 24 test trong 2 suite, tất cả pass. Đây là MongoDB 8.2 replica set cục bộ và HTTP/JWT với dữ liệu synthetic. Provider trong các test này là giả lập.
- Bản rút gọn chỉ thay luồng đọc và response. Không cần migration mới. Sandbox VNPAY và consumer staging vẫn theo các gate bên dưới.

## Gate lịch sử của bản từng có hoàn tiền

- **Sandbox VNPAY**. Operator cần cấu hình `VNPAY_MERCHANT_IP` của merchant trên môi trường test. Nếu VNPAY cấp URL riêng, đặt thêm `VNPAY_TRANSACTION_URL`. Dùng đơn test mới có timestamp của checkout và thực hiện QueryDr, refund thành công, timeout và đối soát. Chỉ ghi outcome đã che dữ liệu.
- **Finance/Legal**. Xác nhận policy, quy trình xử lý `manual_review` và quyền enable.
- **FE/staging**. Workspace chỉ có API. Consumer owner cần cập nhật route Admin, page object và màn hình refund theo đơn, rồi xác minh trên staging.
- Migration chỉ chạy trên replica set test. Worktree giữ trạng thái chưa commit.

Tham chiếu [đặc tả VNPAY QueryDr và refund](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html).


## Rút luồng hoàn tiền ngày 14/12/2026

- Gỡ API, worker, logic hold quyền, tích hợp hoàn tiền với VNPAY và cấu hình
  hoàn tiền khỏi Plan Admin. Billing tiếp tục đọc `PaymentOrders`, phục hồi
  grant và xác minh khoản thu qua QueryDr. FE Admin detail trả `{ order }`.
- Migration `202612141000` bỏ yêu cầu lưu policy hoàn tiền trên Plan và bỏ ba
  index tra cứu của luồng cũ. Giữ collection, các trạng thái lịch sử và hồ sơ
  đã tạo. Thử chạy trực tiếp migration hai lần trên DB cục bộ đã có một hồ sơ
  hoàn tiền synthetic. Hồ sơ và index danh sách Admin được giữ nguyên.
- `typecheck`, `build`, `boundary:check`, OpenAPI generate/check, TypeScript FE,
  `git diff --check` đều exit 0. Kiểm tra artifact xác nhận bốn route refund
  được gỡ và các operation ngoài Billing giữ nguyên.
- Billing unit 27/27. MongoDB 8.2 replica set và HTTP/JWT integration 56/56 trong
  6 suite. Test HTTP xác nhận route refund đã đóng và đơn đã thu vẫn ở `paid`.
  Provider trong test là giả lập.
- Migration apply/no-op và `database:verify` pass trên DB test cô lập
  (schema `202612141000`, 152 managed index). Chưa chạy trên database ứng dụng
  hoặc staging. Luồng hoàn tiền sẽ được thiết kế lại trong đợt sau.
