# Rà soát khoảng trống implementation ngày 17 11 2026

## Kết luận

Backend DA2 đã có nền tảng cho identity local, RAG vector cơ bản, VNPAY Sandbox
và Chronic Care. Tuy nhiên, các tài liệu sản phẩm và blueprint còn mô tả một tập
hợp khả năng rộng hơn runtime hiện tại. Những phần đó phải được coi là backlog có
thứ tự và exit gate riêng, không phải là tính năng đã hoàn tất.

Tài liệu này là kết quả đối chiếu source, migration, controller, service, test và
contract có trong repository tại ngày 17/11/2026. Nó không thay thế OpenAPI cho
contract runtime, và không kết luận trạng thái của frontend repository riêng hay
môi trường triển khai.

Ký hiệu: **có runtime** = nhìn thấy source phục vụ capability; **còn thiếu** =
chưa có implementation tương ứng với đặc tả/blueprint; **cần quyết định** = không
nên code trước khi product owner chốt policy.

## Phạm vi và nguồn đối chiếu

| Nhóm                             | Nguồn chính đã đối chiếu                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| Identity và authorization        | `apps/api/src/modules/authentication/`, `docs/product-spec.md`, OpenAPI                             |
| RAG và AI                        | `apps/api/src/modules/ai-advisory/`, `plan/rag-upgrade-blueprint.md`, `docs/product-spec.md`        |
| Billing và payment               | `apps/api/src/modules/billing/`, migration/test payment, `docs/product-spec.md`                     |
| Consultation, notification và P1 | `apps/api/src/modules/consultations/`, `apps/api/src/modules/notifications/`, product/business spec |
| Handoff/release                  | `docs/fe-integration/`, `docs/runbooks/`, roadmap và generated contracts                            |

## Những năng lực đã có bằng chứng source

| Nhóm                      | Có runtime                                                                                                                                | Bằng chứng trọng tâm                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Auth local                | Register/login JWT, refresh-token rotation theo family, logout-all, OTP reset qua Redis, doctor approval gate                             | `authentication/application/services/auth.service.ts`, `authentication/domain/entities/auth-session.schema.ts`                           |
| Billing subscription      | Plan snapshot phía server, PaymentOrder idempotent, VNPAY signed IPN là authority, outbox grant, grant reconciliation, Patient read       | `billing/application/services/payment-order.service.ts`, `subscription-payment-grant.service.ts`, `test/cc7-payment.integration-spec.ts` |
| RAG cơ bản                | Upload/parse/chunk/embed, Atlas Vector Search, lọc `isActive`, `reviewStatus=approved`, `validUntil`, AI conversation/history và AI quota | `ai-advisory/application/services/retrieval/`, `infrastructure/adapters/retrieval/atlas-vector-store.service.ts`                         |
| Chronic Care/consultation | Care Program, task/rule/alert/report/export; scheduled booking, check-in và scheduled queue                                               | `chronic-care/`, `consultations/`, integration/E2E suites                                                                                |
| Delivery nền              | Transactional outbox, Redis, worker/runbook, OpenAPI và realtime generated artifact                                                       | `infrastructure/outbox/`, `docs/runbooks/`, `apps/api/openapi/`                                                                          |

## Khoảng trống RAG và AI

