# HealthAI Roadmap sau DA2 phiên bản 2

> Cập nhật: **26/11/2026**
> Nguồn: source audit, `docs/product-spec.md`, RAG blueprint, migration, test,
> OpenAPI và realtime contract trong repository.
> Đây là roadmap hiện hành. [`roadmap.md`](roadmap.md) được giữ làm snapshot DA2
> trước khi tái cấu trúc.

Ký hiệu: ✅ hoàn tất có evidence · 🚧 đang thực hiện/điều kiện vận hành · ⏳ chưa
nhận.

## 1. Trạng thái hiện tại và việc tiếp theo

Backend DA2 đã hoàn tất trong phạm vi repository và đang ở trạng thái
**conditionally ready**. Phần còn lại gồm release smoke ở môi trường triển khai,
hardening identity, nâng RAG, billing P1 và các feature hậu DA2.

### Ba việc tiếp theo

1. Hoàn tất **Giai đoạn 0**: smoke worker/provider/storage ở môi trường deploy.
2. Thực hiện **Giai đoạn A**: đóng các quyết định identity và sửa hardening có rủi
   ro bảo mật trước khi mở feature mới.
3. Bắt đầu **Giai đoạn B**: xây nền RAG có provenance, review và citation đáng tin.

## 2. Sơ đồ thực hiện

```mermaid
flowchart LR
    P0[0 Release smoke] --> A[A Identity và policy gate]
    A --> B[B Trusted RAG foundation]
    B --> C[C Retrieval quality và external evidence]
    A --> D[D Billing và refund]
    A --> E1[E1 Consultation policy]
    E1 --> E2[E2 Family Companion]
    E2 -. "E3 core chạy song song; gate release E2 vẫn mở" .-> E3[E3 Facility directory]
    A --> E4[E4 Delivery channels]
    E1 --> E5[E5 Clinical P1]
    C --> F[F Operations metrics]
    D --> F
    E3 --> F
    E4 --> F
    E5 --> F
```

### Thứ tự ưu tiên mặc định

| Thứ tự | Giai đoạn                               | Lý do                                                          |
| -----: | --------------------------------------- | -------------------------------------------------------------- |
|      0 | Release smoke                           | Đóng điều kiện deploy còn lại mà không mở rộng source scope    |
|      1 | A — Identity và policy gate             | Giảm rủi ro security/privacy, chốt authority trước feature mới |
|      2 | B — Trusted RAG foundation              | Citation/safety là prerequisite của mọi nâng cấp RAG           |
|      3 | C — Retrieval quality/external evidence | Chỉ tối ưu hoặc gọi nguồn ngoài sau khi RAG nền đáng tin       |
|      4 | D — Billing/refund                      | Chỉ code sau khi policy/legal/provider semantics được duyệt    |
|      5 | E — Product P1 theo wave                | Nhận từng wave theo dependency và capacity                     |
|      6 | F — Operations metrics                  | Làm khi P0/P1 được chọn đã ổn định và có dữ liệu vận hành      |

Giai đoạn D và các wave E có thể chạy song song với B/C nếu đã qua Giai đoạn A,
có owner riêng và không dùng chung capacity critical. Không chạy song song hai
slice cùng sửa một aggregate, migration hoặc contract consumer.

### Chính sách lint cho các giai đoạn sau A

Warning baseline của toàn repository hiện vượt budget đã cấu hình và đang được ghi
nhận riêng tại evidence Phase A. Từ **Giai đoạn B trở đi**, kết quả full-repository
lint fail chỉ vì warning baseline **không chặn** bắt đầu hoặc đóng exit gate. Vẫn bắt
buộc: không có ESLint error; các file mới/sửa trong phase phải lint sạch; không tăng
budget, không tắt rule, không thêm suppression để che warning. Full lint vẫn được
chạy/ghi evidence để theo dõi debt, nhưng không dùng warning count cũ làm lý do giữ
phase ở trạng thái chưa hoàn tất.

## 3. Quyết định đã chốt

Tất cả quyết định dưới đây đã được Product Owner chấp thuận ngày 17/11/2026.
Chúng không còn chặn quyết định scope; riêng hoàn tiền thật của PAY-01 vẫn không được enable cho đến
khi có xác nhận Finance/Legal và evidence provider/sandbox.

| ID     | Trạng thái                 | Quyết định áp dụng                                                                        | Slice      | Owner xác nhận                   | Kết quả phải ghi                                                              |
| ------ | -------------------------- | ----------------------------------------------------------------------------------------- | ---------- | -------------------------------- | ----------------------------------------------------------------------------- |
| DEC-A1 | ✅ Chốt                    | Local account mới vào `pending_verification`                                              | AUTH-02    | Product + Security               | State machine, resend, recovery, login gate                                   |
| DEC-A2 | ✅ Chốt                    | Một OIDC provider (Google) chỉ cho Patient OAuth-only, PKCE/state, không auto-merge email | AUTH-01    | Product + Security               | Hai phương thức độc lập; collision local từ chối an toàn, không link/unlink   |
| DEC-A3 | ✅ Chốt                    | Logout mặc định current session; có `logout-all` riêng                                    | AUTH-03    | Product + Security               | API/UX contract và audit event                                                |
| DEC-B1 | ✅ Chốt                    | `ai_manager` upload/manage; Admin approve/reject/archive/delete và chọn active version    | RAG-01/02  | `ai_manager` + Admin             | Sub-role guard, transition/audit, replacement/expiry policy                   |
| DEC-B2 | ✅ Chốt                    | Citation bắt buộc; chốt ngưỡng sau baseline tiếng Việt đầu tiên                           | RAG-04/06  | Medical content owner + AI owner | Provenance fields và quality/SLO threshold                                    |
| DEC-C1 | ✅ Chốt                    | PubMed chỉ Layer 2 sau Evidence Gate hoặc user yêu cầu y văn mới                          | RAG-05     | Product + Privacy + AI owner     | Evidence threshold, PII scrub, provider rate policy                           |
| DEC-D1 | ✅ Chốt có gate enablement | Full-only, 7 ngày, Admin duyệt, mock timeout → failed; gate hoàn thật mở                        | PAY-01     | Product + Finance/Legal          | Policy snapshot, usage eligibility, approval và kết quả mock                   |
| DEC-D2 | ✅ Hoãn                    | Không triển khai consultation charging trong roadmap hiện tại                             | PAY-02     | Product + Finance                | Giữ invariant `care_program_included`; scope nhận lại cần pricing/tax/invoice |
| DEC-E1 | ✅ Chốt                    | Instant pilot; policy canonical/snapshot; không tự xử lý lịch quá 24 giờ                  | CARE-01/03 | Product + Operations             | Booking settings, disposition, quota transition                               |
| DEC-E2 | ✅ Chốt                    | Chỉ `missed_task_reminder` và `weekly_progress`, default off                              | FAM-01     | Product + Privacy                | Invite/revoke, reminder content, PHI boundary                                 |
| DEC-E3 | ✅ Chốt                    | Danh mục nội bộ do super_admin duyệt là nguồn chính; Google chỉ khi chủ động; không giới hạn gói; AI để sau | DIR-01 | Product + Admin owner | TP.HCM, taxonomy, lifecycle, location/privacy, Places policy |

