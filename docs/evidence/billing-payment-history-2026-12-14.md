# Billing Admin và lịch sử thu tiền

> Evidence lịch sử trước khi gỡ QueryDr. Contract và bằng chứng runtime mới nằm trong [Billing IPN-only](billing-ipn-only-2026-12-14.md).

Kiểm chứng ngày 14/12/2026 theo múi giờ TP.HCM.

## Runtime

- BILL-11 tiếp tục là danh sách đơn, có thêm khoản thu thành công gần nhất cho
  các đơn trên trang. BILL-20 là lịch sử thu tiền, có khoảng ngày theo VNPAY
  và tổng VND của toàn bộ tập lọc. Lệnh BILL-19 đối soát từng đơn.
- IPN và QueryDr dùng chung phần ghi bằng chứng. Provider chỉ có một merchant
  được cấu hình cho deployment hiện tại. Giữ unique index theo mã provider.
  Khoản thu gốc giữ khóa nội bộ theo mã đơn. Khoản thu thêm dùng khóa
  `vnpay:<providerTransactionNo>` sau khi IPN và QueryDr khớp. Trường hợp
  xung đột giữ `review_required` và vẫn chỉ cấp một grant theo đơn.
- `providerPaidAt` lấy từ `vnp_PayDate`. Backend lưu UTC và ghi nguồn xác minh.
  Khoản thiếu ngày tra cứu được khi bỏ giới hạn ngày. Tham khảo [VNPAY IPN](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)
  và [VNPAY QueryDr](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html).

## Kiểm tra

| Kiểm tra | Kết quả |
| --- | --- |
| `pnpm --filter api typecheck`, `build`, `boundary:check` | PASS |
| `pnpm --filter api test:unit --testPathPatterns=modules/billing` | PASS, 28 test trong 9 suite |
| `pnpm --filter api test:integration` với `cc7-payment`, `patient-payment-order-read`, `patient-billing-read`, `billing-care-program-access`, `consultation-usage-ledger`, `scheduled-booking` | PASS, 59 test trong 6 suite. MongoDB 8.2 replica set cục bộ, HTTP/JWT thật, VNPAY giả lập. |
| `database:migrate` hai lần và `database:verify` | PASS apply, no-op và verifier. Version `202612141100`, 58 collection, 153 managed index. Chỉ dùng DB cục bộ cô lập. |
| Rehearsal migration với dữ liệu cũ tổng hợp | Chạy migration hai lần. Số khoản và tổng giữ nguyên ở 3 khoản, 297.000 VND. Một ngày hợp lệ được backfill. Hai khoản thiếu bằng chứng ngày vẫn chưa gán ngày. |
| `explain('executionStats')` | Dataset 1.027 giao dịch tổng hợp. Khoảng một ngày dùng `payment_history_by_date`, đọc 18 index keys và 18 documents. Kết quả này áp dụng cho tập và khoảng đã thử ở local. |
| OpenAPI generate/check, TypeScript FE và `git diff --check` | PASS. Đối chiếu artifact đầu lượt cho thấy chỉ thêm operation lịch sử thu tiền và đổi các schema Billing Admin liên quan. |

## Gate ngoài local

- Sandbox VNPAY chưa chạy. Cấu hình truy cập được chưa có
  `VNPAY_MERCHANT_IP`. Operator cấu hình IP của merchant sandbox và dùng một
  đơn test mới để xác minh QueryDr khi IPN chưa đến, kiểm tra IPN lặp và
  các điều kiện ký phản hồi. Dữ liệu giả lập kiểm chứng luồng đối soát khoản
  thu bổ sung. Nhà cung cấp cần chứng từ hoặc test case sandbox phù hợp để
  xác nhận hành vi ngoại lệ này ngoài local.
- Workspace hiện chỉ có API. FE owner tích hợp bảng, bộ lọc ngày và nút
  đối soát theo hai file FE integration rồi kiểm tra consumer trên staging.
- Database ứng dụng, staging và production chưa chạy migration trong lượt này.
