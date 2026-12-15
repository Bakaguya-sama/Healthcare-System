# PAY-01 — Hoàn tiền toàn phần mô phỏng

- Ngày quyết định: 15/12/2026.
- Phạm vi: Patient mua hoặc gia hạn gói, super_admin, worker Billing và lịch sử giao dịch trên test.
- Quyết định sản phẩm: DEC-D1. Hoàn tiền thật còn chờ gate Finance/Legal và provider.

## Luồng và dữ liệu

PaymentRefunds lưu một hồ sơ mỗi đơn. Yêu cầu giữ quyền dùng gói. Approve kiểm tra lại biên nhận đã xác minh, chính sách tại lúc mua và usage thuộc grant. Hồ sơ cũ thiếu ngày provider hoặc policy có thể gửi yêu cầu để xem xét, nhưng chỉ duyệt khi đủ bằng chứng. Reservation đang mở và quyền lợi thiếu ledger xác định được theo grant chặn duyệt.

Approve ghi quyết định, receipt, audit, outbox và giữ quyền trong một transaction. Cập nhật grant, AI quota và reservation Consultation dùng các điểm ghi cạnh tranh với việc giữ quyền. Việc cấp và chuyển kỳ cũng kiểm tra fence của đơn. Order vẫn giữ trạng thái đã thanh toán. Refund state được đọc từ hồ sơ hoàn tiền. Fence trên order chỉ điều phối quyền lợi.

Worker gọi adapter bên ngoài transaction theo cặp refund ID và attempt. Mock lỗi và timeout có kết quả cuối xác định. Retry kỹ thuật chạy cùng lượt. Duyệt lại sau failed dùng key mới và tăng lượt. Chốt kết quả có điều kiện theo hồ sơ, attempt, và trạng thái processing. Dòng tiền ra dùng transactionRef xác định từ hồ sơ và liên kết biên nhận gốc.

## Phạm vi vận hành

Mặc định tắt. Mock yêu cầu `VNPAY_SANDBOX=true` và `BILLING_MOCK_REFUNDS_ENABLED=true`. Hai cờ áp dụng độc lập với `NODE_ENV`. Chỉ bật trên target kiểm thử đã xác nhận. Scenario được cố định cho từng lượt từ lúc duyệt. Mặc định success. Kịch bản fail_then_success hoặc timeout_then_success mô phỏng lỗi lượt đầu và thành công ở lượt sau.

Migration tiến giữ dữ liệu, trạng thái và receipt lịch sử. API Admin dùng chung danh sách đơn để lọc hàng chờ và đọc lịch sử tiền vào/ra. FE gắn nhãn provider=mock. Timeout của cổng thật cần chính sách xác minh riêng trước khi enable.

[Runbook](../runbooks/billing-payment-evidence.md) · [Evidence](../evidence/pay01-mock-refund-2026-12-15.md)