### Cách áp dụng các quyết định

#### Identity và account

**DEC-A1 — Email verification:** Đã chốt chọn `pending_verification` cho tài
khoản local mới. Chỉ cho phép verify/resend và chỉnh thông tin tối thiểu trước khi
email được xác minh; chặn AI, booking và payment. Doctor chỉ được hoạt động khi
cả email đã verify và `doctorProfile` đã được Admin approve. Lý do: tránh tạo
account spam hoặc dùng email không thuộc người đăng ký, nhưng vẫn giữ recovery rõ
ràng. Không phát full access token trước verify; dùng verification token ngắn hạn
hoặc session hạn chế. Nếu chưa chốt, giữ flow hiện tại và không nhận AUTH-02.

**DEC-A2 — OAuth:** Đã chốt bắt đầu bằng **một provider OIDC chuẩn (Google)**,
chỉ tạo/đăng nhập Patient OAuth-only. Local password và Google OAuth là hai phương
thức tài khoản độc lập: không linking, unlinking hay re-authentication endpoint.
Callback dùng PKCE + `state`; không tự gộp account theo provider email. Nếu Google
trả về email đã thuộc local account, từ chối signup an toàn và hướng người dùng đăng
nhập bằng password; không tạo Patient OAuth-only thứ hai. Lý do: giảm bề mặt
account-takeover và recovery ambiguity. Chỉ xem xét provider thứ hai sau khi policy
này, audit và collision handling ổn định.

**DEC-A3 — Session logout:** Đã chốt `logout` mặc định chỉ revoke **current
session**, có command riêng `logout-all`; reset password, refresh replay hoặc
Admin security action vẫn revoke toàn bộ family/session liên quan. Lý do: user
không bị đăng xuất khỏi mọi thiết bị khi logout một máy, nhưng sự cố bảo mật vẫn
fail-closed. UI phải hiển thị danh sách session/device và thời điểm hoạt động gần
nhất, không hiển thị token hoặc IP chi tiết không cần thiết.

#### RAG và dữ liệu y tế

**DEC-B1 — Duyệt knowledge base:** **Đã chốt.** Role `ai_manager` hiện có là
uploader/manager của knowledge-base: tạo draft, upload file, chỉnh metadata và
gửi yêu cầu ingest/re-ingest. Admin có toàn quyền approve/reject/archive/delete và
quyết định version active. `ai_manager` không được tự approve tài liệu của mình.
Mọi transition phải ghi actor/time/reason; chỉ document version `approved + active`
mới được retrieval. Version mới chỉ thay version active sau approval; archive/hết
hạn phải loại chunk khỏi retrieval ngay. Cần bổ sung/siết guard sub-role trong source
vì controller hiện mới thể hiện quyền ở cấp Admin tổng quát.

**DEC-B2 — Citation và benchmark:** Đã chốt bắt buộc citation gồm tên nguồn,
version, source URL, page và section khi dữ liệu có; câu trả lời không đủ evidence
phải nói rõ giới hạn hoặc chuyển hướng, không dùng kiến thức chung để kết luận.
Benchmark cần một tập câu hỏi tiếng Việt được review, đo ít nhất citation
correctness, evidence coverage, unsafe/no-evidence response, latency và cost.
Không chốt ngưỡng số tuyệt đối trước khi có baseline; owner chốt ngưỡng bằng kết
quả baseline đầu tiên.

**DEC-C1 — PubMed/MEDLINE:** Đã chốt chỉ gọi Layer 2 khi Layer 1 thiếu evidence
hoặc user yêu cầu y văn mới, sau Evidence Gate. Query phải bỏ PII/PHI, ảnh, health
history; kết quả cache TTL và không tự ingest vào internal knowledge base. Lý do:
giữ nguồn curated nội bộ là authority, hạn chế rủi ro privacy/cost và tránh biến
search external thành medical recommendation không kiểm soát.

#### Billing và consultation

**DEC-D1 — Full refund (mock trong môi trường test):** Phạm vi đã thảo luận là MVP `full_only`, cửa sổ **7 ngày (168 giờ)**,
mọi ngưỡng quyền lợi trả phí bằng `0`, luôn cần Admin approval và unknown/timeout
chuyển `failed` với MockRefundProvider. Có thể duyệt lại cùng hồ sơ. Đây là mặc định review trong product spec; Finance/Legal
phải xác nhận trước enablement. Lý do: policy đơn giản, kiểm toán được và không
cần quy đổi phần trăm sử dụng mơ hồ. Không nhận partial refund, chargeback hoặc
auto-refund trong slice này.

**DEC-D2 — Consultation charging:** Đã chốt **hoãn** khỏi roadmap execution
hiện tại. Subscription payment đã có ranh giới rõ; charging từng consultation kéo
theo pricing, tax/invoice, cancellation/no-show, dispute/refund và provider
reconciliation mới. Nếu nhận sau này, `care_program_included` phải bị chặn charge
ở schema, command và test race/retry; không suy ra ngoại lệ từ ledger thiếu.

**DEC-E1 — Booking policy:** Đã chốt giữ `instant` là default pilot, đưa policy
vào `doctorProfile.bookingSettings` có hard limit và snapshot tại booking. Chỉ bật
`approval_required` sau khi có UX/queue SLA cụ thể. Với lịch quá 24 giờ chưa xử lý,
trước mắt tạo operational review/reminder, **không tự no-show, cancel hay release
quota** khi chưa có policy được duyệt. Lý do: tránh làm sai quyền lợi/ledger do suy
đoán vắng mặt.

#### Family và facility directory

**DEC-E2 — Family Companion consent:** Đã chốt chỉ mở hai quyền P1 rõ ràng:
`missed_task_reminder` và `weekly_progress`, mặc định đều tắt. Patient luôn nhận
nhắc trước; contact chỉ nhận reminder tối thiểu sau grace period. Không gửi metric,
severity, diagnosis, Doctor name, AI/chat/consultation content; urgent không gửi
mặc định. Revoke có hiệu lực ngay và không vô hiệu hóa account độc lập của contact.

**DEC-E2 invitation:** Invitation dùng cùng một lifecycle cho contact đã có hoặc
chưa có account. Backend tạo deep-link, QR và short code 6 chữ số cho cùng một
invitation version; link/QR chứa opaque token, không chứa PHI. Invitation hết hạn
sau 7 ngày; short code hết hạn sau 15 phút, one-time, rate-limit và lưu hash.
Người chưa có account phải đăng ký Patient, verify email rồi mới accept. Người đã
có account redeem sau khi đăng nhập. Contact search là GET thông thường trong
Users module: like trên tên/email/số điện thoại đã xác minh, có pagination và trả
Patient record có ID để người mời chọn. Create invitation nhận `contactUserId` và
backend xác minh lại; không lưu lookup reference/collection trung gian.