| ID     | Trạng thái       | Khoảng trống đã xác minh                                                                                                                                                                                                                             | Hướng đóng và exit gate                                                                                                                          |
| ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| RAG-01 | Còn thiếu        | `AiDocument`/`AiDocumentChunk` chưa có version, `contentHash`, nguồn, chuyên khoa, ngôn ngữ, trang/section, parent-child metadata hay provenance đủ để tạo citation đáng tin.                                                                        | Migration forward-only; lifecycle document-version; test filter/expiry/duplicate và DTO citation không lộ storage metadata.                      |
| RAG-02 | Còn thiếu        | Upload hiện ingest đồng bộ rồi auto-approve chính document do người upload tạo. Manual re-ingest hiện ném lỗi “not implemented”. Archive/delete chưa có worker/job idempotent để deactivate/rebuild index an toàn.                                   | Tách upload, review và ingestion job; approve theo document; re-ingest idempotent; archive/version replacement phải loại chunks khỏi retrieval.  |
| RAG-03 | Còn thiếu        | Retrieval chỉ vector với threshold cố định `0.85`, dedupe theo content. Chưa có Atlas full-text/hybrid, RRF, reranker, MMR, parent context hoặc threshold đã hiệu chỉnh.                                                                             | Evaluation set tiếng Việt được review; benchmark recall/citation trước-sau; chỉ rollout khi score/latency/cost đạt ngưỡng công bố.               |
| RAG-04 | Còn thiếu        | Safety service hiện chỉ kiểm tra độ dài message. Chưa có intent/emergency router, Evidence Gate, citation validator hoặc bắt buộc answer chỉ dùng evidence. Một nhánh orchestration còn có fallback sang kiến thức chung khi internal context trống. | Rule/router deterministic trước LLM; no-evidence path phải refuse/clarify/escalate; test red-team cho emergency, prescription và thiếu evidence. |
| RAG-05 | Còn thiếu        | Chưa có PubMed/MEDLINE adapter, PII/PHI scrubber, external-evidence cache, KnowledgeCandidate lifecycle hay promotion có kiểm duyệt.                                                                                                                 | Bổ sung sau RAG-01..04; test không gửi PII/ảnh ra ngoài, rate-limit/cache và PMID/content-hash dedupe.                                           |
| RAG-06 | Còn thiếu        | Chưa có evaluation dataset, trace/quality/cost observability hoặc dashboard feedback-to-quality.                                                                                                                                                     | Dataset versioned, offline eval trong CI/release gate, trace redaction và SLO cho ingest/retrieval.                                              |
| RAG-07 | Để sau benchmark | Multi-query, agentic workflow và GraphRAG/Neo4j chỉ là hướng blueprint, không có use case/benchmark chứng minh cần thiết.                                                                                                                            | Không nhận vào implementation trước khi RAG-01..06 có evidence và owner xác nhận use case.                                                       |

## Khoảng trống payment và billing

| ID     | Trạng thái     | Khoảng trống đã xác minh                                                                                                                                                          | Hướng đóng và exit gate                                                                                                                                         |
| ------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PAY-01 | Còn thiếu P1   | Chưa có full-refund workflow: policy snapshot, admin approval, provider refund request/status, idempotency/retry/reconcile, đảo grant và audit.                                   | Chốt legal/product refund policy trước; provider sandbox evidence cho success/reject/timeout/replay; cấm partial refund/chargeback/auto-refund trong slice này. |
| PAY-02 | Cần quyết định | Payment hiện chỉ mua/gia hạn Subscription. Consultation charging chưa tồn tại và `care_program_included` bắt buộc không được tạo charge riêng.                                    | Viết contract giá, tax/invoice, cancel/no-show/refund và invariant policy trước schema/code. Không ghép vào PAY-01.                                             |
| PAY-03 | Còn thiếu P1   | Patient history/read đã có nhưng Admin billing dashboard, history export, provider-reference masking contract và aggregate usage ngoài consultation chưa có projection canonical. | Bounded projection/index/explain; redaction/privacy test; frontend owner xác nhận page contract.                                                                |
| PAY-04 | Cần quyết định | Billing read hiện không expose public refund-policy summary; unlimited consultation và aggregate AI/Care Program/family usage chưa có contract.                                   | Chốt DTO business-safe và meter semantics trước khi thêm API/index.                                                                                             |

## Khoảng trống auth, privacy và account lifecycle

| ID      | Trạng thái                          | Khoảng trống đã xác minh                                                                                                                                                                               | Hướng đóng và exit gate                                                                                                                                |
| ------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AUTH-01 | Còn thiếu P1                        | OAuth identity/linking chưa có provider, entity hay controller dù product spec có `(provider, providerAccountId)` và gọi OAuth là P1 feature-gated.                                                    | Chọn provider, account-link/unlink/recovery policy, CSRF/state/PKCE và tests cho collision/merge. Không tự gộp theo email.                             |
| AUTH-02 | Cần làm rõ rồi mới làm              | Local registration trả token ngay; source hiện không có lifecycle email verification. Sequence diagram từng mô tả trạng thái pending verification, trong khi product rules chỉ yêu cầu account active. | Owner chốt activation policy cho Patient và Doctor. Nếu bắt buộc verify, thêm token lifecycle, resend/rate limit, login gate và migration/UX contract. |
| AUTH-03 | Còn thiếu                           | Refresh request vẫn nhận `userId` từ body dù service kiểm tra claim; logout hiện revoke mọi session của user, chưa có current-session identifier, list/revoke device/session hay session-facing API.   | Chuẩn hóa refresh từ refresh-token subject, định nghĩa logout current/all và device/session UX; authorization/replay/regression tests.                 |
| AUTH-04 | Cần khắc phục trong hardening slice | Auth registration có log toàn bộ DTO và gửi email OTP trực tiếp từ request; điều này không khớp mục tiêu safe logging/outbox delivery của product spec.                                                | Redact log, đưa delivery qua outbox hoặc ghi rõ exception có retry/observability; test đảm bảo password/OTP/document URL không vào log/event.          |
| AUTH-05 | Chưa có scope chốt                  | MFA/passkey, self-service account deletion/export/retention và consent lifecycle tổng thể không có contract/source rõ.                                                                                 | Product/privacy owner định nghĩa legal retention và recovery trước khi đưa vào roadmap committed.                                                      |

