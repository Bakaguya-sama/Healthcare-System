# Billing — checkout VNPAY và cấp gói đã thanh toán

Ngày 11/12/2026, múi giờ TP.HCM. Kiểm chứng dùng database synthetic trên MongoDB 8.2 replica set cục bộ, tách khỏi database ứng dụng.

## Quy tắc và ranh giới

- `PaymentOrder` giữ snapshot đã mua và vòng đời đơn. Unique index theo Patient chỉ áp dụng cho `created|pending`; thời hạn được chốt ở `expiresAt`. Create cập nhật các đơn mở quá hạn trước khi chèn. List/detail hiển thị trạng thái theo cùng mốc thời gian, kể cả khi trạng thái lưu chưa được cập nhật.
- IPN kiểm tra chữ ký, mã đơn và số tiền. Ghi đơn có điều kiện là điểm điều phối giữa các callback của một order. Giao dịch và outbox cùng commit với transition. Callback thất bại đến sau không ghi đè giao dịch đã thành công. IPN thành công hợp lệ đến muộn vẫn được tiếp nhận.
- Resolver và worker dùng cùng nghiệp vụ chuyển kỳ. Ghi hết hạn kỳ cũ, dọn lịch và tạo kỳ mới từ đơn đã thu nằm trong một MongoDB transaction. Unique index `sourceOrderId` chặn cấp hai lần. Ngày bắt đầu lấy từ lịch đã lưu. Khi kỳ đã qua, lưu một grant đã hết hạn để giữ lịch sử.
- Worker quét ứng viên theo cursor và loại các grant đã có cùng các lịch đang chờ đúng hạn ngay trong truy vấn. Xung đột slot giữ order đã thu và ghi tín hiệu vận hành. Quét định kỳ có thể xét lại khi slot trống. Job chỉ đối soát trạng thái đã thu trong hệ thống.
- Domain dùng policy thuần cho status và thời hạn đơn. Mongo index và truy vấn chọn ứng viên nằm ở persistence. Các service Billing hiện hữu vẫn điều phối transaction và outbox. Controller map DTO checkout từ cùng projection với list/detail.
- Các route hiện tại tiếp tục dùng được. Create/cancel chuyển sang DTO có `id` và `plan`. Hai trường URL/QR của create tiếp tục nullable. Chưa tìm thấy FE/mobile consumer trong worktree để kiểm chứng màn hình.

## Kiểm chứng

| Lệnh | Kết quả |
| --- | --- |
| `pnpm --filter api typecheck` và `pnpm --filter api build` | PASS |
| `pnpm --filter api test:unit billing` | PASS 9 suites, 25 tests |
| `pnpm --filter api test:integration cc7-payment patient-payment-order-read patient-billing-read billing-care-program-access consultation-usage-ledger scheduled-booking` | PASS 6 suites, 52 tests. Ca HTTP dùng JWT/guard thực. Race checkout, callback, grant, lỗi outbox và lịch cũ được kiểm tra trên replica set. |
| `pnpm --filter api database:migrate` hai lượt và `pnpm --filter api database:verify` | PASS apply/no-op/verifier, schema `202612111000`, 56 collections, 151 managed indexes. Test riêng mô phỏng dữ liệu cũ, migration báo xung đột trước khi tạo unique index. |
| `pnpm --filter api openapi:generate` và `openapi:check` | PASS. So với artifact trước phiên, chỉ thay create/cancel và schema create. |
| `pnpm --filter api boundary:check`, `git diff --check` và kiểm tra TypeScript của `fe-api-types.ts` | PASS |

Các suite Consultation vẫn phát cảnh báo deprecation của tùy chọn Mongoose `new` từ luồng hiện hữu. Git báo chuẩn hóa CRLF của worktree Windows và `git diff --check` trả mã 0.

## Phạm vi vận hành

Chưa chạy thanh toán hoặc callback qua VNPAY sandbox thật. Kiểm thử các callback dùng provider fixture, gồm callback sai chữ ký và đảo thứ tự. Tích hợp HTTP dùng JWT và guard thực của backend với dữ liệu thử. Migration chỉ áp dụng lên DB cô lập. Admin billing API mới và hoàn tiền vẫn thuộc giai đoạn sau.