**DEC-E3 — Facility directory:** Đã chốt danh mục nội bộ do `super_admin` duyệt
là nguồn chính; chỉ Facility `verified` được Patient tìm thấy. Pilot áp dụng tại
TP. Hồ Chí Minh và không giới hạn theo gói. Google Maps/Places chỉ được gọi khi
Patient chủ động mở rộng tìm kiếm hoặc `super_admin` tìm candidate; không tự gọi
khi nội bộ không có kết quả. Vị trí chính xác chỉ dùng cho request hiện tại, không
log mặc định. Place ID được lưu bền vững; tên/địa chỉ Places chỉ là preview tạm có
attribution, không đưa vào Facility draft/receipt/audit/cache. Tọa độ Places chỉ được trả tạm trong preview, không lưu trong database. super_admin phải nhập và
kiểm tra dữ liệu được công bố từ nguồn chính thức độc lập trước khi verify.
External result luôn gắn nhãn chưa xác minh nội bộ, không tự promote. E3 không dùng AI suy luận bệnh,
specialty, vị trí hay xếp hạng; AI-assisted search được triển khai sau E3.

## 4. Giai đoạn 0 — Release operation ngoài source

**Trạng thái:** 🚧 — source/local/provider smoke đã có evidence; chưa đạt
deploy-exit gate.
**Kết quả mong đợi:** backend DA2 được enable an toàn ở môi trường deploy; không
đánh đồng source green với production ready.

### Yêu cầu

- Smoke API và worker với MongoDB/Redis thực tế.
- Smoke VNPAY, email, AI provider và private export storage.
- Kiểm tra feature flag, lag/dead-letter, retry và rollback/kill switch.
- Pin OpenAPI/realtime version cho frontend repository.

### Evidence 17/11/2026

| Hạng mục                                                     | Kết quả       | Giới hạn còn lại                                                                                    |
| ------------------------------------------------------------ | ------------- | --------------------------------------------------------------------------------------------------- |
| MongoDB/Redis, migration/verifier/no-op, API health, worker  | ✅ PASS local | Chưa thay thế rehearsal staging/production-equivalent                                               |
| SMTP, Gemini generation/embedding, private export Cloudinary | ✅ PASS       | Chỉ dùng payload/artifact kỹ thuật không PHI; export kiểm tra cả signed URL hết hạn                 |
| Outbox retry/dead-letter/requeue/crash recovery              | ✅ PASS local | Cần alert/dashboard thực tế cho `outbox.health` và pending lag                                      |
| VNPAY/IPN/reconciliation                                     | 🚧 BLOCKED    | Callback public cấu hình không reachable; chưa có signed/duplicate IPN hoặc reconciliation evidence |
| Rollback/kill switch và frontend contract pin/Web E2E        | 🚧 BLOCKED    | Cần rehearsal deployment và evidence từ frontend repository                                         |

Chi tiết lệnh, actor, redaction boundary và owner action nằm tại
[`docs/runbooks/phase0-release-evidence-2026-11-17.md`](../docs/runbooks/phase0-release-evidence-2026-11-17.md).
Private export smoke đã phát hiện/sửa một lỗi URL download trong source; regression
test, typecheck, build và generated-contract checks đều pass.

### Trình tự

1. Deploy feature disabled-by-default.
2. Chạy migration/verifier/no-op và health probe.
3. Smoke từng provider/worker theo runbook.
4. Enable từng feature, quan sát lag/error rồi ghi release evidence.

### Exit gate

- Có evidence môi trường, người thực hiện, thời điểm và kết quả từng smoke.
- Rollback/kill switch đã thử hoặc được xác minh bằng rehearsal.
- Không có raw PHI/payment/provider secret trong log/evidence.

**Điều kiện còn thiếu để chuyển ✅:** VNPAY portal/callback public hoạt động và
signed-IPN/reconcile smoke pass; deployment có alert cho outbox lag/dead event và
kill-switch rehearsal; frontend repository pin contract và chạy critical Web E2E.

## 5. Giai đoạn A — Identity security và policy governance

**Trạng thái:** 🚧 — AUTH-01..04 đã có implementation, migration/verifier, unit/integration/E2E, OpenAPI/realtime/boundary evidence tại `docs/phase-a-exit-evidence-2026-11-18.md`. Chưa chuyển ✅: full-repository lint đang fail do 635 warning vượt budget 402 (không có lint error); không hạ budget/che giấu technical debt để đóng gate.
**Kết quả mong đợi:** identity/session an toàn, policy authority rõ và đủ nền để
nhận OAuth, refund, booking config và các feature P1.

### Yêu cầu

| Slice    | Nội dung                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------- |
| AUTH-03  | Refresh lấy subject từ token; current/all-session logout; list/revoke session/device; replay protection    |
| AUTH-04  | Xóa log DTO nhạy cảm; chuẩn hóa email delivery qua outbox hoặc exception có retry/observability            |
| AUTH-02  | Email activation/resend/login gate theo DEC-A1                                                             |
| AUTH-01  | Google OAuth Patient-only, PKCE/state, collision/recovery UX; không auto-merge hoặc link/unlink bằng email |
| ADMIN-01 | Version/audit/role ownership cho business policy, feature flag và technical hard limit                     |

### Trình tự

1. Sửa AUTH-04 và bổ sung test không log password/OTP/document URL.
2. Chuẩn hóa AUTH-03, giữ compatibility window nếu consumer đang dùng body `userId`.
3. Ghi các quyết định DEC-A1..A3 vào product spec/ADR và cập nhật contract.
4. Implement AUTH-02 nếu email verification được nhận.
5. Implement AUTH-01 sau khi local lifecycle/recovery ổn định.
6. Dùng ADMIN-01 làm policy framework cho Giai đoạn D/E; không tạo generic raw-config API.

### Exit gate

- Authorization/replay/cross-user/current/all-session regression xanh.
- Secret/OTP/password/verification document không xuất hiện trong logs/events.
- OAuth có PKCE/state, collision local/password và OAuth-only recovery tests nếu được bật.
- OpenAPI, migration/verifier và frontend auth contract khớp source.

**Evidence 2026-11-18:** database migration `202611181200`, `202611181210` và `202611181220` đã apply; verifier PASS tại schema version `202611181220` (44 collections, 122 managed indexes). Full unit: 51 suites/183 tests PASS; integration: 23 suites/115 tests PASS; E2E: 4 suites/16 tests PASS. Xem evidence file cho command/giới hạn. Lint riêng các file Phase A PASS không warning, nhưng full-repository lint FAIL vì warning baseline tồn đọng; owner cần xử lý hoặc chấp nhận chính thức một remediation plan trước khi Phase A được đánh dấu ✅.

**Review follow-up 25/11/2026:** mobile Google OAuth được bổ sung app verifier-bound
handoff qua Redis dùng chung; callback không tạo session, exchange một lần mới tạo
session. Google User/OAuthIdentity tạo trong transaction; email chỉ verified khi
claim OIDC đáng tin cậy xác nhận. Backfill account cũ là lệnh dry-run riêng. Local
unit/integration evidence và các gate chưa chạy được ghi tại
`docs/evidence/merge-review-fixes-2026-11-25.md`. Phase A vẫn 🚧 cho tới khi consumer
FE/mobile validation và staging/provider smoke có evidence; account Google không có
email hiện chưa có luồng authenticated add/change-email.

## 6. Giai đoạn B — Trusted RAG foundation