## Khoảng trống nghiệp vụ và delivery khác

| ID       | Trạng thái                       | Khoảng trống đã xác minh                                                                                                                                                                                                                                                                                                                                                                                 | Hướng đóng và exit gate                                                                                                                                                                         |
| -------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CARE-01  | ✅ Đã triển khai E1              | E1 đưa `doctorProfile.bookingSettings` thay bridge ENV cho scheduled booking; pilot chỉ hỗ trợ `instant`, `approval_required` vẫn chưa được nhận. Migration/verifier, API Doctor/Admin, snapshot regression, worker/outbox rehearsal và pilot aggregate đã có evidence.                                                                                                                                  | Tiếp tục theo dõi vận hành staging/production; CARE-02 vẫn phụ trách unified on-demand queue/ETA sau khi có thêm dữ liệu.                                                                       |
| CARE-02  | Còn thiếu hậu DA2                | Unified on-demand queue và ETA có dữ liệu vận hành chưa được làm; scheduled queue đã có.                                                                                                                                                                                                                                                                                                                 | Đo scheduled pilot trước; policy fairness/priority/cancel/race và realtime contract cần chốt.                                                                                                   |
| CARE-03  | Cần quyết định                   | Scheduled consultation quá 24 giờ chưa xử lý chỉ được cảnh báo/review; disposition/quota tiếp theo chưa chốt.                                                                                                                                                                                                                                                                                            | Product owner chốt disposition; test không double-count/release quota.                                                                                                                          |
| DEL-01   | Còn thiếu P1                     | Frontend Patient/Doctor/Admin, Payment Return UI và full Web E2E nằm ở repository khác; backend handoff không chứng minh consumer journey.                                                                                                                                                                                                                                                               | Pin generated contract version, consumer contract tests và E2E do owner frontend chạy.                                                                                                          |
| ADMIN-01 | Còn thiếu                        | Booking hiện dùng ENV bridge; refund policy, feature flag và business configuration chưa có một governance/version/audit surface thống nhất.                                                                                                                                                                                                                                                             | Chốt owner, version/snapshot, role/audit và hard-limit trước khi mở Admin command/config API.                                                                                                   |
| FAM-01   | Đã triển khai; gate E2 chưa đóng | Contact search là GET like + pagination ở Users; FE chọn Patient record và create bằng ID. Không có collection lookup trung gian. Migration/verifier, DDD core boundaries, transactional idempotency, health sharing, worker và redaction đã có evidence; Atlas/local integration 19 tests, Redis limiter hai connection 1 test, unit 20 tests, HTTP contract E2E 2 tests và build/contract checks pass. | Còn staging deploy/worker smoke và FE consumer validation; test full repository integration trên Atlas bị suite ngoài E2 chặn bởi DB-name limit. Xem evidence E2; giữ trạng thái chưa hoàn tất. |
| NTF-01   | Backend core đã triển khai; release gate mở | Campaign lifecycle/batch-cursor, owner-scoped inbox/device API, transactional outbox, category push policy, FCM adapter/retry và migration đã có; local synthetic unit/Mongo/HTTP evidence ghi tại E4. | Firebase credentials/ADC trong secret manager, thiết bị test opt-in, FCM thật accepted/invalid/retry/opt-out/account-switch, staging worker smoke, FE consumer validation và kill-switch rehearsal. |
| RTC-01   | Backend core đã triển khai; release gate mở | Call eligibility, active-session authorization, REST ICE/TURN credentials, versioned Socket.IO signaling, Redis lease/pub-sub, cross-instance integration và unit evidence đã có. | TURN staging, hai client thật qua relay/NAT, reconnect/disconnect/session revoke/consultation end, FE/mobile media permission/teardown, staging load/failure smoke. |
| RTC-02   | Backend đã triển khai; gate mở | Các API lời mời, đổi trạng thái nguyên tử, hint Socket.IO, gửi Android qua FCM và kiểm tra accept trước RTC-01 khi bật flag. | Web/mobile consumer, Android Telecom trên thiết bị thật, TURN relay và evidence triển khai. |
| MED-01   | Còn thiếu P1                     | Medication adherence chưa có model/command/policy runtime.                                                                                                                                                                                                                                                                                                                                               | Chỉ nhận sau Care Program P0; consent/reminder/adherence có safety boundary, không tự kê/đổi thuốc.                                                                                             |
| MOD-01   | Còn thiếu P1                     | Manual violation moderation có runtime; AI-assisted classification/recommendation chưa có.                                                                                                                                                                                                                                                                                                               | AI chỉ gợi ý, Admin là outcome authority; bias/privacy/audit test trước enablement.                                                                                                             |
| MOB-01   | Còn thiếu P1                     | Mobile Patient/Doctor không nằm trong repository và chưa có consumer implementation evidence.                                                                                                                                                                                                                                                                                                            | Contract pin, critical journey E2E và security/privacy review tại repository mobile.                                                                                                            |
| DIR-01   | Thiếu tại ngày audit; core được bổ sung 26/11–27/11, release gate còn mở | Tại snapshot 17/11 chưa có runtime. Follow-up đã thêm `care-directory` DDD module, specialty/mapping, Facility lifecycle, Patient search, Google Places adapter, migration/index/verifier. Duplicate review chạy lúc tạo và verify; quyết định Option A được nhúng theo cặp trong Facility (tối đa 50), Place ID gắn qua metadata update; unique Place ID và verify guard giữ race invariants. Local Mongo tests không chứng minh staging/provider production. Provider preview vẫn transient; tên/địa chỉ/tọa độ Google không persist. | Cần corpus TP.HCM từ nguồn chính thức được super_admin duyệt; Google credential/provider smoke; FE consumer validation; staging deploy/worker smoke và rollback rehearsal. Legal owner cần xác nhận Places terms áp dụng. AI-assisted search nằm sau E3. |
| OPS-01   | Giữ nguyên Phase F               | KPI aggregate và operations dashboard chưa có; đây là `CC-OPS-001` sau DA2.                                                                                                                                                                                                                                                                                                                              | Theo đúng Phase F của roadmap mới; không dùng seed/demo để suy ra kết quả lâm sàng.                                                                                                             |

