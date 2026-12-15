# Billing IPN-only — 14/12/2026

## Phạm vi

- Gỡ API BILL-19 và cả hai đường gọi QueryDr, gồm lệnh Admin và nhánh IPN nhận mã giao dịch thứ hai.
- IPN hợp lệ ghi khoản thu, đơn và sự kiện cấp gói trong một transaction. Return chỉ phục vụ điều hướng.
- Nhánh review giữ acknowledgement 99. Ghi AuditLog theo mã đơn nội bộ và mã giao dịch provider trong cùng transaction với cờ review. Ghi vào order trước thao tác audit để các callback cho một đơn được tuần tự hóa. Không dùng collection hoặc index mới. Lịch sử thu và grant chỉ tính khoản thu đã xác nhận.
- Worker, job và CLI kiểm tra giao dịch thành công khớp số tiền. Giữ khả năng đọc nguồn xác minh lịch sử QueryDr và giữ receipt của Plan Admin. Dùng cùng quy tắc chiếu trạng thái cho danh sách và chi tiết Admin.
- Không có migration mới. Không apply database ứng dụng. Thử migration hiện hữu trên MongoDB replica set Docker local, schema 202612141100.

## Kiểm chứng local

| Kiểm tra | Kết quả |
| --- | --- |
| `pnpm --filter api typecheck` | PASS |
| `pnpm --filter api build` | PASS sau khi export kiểu acknowledgement IPN để Nest phát hành declaration |
| `pnpm --filter api test:unit billing simulate-vnpay-ipn --silent` | PASS, 10 suites / 28 tests |
| `pnpm --filter api test:integration cc7-payment patient-payment-order-read patient-billing-read billing-care-program-access consultation-usage-ledger scheduled-booking --silent` | PASS, 6 suites / 59 tests. MongoDB replica set và HTTP Supertest; provider giả lập trong suite Billing |
| `pnpm --filter api openapi:generate` | PASS. So sánh JSON với artifact trước lượt này chỉ có đường dẫn BILL-19 và ba schema Billing thay đổi |
| `pnpm --filter api openapi:check`, `pnpm --filter api boundary:check` | PASS |
| `pnpm --filter api exec tsc --noEmit --skipLibCheck ../../docs/fe-integration/fe-api-types.ts` | PASS |
| `database:migrate`, chạy lại, `database:verify` | PASS. Apply trên DB smoke mới, lần hai no-op, verifier 58 collections / 153 managed indexes |
| `git diff --check` | PASS |
| `pnpm --filter api lint` | FAIL, 15 lỗi và 1540 cảnh báo toàn package. ESLint `--quiet` trên các file Billing runtime và CC7 đã sửa PASS |
| `pnpm --filter api test:e2e app.e2e-spec --silent` | 5 PASS, 1 FAIL. Mock AuthService.login mong một tham số nhưng controller gửi thêm metadata userAgent. Hai file Auth liên quan không đổi so với HEAD |

Integration bao gồm route đã bỏ, Return read-only, quyền Admin/Patient, IPN
thành công đến muộn và gửi lại đồng thời, rollback khi enqueue lỗi, audit
review khử trùng, lịch sử không cộng khoản thu đang review, phục hồi grant có
bằng chứng IPN hoặc QueryDr lịch sử và chặn đơn thiếu hoặc sai số tiền bằng
chứng. Test quyền lợi xác nhận cấp ngay, xếp lịch, chuyển kỳ và quét qua ca lỗi.

## VNPAY Sandbox

**PASS**, ngày 14/12/2026 giờ Việt Nam. API và worker của bản sửa chạy
trên MongoDB replica set test cô lập, Redis local và callback qua Cloudflare Tunnel.
Actor dùng tài khoản Patient demo, đối chiếu qua quyền super_admin demo. Người
dùng hoàn thành OTP Sandbox.

- VNPAY ghi khoản thu lúc 21:44:36; IPN nhận lúc 21:45:06. Order chuyển paid với
  đúng một giao dịch succeeded, nguồn ipn, số tiền 99.000 VND.
- Outbox giao sự kiện thành công lúc 21:45:06. Có đúng một grant PLUS active.
- Patient detail trả paid. Admin detail trả verified và lịch sử thu tiền trả
  một dòng với tổng 99.000 VND. POST reconcile trả 404.
- CLI đối soát lại đúng đơn trả `{"repaired":false}`. Đọc MongoDB sau CLI
  vẫn thấy một giao dịch, một outbox event và một grant PLUS.
- Đây là smoke Sandbox trên local qua tunnel. Staging và production chưa kiểm thử.

Khi IPN thất lạc, vận hành phải kiểm tra Merchant Portal
và tình trạng callback hoặc dùng chức năng gửi lại IPN nếu được hỗ trợ.
Job phục hồi chỉ can thiệp khi đã có bằng chứng thu.