**Trạng thái:** ✅ (evidence 2026-11-18)
**Kết quả mong đợi:** mọi câu trả lời RAG biết nguồn nào được phép dùng, citation
trỏ được về document/version/page/section và thiếu evidence thì fail-safe.

### Yêu cầu

| Slice  | Nội dung                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| RAG-01 | Document/chunk version, provenance, language/scope, page/section, parent, `contentHash`, `ingestionVersion`   |
| RAG-02 | `ai_manager` upload/manage → Admin approve/reject → async ingest/re-ingest → activate/archive; job idempotent |
| RAG-04 | Safety/intent router, Evidence Gate, citation validator; bỏ fallback kiến thức chung khi thiếu evidence       |
| RAG-06 | Evaluation dataset tiếng Việt, trace redaction, quality/cost/latency observability                            |

### Trình tự

1. Ghi DEC-B1/B2 vào policy/ADR và chuẩn bị schema/index/search-definition migration.
2. Mở rộng document/chunk metadata, DTO và verifier.
3. Enforce `ai_manager` upload/manage và Admin approve/reject/archive/delete bằng
   sub-role guard; đưa ingestion/re-ingestion vào worker.
4. Đồng bộ archive/version replacement với chunk retrieval state.
5. Thêm Evidence Gate, citation validation và no-evidence response.
6. Tạo evaluation baseline trước khi tối ưu retrieval.

### Exit gate

- Retrieval chỉ lấy document/chunk approved, active, unexpired và đúng scope.
- Retry/re-ingest/archive không tạo chunk trùng hoặc serving version stale.
- Citation được kiểm tra server-side và không lộ storage/internal metadata.
- Emergency/prescription/no-evidence red-team tests xanh.
- Có benchmark baseline và rollback path.

**Evidence 2026-11-18:** migration `202611181230` và database verifier PASS (44 collections, 122 managed indexes). Unit 5 suites/10 tests, MongoDB integration 1 suite/1 test và governance E2E 1 suite/2 tests PASS; bao phủ role authority, retry/late archive, duplicate chunk/version, citation redaction và emergency/prescription/no-evidence policy. Xem `docs/evidence/phase-b-trusted-rag-2026-11-18.md`.

## 7. Giai đoạn C — Retrieval quality và external evidence

**Trạng thái:** ✅ (evidence 2026-11-23). DEC-B2/DEC-C1 đã được Product Owner chấp thuận 18/11/2026.
**Kết quả mong đợi:** tăng chất lượng retrieval có đo lường; chỉ dùng nguồn ngoài
khi evidence nội bộ không đủ và không gửi PII/PHI.

### Yêu cầu và trình tự

1. **RAG-03:** Atlas full-text + vector hybrid, RRF.
2. Thử reranker, MMR và parent context từng thành phần; chỉ giữ nếu benchmark tốt hơn.
3. Hiệu chỉnh threshold theo evaluation set, không dùng một ngưỡng cố định toàn hệ thống.
4. **RAG-05:** PII/PHI scrubber → PubMed/MEDLINE retriever → TTL cache → quarantined candidate discovery; không fusion external metadata vào patient response.
5. Thêm `KnowledgeCandidate` review/promotion và PMID/content-hash dedupe.
6. **RAG-07:** multi-query, agentic RAG hoặc GraphRAG chỉ khi có use case/benchmark riêng.

### Exit gate

- Quality/citation/latency/cost tốt hơn baseline theo ngưỡng DEC-B2.
- Test chứng minh không gửi ảnh, identity hoặc health history ra PubMed/provider ngoài.
- Provider failure/rate limit không làm hệ thống suy đoán hoặc auto-promote nguồn.

**Evidence 2026-11-23:** migration `202611181240` và database verifier PASS tại version
`202611181240` (45 collections, 122 managed indexes). Atlas `vector_index` và
`ai_document_chunks_fulltext` self-probe PASS; vector index đã được đồng bộ theo contract
3072 dimensions của Gemini và definition trong repository. Với chấp thuận rõ ràng của
Product Owner, 11 document/chunk synthetic, không PHI, được tạo cô lập trong `scope=benchmark`
qua script có confirmation, audit và outbox; chúng không nằm trong serving scope.

Benchmark Atlas thật chạy 3 lượt × 20 case: citation rate `100%`, expected-evidence match
`100%`, hybrid P95 `541ms`; vector-only P95 `635ms`, nên hybrid thấp hơn trần DEC-B2 `762ms`
(120% vector-only). Enforced runner PASS. Candidate API, promotion metadata-only sang
`AiDocument(source=pubmed)`, audit/outbox, unit, PubMed integration fail-closed và HTTP E2E
đều PASS. Patient-triggered PubMed discovery chỉ tạo candidate pending review; external metadata
không được đưa vào LLM context/citation trước khi `super_admin` promote rồi ingest/activate.
Evidence chi tiết: `docs/evidence/phase-c-retrieval-quality-2026-11-23.md`.
Không được dùng fixture synthetic như medical-content approval; knowledge y khoa thật vẫn phải
qua workflow review/ingest/activate.

- Mọi thành phần nâng cao có feature flag và rollback độc lập.

## 8. Giai đoạn D — Billing, refund và projection vận hành

**Trạng thái:** ⏳; policy đã chốt, chờ Finance/Legal và provider/sandbox gate
**Kết quả mong đợi:** bổ sung refund/admin read mà không phá invariant subscription
payment đã đóng gate.

### Yêu cầu

| Slice  | Nội dung                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| PAY-01 | Full refund có Patient request/Admin approve, provider status, idempotency/reconcile, grant reversal và audit |
| PAY-03 | Admin-safe billing projection, masked provider reference, bounded history/export và aggregate meter           |
| PAY-02 | Hoãn; nếu nhận lại là slice độc lập và phải cấm charge `care_program_included`                                |
| PAY-04 | Public refund-policy summary và meter semantics business-safe                                                 |

### Trình tự

1. Ghi DEC-D1 vào policy/ADR; xác minh VNPAY sandbox refund/query API và manual-review path.
2. Version/snapshot refund policy trong Plan/Order.
3. Implement PAY-01 state machine, outbox worker và reconciliation.
4. Bổ sung PAY-03 bounded projection/index/explain/redaction.
5. Gắn PAY-04 vào publish policy sau PAY-01; không thực hiện PAY-02 trong roadmap này.

### Củng cố luồng thanh toán hiện hữu

- Khóa một đơn mở theo Patient, xử lý IPN đảo thứ tự và đưa các response checkout về DTO chung.
- Dùng chung chuyển kỳ đã mua giữa resolver quyền lợi và worker. Đối soát theo cursor, giữ tín hiệu cho xung đột slot và lịch không hợp lệ.
- Billing Admin dùng `/admin/billing` và `super_admin`. Patient và Admin có service đọc riêng và dùng chung quy tắc lọc đơn. Chi tiết Admin hiển thị thông tin đơn. Lịch sử thu tiền đọc bằng chứng giao dịch thành công theo ngày VNPAY (BILL-20). [Evidence lịch sử thu tiền](../docs/evidence/billing-payment-history-2026-12-14.md) BILL-19 đã rút khỏi runtime. IPN là nguồn xác nhận tự động. Phục hồi grant dùng job và CLI với bằng chứng thu khớp đơn. [Evidence Billing IPN-only](../docs/evidence/billing-ipn-only-2026-12-14.md) PAY-01 triển khai bản mock trên môi trường test. [Evidence PAY-01 mock](../docs/evidence/pay01-mock-refund-2026-12-15.md) PAY-04 và gate hoàn tiền thật còn mở. [Evidence Billing Admin](../docs/evidence/billing-admin-refunds-2026-12-11.md)