**E4 follow-up (27/11/2026):** NTF-01 và RTC-01 backend core đã triển khai và có
evidence local trong `docs/evidence/phase-e4-ntf-rtc-2026-11-27.md`. Đây không phải
staging/production smoke và chưa xác nhận FE/mobile consumer. Audience campaign
được xử lý theo batch/cursor thay cho bảng recipient. DEL-01 và MOB-01 giữ trạng
thái độc lập, không được suy ra hoàn tất từ các backend slice này.

## Mâu thuẫn tài liệu cần sửa trước khi nhận slice

1. `docs/sequence/README.md` vẫn ghi Availability/scheduled/check-in/queue và
   Patient billing read là chưa hoàn tất, trái với source, tests và roadmap ngày
   17/11. Bản cập nhật cùng đợt này đã sửa map trạng thái.
2. Product spec mô tả nhiều requirement đích của RAG (metadata/citation/review) và
   auth/OAuth nhưng không đánh dấu rõ phần nào chưa có runtime. Roadmap mới là
   nguồn ưu tiên về thứ tự triển khai; audit này là bảng truy vết.
3. `plan/rag-upgrade-blueprint.md` là kiến trúc đích, không phải bằng chứng hoàn
   thành. Bản cập nhật cùng đợt này thêm liên kết trạng thái để tránh đọc nhầm.

## Thứ tự đề xuất

1. Hoàn tất release smoke ngoài source nếu có deployment; không mở rộng scope DA2.
2. Nhận **AUTH-03 + AUTH-04** như một security hardening slice nhỏ; **AUTH-02**
   chỉ sau quyết định activation.
3. Làm RAG theo thứ tự **RAG-01 → RAG-02 → RAG-04 → RAG-06 → RAG-03**. PubMed chỉ
   sau Evidence Gate và PII boundary hoạt động.
4. Chỉ nhận **PAY-01** sau khi policy refund được owner phê duyệt; giữ consultation
   charging là quyết định độc lập.
5. Làm **CARE-01/02/03**, P1 delivery và Phase F theo capacity, không trộn với
   payment/RAG security slice.

