# Billing payment evidence and Atlas connectivity

## Tra cứu khoản thu

Dùng `GET /api/v1/admin/billing/orders` và `GET /api/v1/admin/billing/orders/:orderId`
với quyền `super_admin`. Đọc `reconciliationStatus` trên list/detail và
`nextPlanStartsAt` khi gói của đơn đã xếp lịch. Đọc khoản thu đã xác nhận qua
`GET /api/v1/admin/billing/transactions`. Lọc kỳ theo `vnp_PayDate` đã xác minh.
Bỏ lọc ngày để tìm chứng từ cũ thiếu ngày. Giá trị tổng là VND.

Nếu khách báo bị trừ tiền mà đơn chưa có bằng chứng thu, tìm đơn theo mã,
kiểm tra Merchant Portal và tình trạng IPN. Yêu cầu gửi lại callback nếu môi
trường VNPAY hỗ trợ. Return phục vụ điều hướng. Đơn chỉ được xác nhận tự động
qua IPN hợp lệ. API BILL-19 và QueryDr runtime đã được gỡ.

Trong môi trường Sandbox, đặt `VNPAY_RETURN_URL` trỏ tới trang hoặc bridge
đưa trình duyệt về ứng dụng. Đăng ký riêng URL
`https://<api-host>/api/v1/billing/payments/vnpay/ipn` với VNPAY cho Terminal.
Smoke truy cập callback bằng GET thiếu chữ ký phải trả HTTP 200 với
`RspCode=97`. Phép thử đó xác nhận route khả dụng; để kiểm chứng luồng thật,
tạo đơn Sandbox và kiểm tra khoản thu nguồn `ipn` cùng outbox/grant sau thanh toán.

`VNPAY_ENABLED=false` chặn tạo checkout qua API. IPN của các đơn đã phát
vẫn được xác minh. `PAYMENT_RECONCILIATION_ENABLED` chỉ điều khiển job quét
phục hồi quyền lợi, còn việc chạy worker để xử lý outbox là một điều kiện riêng.

## Phục hồi quyền lợi

Nếu đã thu nhưng chưa cấp hoặc xếp lịch gói, kiểm tra outbox
`subscription.grant.requested` và worker. Job định kỳ chạy theo
`PAYMENT_RECONCILIATION_ENABLED`. Vận hành có thể dùng CLI với target database
đã xác nhận:

```sh
pnpm --filter api billing:reconcile-payment-grants <orderId>
```

CLI và job yêu cầu đơn paid và giao dịch thành công khớp số tiền. Có thể chạy
lại an toàn. Nếu có `nextPlanStartsAt`, kiểm tra lịch và kỳ hiện hành trước
khi xử lý grant thiếu. Giữ migration `202612141100` cho lịch sử thu tiền.

## IPN cần kiểm tra

Với mã provider bổ sung hay xung đột, đọc AuditLog theo action
`payment_ipn_review_required` và entity ID đơn. Metadata nội bộ gồm mã provider,
số tiền và thời điểm IPN đầu tiên của cặp này. Callback lặp không nhân bản audit.
Nhánh review giữ `RspCode=99`. VNPAY có thể gửi lại IPN theo policy retry.
Khoản bổ sung nằm ngoài lịch sử thu và outbox cấp grant.

## Atlas connectivity probe

Run from `apps/api`:

```bash
pnpm database:probe
```

The command loads the API `.env` without replacing CI values, pings MongoDB with an 8-second connection timeout, and prints only the cluster host and latency. It never prints credentials or the full URI.

If it fails while the API process is connected:

1. In Atlas **Network Access**, add the current egress public IP of the terminal/runner.
2. Confirm the runner permits outbound DNS and TCP/TLS to Atlas. An IDE or agent sandbox may have a different egress policy from the already-running API process.
3. Re-run `pnpm database:probe`; do not broaden the allowlist permanently. Remove any temporary entry after diagnosis.

Do not use a public or Patient-facing endpoint to expose `PaymentTransaction.gatewayPayload`, VNPAY hashes, raw provider errors, or arbitrary database documents.

## Payment QR delivery

`POST /api/v1/billing/payments/orders` returns both the signed `paymentUrl` and
`paymentQrDataUrl`. The latter is an in-memory PNG data URL whose payload is exactly
the former; the client can render it directly as an image for another device to scan.

The API generates a QR only while an order is payable. Paid, cancelled, expired, or
newly expired orders return `paymentUrl: null` and `paymentQrDataUrl: null`. The QR
image and the signed URL are never persisted, logged, or returned by the read-only
order endpoint. A retry using the same `Idempotency-Key` while the order remains
payable receives a newly generated image for that order's currently valid signed URL.