### Exit gate

- Sandbox success/reject/timeout/replay và paid-without-refund-result được cover.
- Mock success ghi dòng hoàn mô phỏng, đảo đúng grant và giữ đơn `paid`. Xác nhận hoàn tiền thật là gate độc lập.
- Raw callback/hash/gateway error không lộ ra Patient/Admin projection.
- Partial refund, chargeback và auto-refund vẫn ngoài scope.

## 9. Giai đoạn E — Product P1 theo wave

**Trạng thái:** ⏳
**Mục tiêu:** hoàn tất các policy lõi còn mở của consultation trước, sau đó mở các
nghiệp vụ P1 theo dependency. E1 là core stabilization; E2–E5 là P1 có thể dừng ở
ranh giới wave mà không làm hỏng DA2.

**Điều kiện vào:** Giai đoạn A đã đạt exit gate. Mỗi wave chỉ khởi động khi có owner,
capacity, product decision và consumer contract tương ứng. Frontend page không được
ghi hoàn tất chỉ vì backend route tồn tại.

| Wave | Nhóm nghiệp vụ                            | Phụ thuộc               | Có thể dừng sau wave?             |
| ---- | ----------------------------------------- | ----------------------- | --------------------------------- |
| E1   | Consultation policy, booking, queue       | A                       | Không nếu đã nhận thay đổi policy |
| E2   | Family Companion                          | E1                      | Có                                |
| E3   | Facility directory                        | DEC-E3; review E2 trước release | Có; core có thể chạy song song với gate vận hành/consumer E2 |
| E4   | Notification/Realtime/Mobile/Web consumer | A; chọn từng slice      | Có                                |
| E5   | Medication adherence/AI moderation        | Care Program P0 ổn định | Có                                |

### E1 — Consultation policy

**Slice:** CARE-01..03.

**Trạng thái E1:** ✅ Hoàn tất exit gate implementation/release-rehearsal ngày
23/11/2026. Việc promote staging/production vẫn thuộc checklist vận hành của
owner có quyền deploy; không được hiểu là đã smoke production.

1. Thay ENV bridge bằng `doctorProfile.bookingSettings` có hard limit hệ thống, Admin override có lý do và snapshot.
2. Chốt/implement `approval_required` nếu được nhận.
3. Chốt disposition/quota cho scheduled quá 24 giờ.
4. Sau khi có dữ liệu pilot, thiết kế unified on-demand queue và ETA.

**Công việc thực hiện:**

1. Đưa `bookingSettings` về canonical Doctor profile: validation min/max, quyền
   Doctor/Admin, audit và migration/backfill rõ ràng. Pilot E1 chỉ cho phép
   `instant`; `approval_required` không được expose trước khi có UX/SLA riêng.
2. Snapshot `bookingPolicy`, notice, buffer, cancellation/check-in/no-show policy
   vào Consultation khi booking; không đọc lại mutable setting khi xử lý lịch cũ.
3. Tách command create/update slot, booking/reschedule/cancel/check-in/call-next/
   start/no-show/stale-recovery; giữ `Idempotency-Key` và conditional transition.
4. Thêm operational projection cho lịch quá 24 giờ và reason-code cho ETA `null`;
   không tự thay đổi ledger khi chưa có policy.
5. Đo lead time, no-show, overtime và queue wait để quyết định on-demand queue/ETA.

**Exit gate:** booking/cancel/no-show/stale/quota transitions có idempotency/race
tests; policy được snapshot và thay đổi không hồi tố lịch đã đặt; OpenAPI/realtime
contract, audit log và runbook recovery khớp runtime.

**Evidence E1 (23/11/2026, ✅ đã đóng exit gate):** migration canonical settings
và reconciliation index apply/no-op, database verifier pass; unit/integration
booking-queue và worker/outbox pass; worker process release rehearsal pass;
OpenAPI/realtime check, typecheck, build và boundary check pass; pilot aggregate
đã được ghi nhận (4 scheduled, lead time trung bình 948.39 phút, queue wait
trung bình 0.81 phút, 0 stale review). Chi tiết và lệnh tái hiện tại
`docs/evidence/e1-consultation-policy-exit-2026-11-23.md`. Không có claim deploy
staging/production trong evidence này; owner phải chạy checklist deploy thật
trước khi promote.

### E2 — Family Companion

**Trạng thái:** 🚧 Đang thực hiện. Phạm vi E2 được mở rộng với quyền Patient chủ động chia sẻ HealthMetric summary/trend cho Companion. Cần implementation, consent, kiểm soát truy cập, migration, test và evidence vận hành cho phạm vi mới; evidence cũ trong `docs/evidence/phase-e2-family-companion-2026-11-23.md` không chứng minh các yêu cầu mới đã hoàn tất.

**Slice:** FAM-01. **Phụ thuộc:** E1 ổn định.

1. Invite/accept/reject/revoke consent và `familyLinkLimit`.
2. Bệnh nhân được nhắc trước; người thân chỉ nhận delayed reminder tối thiểu.
3. Audit mọi thay đổi permission và delivery dedupe.
4. Pilot entitlement: FREE = 1, PLUS = 3, CARE = 5; invitation share bằng link/QR/
   short code, hỗ trợ contact chưa có account sau khi đăng ký Patient và verify
   email; tìm contact qua GET paginated trong Users, chọn record rồi create bằng ID.
5. Patient có thể cấp riêng quyền Companion xem summary/trend HealthMetric theo
   scope all/selected, toàn bộ lịch sử và dữ liệu mới, với consent và revoke.

**Công việc thực hiện:**

1. Tạo `FamilyLinks`, versioned permissions/reminders, unique constraints và
   migration/verifier; không thêm role `family` hoặc `FamilyGroup`.
   Invitation có thể chưa gắn `familyUserId`; lưu token/code dạng hash, TTL,
   attempt lock và invitation delivery mode để hỗ trợ link/QR/code an toàn.
2. Implement state machine `pending → active|declined|expired|revoked`, pause/resume
   và re-invite tăng `invitationVersion`.
   Search chỉ trả Patient active đã xác minh email, cùng thông tin tối thiểu để
   phân biệt record. API create không nhận email/phone và xác minh lại ID, role,
   trạng thái account, self-invite và duplicate. Người chưa có account đi qua
   Patient registration và email verification trước khi redeem share invitation.
   Search là use case trong Users, query port/adapter ở infrastructure directory;
   create/read/accept/reject có use-case entry point, còn domain không phụ thuộc
   NestJS/Mongoose, transaction AuditLog/Outbox và schema thuộc infrastructure.
3. Lưu hai consent P1 `missed_task_reminder`/`weekly_progress`; urgent chỉ là
   consent riêng nếu product owner bật sau này.
4. Worker quyết định reminder theo task/enrollment/grace/quiet-hours/frequency-cap,
   rồi ghi outbox idempotent; không đặt channel delivery vào domain entity.