Mỗi slice phải cập nhật OpenAPI/realtime nếu surface thay đổi, migration/verifier
nếu persistence thay đổi, và contract frontend trước khi ghi nhận hoàn thành.

## E2 bổ sung — HealthMetric sharing

Companion summary/trend dùng cửa sổ tuần/tháng/quý/năm/toàn lịch sử/custom;
mặc định tuần hiện tại theo `Asia/Ho_Chi_Minh`, end-exclusive. Patient contract
được giữ nguyên; lịch sử chỉ được phân trang theo request, không giới hạn grant.
Xem ADR và evidence E2 cho query sharing, projection và compatibility details.

### Trạng thái xác minh 24/11/2026

Các lệnh invitation cũ hiện dùng transactional idempotency receipt; integration
test xác nhận retry create song song chỉ reveal artifact một lần, retry command
không nhân đôi outbox và key accept không thể phát lại kết quả sang invitation
version mới. Migration `202611241020` và `202611241030`, verifier/no-op, Atlas
test integration (19 tests), local integration (19 tests), limiter Redis hai
connection (1 test), Family Companion unit (20 tests), HTTP E2E (2 tests),
typecheck/build/OpenAPI/realtime/boundary đều đã chạy PASS trong phiên này.
Evidence chi tiết nằm trong `docs/evidence/phase-e2-family-companion-2026-11-23.md`.

**E2 vẫn chưa hoàn tất:** database/worker smoke chỉ trên Atlas test và local,
chưa có staging/production deployment evidence; phần transaction/use-case
orchestration còn tập trung trong Mongoose adapter và cần review/refactor DDD
cuối; cần FE consumer validation từ repository FE. Không được đánh dấu gate ✅
trước khi owner cung cấp staging deployment/worker access và consumer evidence.

Đã thêm API cấp/thu hồi/xem quyền và đọc summary/trend theo FamilyLink; quyền
đọc là grant độc lập và mặc định tắt. Trạng thái nghiệm thu và giới hạn test,
migration, worker, DDD được theo dõi tại `docs/evidence/phase-e2-family-companion-2026-11-23.md`;
chưa suy ra E2 đã hoàn tất chỉ từ sự tồn tại của API.

Review tiếp 24/11: request DTO của HealthMetric sharing đã được chuyển khỏi
controller sang `presentation/dto`. API trend hiện trả điểm đo gốc với `from`/
`to` tùy chọn; chưa có default tuần/bucket. Việc tái sử dụng Patient view cần
giữ authorization theo FamilyLink và projection allowlist; không thể forward
nguyên response `GET /health-metrics` vì DTO Patient còn có patient ID, source
reference và metadata validation. Product decision về period/timezone/markers
đang chờ; đề xuất trong ADR E2.

## Review follow-up sau merge — 25/11/2026

Đã xử lý các vấn đề auth/Chronic Care được phát hiện khi review nhánh merge:

- Google mobile handoff hiện proof-bound bằng challenge/verifier riêng của app;
  callback chỉ phát ticket ngắn hạn, Redis shared store consume một lần và chỉ
  exchange hợp lệ mới tạo session. OAuth browser tiếp tục dùng Passport state,
  Google PKCE và cookie binding.
- Signup Google tạo User/OAuthIdentity transactionally; chỉ claim OIDC
  `email_verified=true` đặt trạng thái verified. GET User/login không còn backfill
  ngầm. Account cũ xử lý qua command dry-run-first và verifier read-only.
- Enrollment transition ghi outbox/audit/idempotency trong transaction; worker
  kiểm tra revision/trạng thái hiện tại, retry và reconciliation cập nhật CareTask.
  Task command/review/evaluation/reminder fail-closed khi enrollment inactive.
- Validator số phiên bản catalog được sửa bằng migration tiến `202611251000`;
  CC000 lịch sử giữ nguyên.

Unit, integration, local HTTP E2E, typecheck/build, OpenAPI/realtime/boundary,
local migration/verifier và worker boot evidence được ghi tại
[`docs/evidence/merge-review-fixes-2026-11-25.md`](evidence/merge-review-fixes-2026-11-25.md).
Consumer FE/mobile, Google provider smoke và API/worker staging vẫn BLOCKED vì
không có consumer/device/provider/staging evidence trong phiên. Do đó Phase A/E2
không được đánh dấu hoàn tất. Account Google không có email vẫn cần quyết định và
API authenticated add/change-email riêng nếu muốn hỗ trợ xác minh email sau signup.
