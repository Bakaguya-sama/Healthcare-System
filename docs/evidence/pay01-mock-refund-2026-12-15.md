# Evidence PAY-01 — 15/12/2026

## Môi trường và đầu vào

- API/worker chạy local. Test MongoDB dùng replica set. Smoke dùng JWT từ đăng nhập hai tài khoản tổng hợp với vai trò Patient và super_admin.
- Target `MONGODB_URI` hiện tại là database test `healthcare` trên replica set từ xa. Đã đối chiếu tên database và chế độ VNPAY Sandbox trước khi apply. Preflight ghi nhận 0 hồ sơ refund cũ và 4 giao dịch thu. Giữ dữ liệu sẵn có.
- Replica set Docker local dùng database `healthcare_mock_refund_migration_20261215` và Redis test. Tất cả checkout dùng callback IPN tổng hợp có chữ ký hợp lệ. Không phát lệnh hoàn tiền ra ngoài.
- Biên nhận VNPAY đã xác minh là nguồn số tiền, mã khoản thu và providerPaidAt. JWT là nguồn actor/owner. Policy cố định trong snapshot tại checkout. Subscription, AI quota reservations và Consultation ledger là bằng chứng quyền và usage theo grant. Quyền không quy được về grant chặn duyệt.

## Kết quả migration và smoke

| Kiểm tra | Kết quả thực tế |
| --- | --- |
| Test database hiện tại, migration 202612151000 | Apply thành công, chạy lại no-op, verifier thành công với 61 collection và 156 index |
| Replica set Docker local | Apply thành công, chạy lại no-op, verifier thành công với 58 collection và 156 index |
| Smoke trên target hiện tại | PASS. Tag fixture `0331223818`. Qua API thật, gọi handler cho đúng outbox event của fixture. Hai lần gửi IPN chỉ ghi một khoản thu. Timeout chuyển failed và khôi phục grant active. Duyệt lại chuyển succeeded, huỷ đúng grant, giữ order paid. Hai dòng lịch sử, thu 5.000 VND, hoàn mô phỏng 5.000 VND, ròng 0. |
| Smoke local với BullMQ worker | PASS. Tag fixture `fd83b508cd`. Worker xử lý outbox thực. Timeout chuyển failed, duyệt lần hai succeeded. Order paid, grant cancelled, đúng hai dòng và tổng thu/chi 5.000 VND mỗi chiều. |

Trên target test hiện tại, smoke thành công giữ lại fixture tổng hợp gồm hai tài khoản test, một Plan, một đơn, khoản thu và khoản hoàn mô phỏng, hồ sơ hoàn tiền, grant đã huỷ và bản ghi vận hành liên quan. Các lượt chuẩn bị lỗi tại bước guard cấu hình dừng trước bước ghi dữ liệu. Smoke handler được giới hạn vào fixture để tránh chạy các job khác trên database dùng chung.

## Kiểm chứng tự động

| Lệnh | Kết quả |
| --- | --- |
| `pnpm --filter api test:unit billing simulate-vnpay-ipn --silent` | PASS, 11 suite và 30 test |
| MongoDB/HTTP integration liên quan | PASS, 6 suite và 64 test, gồm Billing, quota và Consultation |
| Billing MongoDB/HTTP sau bổ sung | PASS, 29 test, gồm gói đã xếp lịch, reservation chưa xử lý, dữ liệu cũ thiếu ngày/policy, rollback audit và retry cùng lượt, phân trang và biên ngày giao dịch |
| `pnpm --filter api typecheck`, `pnpm --filter api build` | PASS, exit 0 |
| `pnpm --filter api openapi:generate`, `pnpm --filter api openapi:check`, `pnpm --filter api boundary:check` | PASS, exit 0 |
| TypeScript FE, bảng API Billing, `git diff --check` | PASS. 19 hàng đúng 9 cột, khớp method/path OpenAPI |
| `pnpm --filter api test:e2e app.e2e-spec.ts --silent` | Exit 1, 5 pass và 1 fail ở assertion Auth login. Mock kỳ vọng một đối số, controller gửi thêm metadata userAgent. Các file Auth và test này giữ nguyên so với HEAD. |
| ESLint trên file TypeScript trong phạm vi với `--quiet` | Exit 0 ở lượt kiểm tra lỗi. |
| `pnpm --filter api lint` | Exit 1, 14 lỗi và 1.551 cảnh báo trên toàn API ở lượt chạy. Có cảnh báo Mongoose deprecation trong integration. |

## Gate còn mở

- Finance/Legal và vận hành Billing xác nhận chính sách hoàn thật, nguồn provider, các tình huống kết quả chưa rõ và settlement. Hoàn tiền thật chưa được enable.
- Đội FE kiểm tra consumer thật với OpenAPI, nhãn mô phỏng và hai chiều giao dịch. Workspace hiện dùng tài liệu và TypeScript tích hợp.
- Các quyền lợi không có ledger quy về grant cần chủ sở hữu từng module xác nhận nguồn attribution trước khi duyệt các gói bị chặn. Gồm Care Program, Family và quyền không đo theo grant.
- Smoke trên target test dùng worker handler theo đúng event. Smoke worker BullMQ thực chạy trên replica set local. Chưa thực hiện smoke trên staging hay hoàn tiền qua VNPAY.

[ADR](../adr/2026-12-15-pay01-mock-refunds.md) · [Runbook](../runbooks/billing-payment-evidence.md)
