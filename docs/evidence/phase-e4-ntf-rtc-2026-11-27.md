# Evidence E4 — NTF-01 và RTC-01

- Ngày: 27/11/2026, khoảng 22:53–23:18 (Asia/Ho_Chi_Minh)
- Phạm vi: backend source, local MongoDB replica set, local Redis, synthetic data
- Actor chạy lệnh: Codex trong worktree người dùng
- Không commit.
- Đây không phải staging hoặc production smoke.

## Khảo sát/contract

- API/worker test target: MongoDB `127.0.0.1:27018` replica set và Redis `127.0.0.1:16379`.
- Không xác nhận quyền deploy hoặc staging endpoint trong phiên này.
- `apps/api/.env.example` đặt `NOTIFICATION_CAMPAIGNS_ENABLED=false`, `NOTIFICATION_FCM_ENABLED=false`, `RTC_ENABLED=false`; FCM project ID và TURN secret/URLs để trống mẫu.
- Đã kiểm tra hiện diện cấu hình trong `apps/api/.env` mà không in giá trị: FCM project/ADC và TURN URL/secret đều chưa cấu hình; không có thiết bị test hoặc staging endpoint được cung cấp.
- Không in hoặc lưu credential thật. Chưa có evidence FCM gửi tới thiết bị, TURN relay hai client, staging/production hoặc FE/mobile consumer.
- OpenAPI/realtime artifacts được kiểm tra trong repository; realtime contract phiên bản `2.1.0`.

## Hạng mục và kết quả

| Slice/gate | Trạng thái | Evidence |
| --- | --- | --- |
| Campaign domain/use case, super_admin HTTP guard, status/revision/idempotency | PASS (local test) | `apps/api/test/notification-campaign-authorization.e2e-spec.ts`; `apps/api/src/modules/notifications/domain/campaign/notification-campaign.spec.ts` |
| Audience batch/cursor, transactional inbox+outbox+checkpoint, restart/retry | PASS (local Mongo replica set) | `apps/api/test/notification-campaign.integration-spec.ts` |
| Device token unique/rotation/owner removal và token redaction | PASS (local Mongo) | `apps/api/test/device-token.integration-spec.ts` |
| Inbox owner scope, arbitrary POST blocked, internal device delivery IDs redacted | PASS (local HTTP + Mongo synthetic) | `apps/api/test/notification-inbox-ownership.e2e-spec.ts` |
| FCM payload allowlist/invalid token/transient mapping | PASS (provider unit; Firebase mocked) | `apps/api/src/modules/notifications/infrastructure/providers/firebase-push.provider.spec.ts` |
| Campaign/FCM kill switch | PASS (unit) | `apps/api/src/modules/notifications/application/services/notification-campaigns.service.spec.ts`; `apps/api/src/modules/notifications/application/services/deliver-notification-push.service.spec.ts` |
| Consultation call eligibility, participant/session/lifecycle policy | PASS (unit) | `apps/api/src/modules/consultations/domain/policies/consultation-call.policy.spec.ts`; `apps/api/src/modules/consultations/application/services/consultations/consultation-call.service.spec.ts` |
| Redis lease, cross-instance signaling and session revoke propagation | PASS (local Redis, two adapter instances) | `apps/api/test/consultation-call-signaling.integration-spec.ts`; `apps/api/test/auth-session-revocation.integration-spec.ts` |
| Typecheck/build/boundary/OpenAPI/realtime/diff checks | PASS (local) | Commands listed below |
| Migration apply/no-op/database verifier | PASS (fresh local isolated replica-set test DB; synthetic schema) | DB `healthcare_e4_ntf_rtc_0db736ac959d4388b3d73697ce222018`; version `202611271120`, 54 collections, 146 managed indexes |
| Real FCM smoke on an opted-in test device | BLOCKED | Firebase credentials/authorized test device not evidenced in this environment |
| TURN relay with two real clients, disconnect/reconnect/media teardown | BLOCKED | TURN staging credentials/endpoints and two client devices not evidenced |
| Staging deploy/worker smoke, FE/mobile consumer validation and rollback rehearsal | BLOCKED | No staging deploy/consumer environment was established in this worktree session |

## Commands run

PASS:

- `pnpm --filter api typecheck`
- `pnpm --filter api build`
- `pnpm --filter api boundary:check`
- `pnpm --filter api openapi:check`
- `pnpm --filter api realtime:check`
- `git diff --check`
- Fresh-database sequence: `pnpm --filter api database:migrate`; `pnpm --filter api database:migrate -- --expect-noop`; `pnpm --filter api database:verify` → `version=202611271120, collections=54, managedIndexes=146`.
- Validator probe: inserted and removed a synthetic notification in the existing isolated local test DB; MongoDB accepted `readAt: null` under the installed validator.
- Unit: focused campaign/push/provider/call policy and call-service command → 6 suites/22 tests passed.
- Mongo/Redis integration: campaign, device token, session revocation and Redis call signaling → 4 suites/10 tests passed.
- HTTP/E2E: campaign super_admin authorization and inbox ownership/redaction → 2 suites/2 tests passed.
- OpenAPI and realtime artifacts were regenerated; `openapi:check` and `realtime:check` pass. Route inspection confirms `/api/v1/notifications` exposes GET only; no public notification-create POST is registered.

Lint was run with `pnpm --filter api lint` and exited 1. Focused `eslint --quiet` over the changed Notifications/Consultations implementation and tests passed with no errors. The final API-wide `eslint --quiet` reports 12 existing errors in RAG ingestion and Care Directory tests/provider code; no errors are in the changed E4 files. Lint is non-blocking by the established phase convention.

## Security/privacy observations

- No real PHI, FCM token, Firebase credential, TURN secret, SDP/ICE candidate or provider payload was written to this evidence.
- FCM carries only a generic non-sensitive visible banner plus an inbox pointer; the app must fetch content from the authorized API. Provider acceptance is not proof of display or read.
- Source producer review: CareTask reminders map to `patient_task_reminder`; Consultation request/update/recovery to `consultation_update`; Family Companion to `family_companion`; Care Alert to `care_alert`; HealthMetric alerts to `health_metric`; campaigns to `campaign`. Billing currently has no inbox notification producer. OTP/email verification stays in Authentication.
- Redis tests prove adapter-level cross-instance relay/lease, not real Socket.IO gateway behavior under staging load or media transport.
- Session revoke prevents subsequent server signaling, but cannot force-stop already established P2P media before client teardown arrives.

## Gate disposition

NTF-01 and RTC-01 backend implementation gates have local evidence. Their operational/consumer exit gates remain open; do not mark these slices complete or mark E4 complete until the blocked smoke/consumer items above are evidenced. DEL-01 and MOB-01 remain separate and unchanged.