5. Bổ sung Patient/contact views owner-scoped, revoke ngay và audit đầy đủ.
6. Triển khai grant chia sẻ HealthMetric theo invitation version, projection
   allowlist, authorization mỗi request, audit đọc và notification qua outbox;
   kiểm thử race, idempotency, redaction và cập nhật FE contract.
7. Mọi command có side effect phải idempotent trong transaction; redeem/accept/
   status/permission/regenerate dùng receipt chứa hash key/request và projection
   an toàn tối đa 7 ngày; create giữ unique key/request hash trên FamilyLink theo
   vòng đời link. Retry không nhân đôi state/audit/outbox; create/regenerate vẫn
   reveal link/QR/code đúng một lần, retry trả artifact unavailable.
   Revoke khi request đọc đang chờ phải làm request đọc fail-closed ở lần kiểm tra
   authorization sau truy vấn.

**Exit gate:** revoke có hiệu lực tức thì; reminder không chứa HealthMetric, Care
Alert, Doctor name hoặc consultation content; invitation/consent/reminder retry không
nhân đôi; authorization/privacy/revoke race tests và consumer empty/error states xanh.

**Review reminder — 24/11/2026:** các thiếu sót reminder đã được xử lý trong
`ScheduleFamilyReminders`/`DeliverFamilyReminder`, các port application và
Mongoose adapters: quota trượt 24 giờ theo Companion được conditional-write bằng
thời gian MongoDB trong transaction; delivery kiểm tra lại task, enrollment,
FamilyLink và permission; scheduler dùng keyset cursor `_id` theo batch 200;
reminder và outbox được ghi/hoãn cùng transaction. Patient missed-task notification
được tạo qua event riêng, có idempotency; Companion chờ Notification được persist,
hoãn nếu event còn chạy và suppress nếu event dead hoặc đã kết thúc mà không có
notification. Chi tiết và giới hạn race giữa Chronic Care lifecycle với dispatch ở
`docs/evidence/phase-e2-family-companion-2026-11-23.md`.

Đây chỉ là kết quả của reminder gate, không chứng minh toàn bộ E2 đã hoàn tất.
FamilyLink còn các phần DDD/race cần review riêng; FE consumer validation và
staging API/worker smoke vẫn chưa có evidence. Không bật feature hoặc đánh dấu E2
hoàn tất chỉ dựa trên local/test evidence.

**Ngữ nghĩa revoke đã chốt và khoảng trống:** yêu cầu là kiểm tra quyền cuối có
điểm tuyến tính hóa; hiện link, grant và subscription được đọc bằng các thao tác
riêng nên chưa chứng minh được điểm này khi revoke đồng thời. Không có distributed
response barrier; response đang bay có thể đến sau revoke. Cần triển khai và test
atomic authorization snapshot trước khi đóng gate race. FE phải xóa state/cache
ngay khi nhận kết quả revoke hoặc trạng thái link/quyền thay đổi.

**Đã chốt metric trend:** mặc định tuần lịch hiện tại theo `Asia/Ho_Chi_Minh`,
thứ Hai 00:00 đến thứ Hai kế tiếp 00:00, end-exclusive. API hỗ trợ preset
`week|month|quarter|year|all|custom`; `anchor=YYYY-MM-DD` điều hướng kỳ lịch.
Trend trả điểm đo gốc, summary tính trên toàn bộ cùng cửa sổ bằng thống kê
canonical Health Tracking. `period=all` cho phép duyệt toàn lịch sử; cửa sổ
request không thu hẹp quyền grant. Request v1 chỉ dùng `from/to` giữ nguyên
upper-bound inclusive; FE mới dùng `period=custom` với `[from,to)`. Chi tiết
contract và evidence được ghi tại ADR E2 và evidence E2.

**Cập nhật evidence 24/11/2026:** Atlas database test `healthcare` đã apply
`202611241020` và `202611241030`; no-op và verifier PASS tại version
`202611241030` (50 collections, 126 managed indexes). Integration test chạy trên Atlas
đã PASS sau khi dọn 10 database synthetic `fc_<32 hex>` do test suite tạo. API/worker
smoke trên database synthetic cô lập cũng PASS; xem evidence file để biết giới hạn
môi trường. E2 vẫn giữ 🚧 cho đến khi toàn bộ contract, DDD, regression suite và
evidence vận hành được review đồng nhất.

**Bằng chứng bổ sung 24/11:** Atlas Family Companion integration PASS 19/19;
local Family Companion integration 19/19, limiter Redis integration 1/1 (hai
connection độc lập), Family Companion unit 20/20, HTTP contract E2E 2/2; typecheck,
build, OpenAPI, realtime, boundary, migration no-op và verifier PASS. Replay
accept được khóa theo `invitationVersion`; create replay ổn định response và
không reveal artifact lần hai. Đây vẫn là test/smoke trên môi trường
test, không phải staging/production; DDD core boundary review đã xác nhận domain
thuần, use-case entry points, projection an toàn và transaction adapter đúng tầng.
E2 vẫn 🚧: consumer UI validation chưa chạy được vì FE consumer không có trong
workspace này; staging endpoint/deploy credentials/worker target cũng chưa được
cấu hình hoặc cung cấp. Docker Compose hiện chỉ là local Mongo/Redis. `.env.production`
được xác nhận `NODE_ENV=production` và không được dùng làm staging/test target.
Test local/Atlas không thay thế hai bằng chứng này.

**Review follow-up 25/11/2026:** CareEnrollment transition ghi
`care.enrollment.tasks.sync.v1` cùng enrollment, audit và idempotency trong một
transaction; worker đọc revision/status hiện tại, retry và reconciliation xử lý
task bị lệch. `CARE_MONITORING_AUTOMATION_ENABLED=false` vẫn cho phép hủy task của
enrollment inactive, nhưng trì hoãn tạo task active. Validator số phiên bản care
được sửa bằng migration forward-only `202611251000`; migration `CC000` không bị sửa
trong worktree. Local Mongo replica-set/Redis tests đã chạy, nhưng chưa có staging
API/worker smoke. Đây không đóng E2; các gate DDD/read-revoke, FE consumer và staging
ở trên vẫn giữ nguyên.

### E3 — Tìm cơ sở y tế

**Trạng thái:** 🚧 Core đã triển khai và local checks pass; release exit gate còn mở.
**Slice:** DIR-01. E3 core được làm trong khi E2 còn chờ staging/consumer evidence;
trước release phải review dependency và giữ nguyên trạng thái gate E2. Bắt đầu E3
không có nghĩa E2 đã hoàn tất.

**Quyết định bổ sung:** pilot TP. Hồ Chí Minh; `super_admin` duyệt Facility và
mapping. Mọi Patient active đều được tìm, không chặn theo FREE/PLUS/CARE;
`benefits.facilitySearch` được giữ nhưng không áp dụng làm gate trong pilot.
Program mapping ưu tiên disease mapping; thiếu mapping thì yêu cầu Patient tự chọn
specialty. Google Maps/Places chỉ chạy khi Patient bấm “Tìm thêm từ Google Maps”
hoặc super_admin tìm candidate; không tự gọi chỉ vì nội bộ trả rỗng. Admin tìm map
candidate theo `query` (tên/chi nhánh/địa chỉ) hoặc `specialtyCode` active; selector
là loại trừ nhau. Place type chỉ lọc taxonomy Google. Khi chọn Place ID, backend
kiểm tra receipt trước, gọi Place Details, lưu Place ID và trả preview tạm có
attribution. Tên/địa chỉ không persist; tọa độ chỉ được trả trong preview tạm. super_admin nhập dữ liệu sẽ công bố từ nguồn chính thức độc lập trước
khi verify. Vị trí Patient chỉ ở request body, không lưu/log/audit. AI-assisted
search được hoãn đến sau E3. Places policy được rà soát 26/11/2026: [Google Places
policies](https://developers.google.com/maps/documentation/places/web-service/policies).

Duplicate review đã được bổ sung: create manual/from-map kiểm tra draft, verified
và retired; verify kiểm tra lại verified; exact Place ID collision luôn chặn.
super_admin mở candidate hoặc xác nhận đúng cặp Facility IDs với reason theo
phương án A. Decision được lưu với audit; verify không hỏi lại cùng cặp, nhưng
candidate mới vẫn cần review. API cập nhật metadata Facility cho phép gắn Place
ID đã provider-validate vào Facility draft/verified hiện hữu, chỉ lưu ID và
không sửa Facility details. Decision được nhúng tối đa 50 cặp trong Facility;
guard HCMC được giữ để tuần tự hóa verify cạnh tranh.

**Thứ tự thực hiện:**

1. Tạo specialty catalog canonical và mapping versioned; super_admin duyệt nguồn.
2. Tạo Facility draft/revision; lúc tạo dò ứng viên trùng và cho super_admin mở
   candidate, gắn Place ID vào record có sẵn hoặc xác nhận cặp khác nhau theo
   phương án A; verify dò lại sau khi có địa chỉ/định vị/liên hệ, specialty active
   và nguồn chính thức được kiểm chứng độc lập.
3. Chạy migration forward-only, verifier/no-op; kiểm tra `2dsphere`, unique index,
   duplicate indexes, query plan và concurrency.
4. Mở Patient internal search/detail, verified-only, HCMC, stable sort, pagination,
   reason code và freshness.
5. Mở external search thành thao tác riêng, có consent khi gửi vị trí chính xác,
   attribution, timeout, Redis rate limit và kill switch riêng. Admin map-candidates
   hỗ trợ `query` theo tên/chi nhánh/địa chỉ hoặc `specialtyCode` active; Place type
   là filter Google riêng, không tự gán taxonomy nội bộ.
6. Khi Admin chọn Place ID, gọi Place Details sau receipt check; trả preview mới
   ngay lần đầu, lưu Place ID; tọa độ chỉ hiển thị tạm. Không persist
   tên/địa chỉ Google; Admin hoàn thiện draft từ nguồn chính thức và verify riêng.
7. Validate OpenAPI, FE contract/consumer, redaction, runbook và rollback.
8. Chỉ bật feature sau khi corpus được super_admin duyệt và staging smoke pass.

**Đã có trong source và kiểm tra local:** DDD module `care-directory`; catalog/mapping/Facility
draft-revision-verify-retire; duplicate review theo cặp và verify guard HCMC;
gắn Place ID vào Facility thủ công; Patient/Admin routes; Chronic Care public query
port; Mongo migration/index/verifier; Google Places adapter; flags mặc định tắt;
audit, idempotency và Redis rate limit. AI-assisted search không thuộc E3.

**Gate còn cần evidence thực tế:** corpus TP.HCM từ nguồn chính thức được
super_admin duyệt; Google credential và provider smoke; FE consumer validation;
staging API/worker/deploy smoke và rollback rehearsal. Không đánh dấu E3 ✅ nếu các
mục này chưa có.

### E4 — Delivery channels và consumer

| Slice  | Nội dung                                                           | Exit gate chính                                                         |
| ------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| NTF-01 | Campaign in-app, audience theo batch/cursor, FCM và opt-in theo thiết bị | Worker resume/retry không trùng inbox hoặc số đếm; FCM smoke trên thiết bị |
| RTC-01 | WebRTC foreground call, TURN và multi-instance realtime adapter    | Room/signaling authorize server-side; reconnect/load/failure evidence   |
| RTC-02 | Incoming call và ringing cho Consultation 1:1 | Invitation lifecycle, quyền participant, xử lý race/reconnect và consumer evidence |
| MOB-01 | Mobile Patient/Doctor critical flow                                | Contract pin, security/privacy và critical E2E; không có Admin mobile   |
| DEL-01 | Web Patient/Doctor/Admin và Payment Return consumer                | Generated client/contract tests và full Web E2E tại frontend repository |

**Phạm vi đợt đã duyệt:** NTF-01 và RTC-01. Triển khai campaign in-app trước,
sau đó đăng ký thiết bị và FCM. WebRTC foreground có thể triển khai song song
sau khi chốt quyền theo lifecycle Consultation. DEL-01 và MOB-01 vẫn ở backlog
E4; kiểm thử consumer push/call vẫn thuộc exit gate của hai slice đã nhận.

**Quyết định E4:** audience được đánh giá theo batch trong ranh giới tập user
cố định khi bắt đầu. Không dùng bảng recipient. Chỉ super_admin quản lý campaign
và chỉ hủy ở draft/scheduled. Inbox dùng chung cho campaign và thông báo hệ
thống; FCM áp dụng theo category và opt-in từng thiết bị. Email delivery để sau.
Đổi trực tiếp contract notification trong môi trường dữ liệu test. Chi tiết
quyết định và tiêu chí nghiệm thu nằm trong
[prompt triển khai E4](../docs/e4-implementation-prompt.md).

**Trạng thái cập nhật 27/11/2026:** đã triển khai backend core cho NTF-01 và
RTC-01 trong source; chưa đóng exit gate vận hành. Local Mongo replica-set,
Redis và synthetic HTTP/integration tests không thay thế FCM device smoke, TURN
relay smoke, staging hoặc FE/mobile consumer validation. NTF-01 và RTC-01 được
theo dõi riêng. DEL-01 và MOB-01 giữ nguyên backlog/trạng thái độc lập; E4 tổng
thể chưa hoàn tất.

**Gate còn mở riêng theo slice:**

| Slice | Đã có trong source | Bằng chứng cần thêm trước khi đánh dấu hoàn tất |
| ----- | ------------------ | ----------------------------------------------- |
| NTF-01 | Campaign lifecycle/worker, audience cursor, owner-scoped inbox/device API, outbox FCM adapter, retry/invalid-token handling, campaign authorization và migration | Staging deploy/worker smoke; FCM credential trong secret manager; thiết bị test đã opt-in để xác nhận accepted/invalid/retry/opt-out/account switch; FE consumer validation cho empty/error/forbidden/push deep-link; rollback/kill-switch rehearsal |
| RTC-01 | Consultation call policy, REST ICE/TURN config, versioned Socket.IO signaling, Redis multi-instance lease/pubsub, active-session authorization và revoke propagation | TURN server/secret staging; hai client thật qua TURN relay; reconnect/disconnect/session revoke/consultation end; FE/mobile camera/microphone lifecycle và permission validation; tải/failure smoke trên staging |

**Implementation boundary:** campaign audience cutoff dùng `startedAt` và chỉ
xét `createdAt < startedAt`; `(createdAt,_id)` giúp keyset pagination ổn định.
Cutoff dựa vào timestamp tạo do API instance ghi, nên đồng bộ đồng hồ của các
instance là điều kiện vận hành. Stats là số đã commit tới cursor, không phải
audience snapshot dự báo. FCM event lỗi không xóa inbox; accepted là xác nhận
provider nhận request. RTC revoke chặn signal tiếp theo nhưng không thể ép dừng
media P2P đã thiết lập trước khi client nhận chỉ thị teardown.

#### Giai đoạn tiếp theo — RTC-02: incoming call/ringing

**Trạng thái:** backend đã triển khai với flag mặc định tắt. RTC-02a có API lời
mời và hint Socket.IO. RTC-02b có outbox và gửi FCM tới thiết bị Android được đăng
ký. Gate UI Web/mobile, Android Telecom, TURN relay và rollout còn mở. Xem
[runbook RTC-02](../docs/runbooks/rtc-02-incoming-call.md) và
[evidence local](../docs/evidence/phase-rtc-02-2026-11-30.md).

**Quyết định đã duyệt (30/11/2026):** Patient và Doctor được gọi khi Consultation
call-eligible; ringing 30 giây; tất cả thiết bị hợp lệ có thể đổ chuông, chỉ accept
đầu tiên thắng; offline hoặc quá hạn chuyển missed/expired. Lưu lịch sử metadata
tối thiểu, không lưu SDP/media. Người gọi chọn audio/video; người nhận xác nhận
trước khi camera bật. Màn hình khóa được hiển thị **tên người gọi và role**;
không đưa dữ liệu lâm sàng hoặc nội dung Consultation vào push/lock screen.

**Trình tự:** RTC-02a hoàn thiện invitation và UI foreground; RTC-02b Android
background qua FCM và native call UI. Không thực hiện iOS trong phạm vi RTC-02,
bao gồm UI client và background incoming call trên iOS.
Mỗi bước nối RTC-01 sau accept, sau đó test race, reconnect, consumer, smoke và
rollback. Push có thể trễ hoặc không đến; client refetch state trước accept.

**Exit gate:** state transition có expiry và chống replay/race trên nhiều instance;
participant/session/lifecycle được kiểm tra lại; idempotency và bảo vệ cross-user;
disconnect/reconnect, consultation end và session revoke được xử lý rõ; không log
SDP/ICE, token hoặc PHI; client nhận incoming UI và accept/reject/cancel/timeout;
hai client thực hiện được call, test TURN relay, load/failure và rollback tại môi
trường có thể truy cập; contract FE/OpenAPI/realtime và evidence được cập nhật.
RTC-02 không tự đóng gate RTC-01, DEL-01 hoặc MOB-01. Background Android cần test
thiết bị thật, quyền hệ điều hành, trạng thái khóa/nền, push trễ và native teardown.

### E5 — Clinical và moderation P1

| Slice  | Nội dung                                                      | Exit gate chính                                        |
| ------ | ------------------------------------------------------------- | ------------------------------------------------------ |
| MED-01 | Medication regimen/reminder/adherence sau hai Care Program P0 | Consent/audit; không tự kê/đổi thuốc hoặc tạo severity |
| MOD-01 | AI gợi ý phân loại violation cho Admin                        | Admin là outcome authority; bias/privacy/audit tests   |

**Trình tự thực hiện:** MED-01 bắt đầu bằng schema/consent/reminder và deterministic
adherence read; MOD-01 bắt đầu bằng offline evaluation trên dữ liệu đã redacted,
sau đó mới thêm suggestion UI có audit. Không bật automated clinical/moderation action.

Metered TURN có thể được cấu hình thay shared-secret; credential tĩnh trả thời hạn `null`. Gate relay thực, consumer và staging vẫn cần evidence riêng.

## 10. Giai đoạn F — Hậu DA2: `CC-OPS-001` Product/operations metrics

**Trạng thái:** ⏳ Hoãn sau DA2

- [ ] KPI adherence aggregate.
- [ ] Alert acknowledgment time và follow-up conversion.
- [ ] Doctor review effort và AI summary acceptance.
- [ ] Conversion/usage theo tier; tách seed/demo khỏi dữ liệu thật.
- [ ] Bounded query, index/explain evidence và operations dashboard.

**Tiêu chí hoàn thành:** KPI query bounded/verified, không expose raw HealthMetrics và không trình bày demo data như kết quả lâm sàng.

**Phụ thuộc:** P0 DA2 đã ổn định và có dữ liệu vận hành phù hợp.

## 11. Bao phủ Product Spec

| Nhóm nghiệp vụ                                                                  | Nằm ở đâu                                       |
| ------------------------------------------------------------------------------- | ----------------------------------------------- |
| Care Program, task, rule, alert, Priority Inbox, report/AI summary              | DA2 baseline; KPI ở F                           |
| Identity, Doctor verification, OAuth/session                                    | A                                               |
| Scheduled/on-demand consultation, queue/check-in/chat/review                    | DA2 baseline; policy gap ở E1                   |
| RAG/AI advisory/knowledge base                                                  | B và C                                          |
| Plan, quota, VNPAY, cancel/refund/billing read                                  | DA2 baseline và D                               |
| Notification/outbox/worker/campaign/FCM                                         | DA2 baseline và E4                              |
| Family Companion                                                                | E2                                              |
| Facility directory                                                              | E3                                              |
| WebRTC/Mobile/frontend consumers                                                | E4                                              |
| Medication adherence/AI moderation                                              | E5                                              |
| Business configuration và operations data                                       | A, 0 và F                                       |
| IoT/Bluetooth, pharmacy/insurance, national EMR, microservices/Kafka/Kubernetes | Ngoài phạm vi; cần roadmap/product decision mới |

## 12. Definition of Done dùng chung

Một slice chỉ được chuyển ✅ khi đủ các mục áp dụng:

- Product decision/authority và non-goal đã ghi rõ.
- Authorization, ownership, privacy/redaction và safe logging tests.
- Idempotency/race/transaction/reconciliation cho critical command.
- Migration forward-only, schema manifest, verifier và no-op rehearsal.
- Query bounded, stable sort, index/explain evidence cho read path mới.
- OpenAPI/realtime generated artifact và consumer contract đồng bộ.
- Worker/provider có retry, dead-letter, observability, feature flag và rollback.
- Unit/integration/E2E phù hợp chạy xanh; không sửa database tay để demo.

## 13. Quy tắc cập nhật roadmap

- File này là roadmap hiện hành; không hồi tố `roadmap.md` hoặc các snapshot cũ.
- Mỗi thay đổi trạng thái phải kèm link/evidence trong audit, test hoặc runbook.
- Quyết định mới cập nhật bảng DEC trước khi thay đổi thứ tự/scope.
- Nếu một slice không đạt decision gate hoặc thiếu owner/capacity, giữ ⏳; không
  ghép ngầm vào slice khác.

- tổ chức lại ai-advisory
