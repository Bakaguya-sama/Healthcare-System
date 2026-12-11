# HealthAI product specification

> **Lưu ý trạng thái (17/11/2026):** Tài liệu này chứa cả business rule đích và
> phạm vi sản phẩm, không tự nó chứng minh runtime đã có. Trạng thái implementation
> và backlog sau DA2 được đối chiếu source tại
> [implementation-gap-audit-2026-11-17.md](implementation-gap-audit-2026-11-17.md)
> và được sắp thứ tự tại
> [`plan/roadmap-v2.md`](../plan/roadmap-v2.md).

> Canonical product, role and safety specification. For Chronic Care command behavior, use [chronic-care-spec.md](chronic-care-spec.md); for delivery order, use [roadmap sau DA2](../plan/roadmap-v2.md).

## Business rules

# Healthcare Business Rules

## Mục đích và phạm vi

Tài liệu này mô tả các quy tắc nghiệp vụ có thể điều chỉnh trong quá trình phát triển. Hệ thống phục vụ theo dõi và hỗ trợ chăm sóc bệnh mạn từ xa kết hợp tư vấn trực tuyến; AI chỉ hỗ trợ thông tin, tóm tắt hoặc truy xuất tài liệu, không đưa ra chẩn đoán.

## Khái niệm chính

- AvailabilitySlot là khoảng thời gian bác sĩ mở cho bệnh nhân đặt lịch.
- Consultation là một yêu cầu hoặc một lịch tư vấn giữa bệnh nhân và bác sĩ.
- On-demand là bệnh nhân gửi yêu cầu tư vấn nhanh; bác sĩ quyết định chấp nhận hoặc từ chối.
- Scheduled là bệnh nhân chủ động chọn slot bác sĩ đã mở.
- Request status thể hiện kết quả xử lý yêu cầu hoặc quyền truy cập tư vấn.
- Session status thể hiện trạng thái thực tế của phiên tư vấn.
- Care Program là chương trình theo dõi có thời hạn, loại chỉ số, lịch đo và bộ rule có version.
- Care Enrollment là quan hệ Patient tham gia Care Program và Doctor được phân công theo dõi.
- Monitoring Task là nhiệm vụ đo chỉ số theo lịch; completion/adherence chỉ phản ánh hoạt động theo dõi.
- Care Evaluation là kết quả deterministic của rule engine; Care Alert là item cần Patient/Doctor chú ý và xử lý.

## Care Program và enrollment

1. MVP cam kết cả Care Program tăng huyết áp và tiểu đường; hai chương trình phải dùng chung domain model/rule engine.
2. Chỉ Patient active mới được enroll. Chỉ Admin có `program-management permission` được tạo/chỉnh draft Program Template; chỉ Doctor `active + approved` được khởi tạo enrollment cho Patient.
3. Patient phải xác nhận consent và mục đích sử dụng dữ liệu trước khi enrollment chuyển `active`; consent lưu version và timestamp.
4. Enrollment có trạng thái `pending`, `active`, `paused`, `completed`, `cancelled`. Chỉ enrollment `active` sinh Monitoring Task và Care Evaluation mới.
5. Mỗi enrollment phải tham chiếu đúng một Care Program version và bắt buộc có một Doctor `active + approved` phụ trách trước khi chuyển active.
6. Cập nhật template/rule set không được âm thầm đổi lịch sử. Enrollment đang chạy chỉ chuyển version theo thao tác có audit và effective time rõ ràng.
7. Patient có thể yêu cầu dừng chương trình; dữ liệu lịch sử được giữ theo chính sách retention/audit, không xóa cứng cùng enrollment.
8. Care Program không tạo quan hệ cấp cứu 24/7 và giao diện phải nêu rõ thời gian/phạm vi phản hồi của Doctor.
9. Program version đã publish là bất biến; chỉnh sửa tạo draft/version mới. Chỉ version published/active mới được dùng cho enrollment mới.
10. Baseline, eligibility, consent, task templates, reminder, rule set, review policy, content journey và completion criteria phải được snapshot hoặc tham chiếu version ổn định khi enrollment kích hoạt. Trong DA2, `taskTemplates` được nhúng trong từng phiên bản `CarePrograms`; nhiệm vụ đã sinh được lưu riêng trong `CareTasks`.
11. Baseline dùng schema `v1` allowlist gồm `key`, primitive `type`, `unit`, numeric `range`, `required` và `visibility`; enrollment lưu cả form và `programConfig.baselineSchemaVersion` snapshot. Không hỗ trợ expression thực thi hay workflow builder tự do; lỗi validation chỉ trả field key/reason code an toàn.
12. Task template P0 được snapshot trong enrollment và chỉ hỗ trợ lịch daily theo IANA timezone với `windowMinutes`. Backend persist UTC, dùng unique key xác định để retry không tạo task trùng, và tính adherence từ task required đã `completed` hoặc `missed`.
13. Doctor chỉ được tùy chỉnh các field được Program Template allowlist. Thay đổi patient-specific threshold hoặc review cadence phải có quyền, lý do và audit.
14. Admin quản lý lifecycle/version/publish/retire của Program Template và tạo/sửa/retire Rule draft qua `rule-management permission`; mọi Doctor `active + approved` có thể activate Rule mà không cần permission/approval riêng. Activate tự retire Rule active cũ của cùng Program version trong một thao tác audit.
15. Rule activation bắt buộc qua server validation cho declarative schema, operator allowlist, Program version và audit. Nguồn/căn cứ, simulation/test evidence là metadata tùy chọn trong DA2, không phải activation gate; AI vẫn không được tự phát hành Rule khi không có Admin/Doctor actor.
16. Doctor assignment bắt buộc ở mọi tier để xác định ownership và authorization; không mặc định tạo nghĩa vụ review định kỳ, SLA hoặc chat 24/7. Các quyền đó chỉ có khi Plan/Enrollment snapshot ghi rõ.
17. `pending -> active` chỉ xảy ra tự động khi đồng thời có Doctor `active + approved`, Program `published`, Care Rule `active`, entitlement hợp lệ, Patient đã chấp nhận đúng consent version và hoàn thành toàn bộ baseline bắt buộc. Thiếu một điều kiện thì enrollment vẫn `pending` và không sinh task/evaluation.
18. Assigned Doctor được chuyển `active -> paused` và `paused -> active` với lý do. Patient có thể gửi yêu cầu pause; Doctor phải xử lý yêu cầu trước khi resume. Resume phải kiểm tra lại Doctor, Program/Rule, consent và entitlement.
19. Assigned Doctor hoặc worker completion được duyệt có thể chuyển `active|paused -> completed` khi đạt completion criteria; phải lưu actor/reason. Patient rút consent làm enrollment chưa kết thúc chuyển `cancelled` ngay; chỉ Assigned Doctor được cancel với lý do.
20. `completed` và `cancelled` là trạng thái cuối, không reopen. Nếu Patient tiếp tục chương trình, Doctor tạo enrollment mới để giữ nguyên lịch sử và snapshot cũ.
21. Program catalog/read dùng projection theo audience: Patient và Doctor chỉ đọc version `published`; Patient không nhận baseline/task/source policy nội bộ, còn Admin nhận metadata lifecycle qua DTO tường minh thay vì raw document.
22. Enrollment read lấy JWT làm authority. Patient chỉ đọc enrollment của mình; Doctor `active + approved` chỉ đọc enrollment được assign. Query `patientId` không được mở rộng ownership.
23. Enrollment list/detail phải bounded, có pagination/filter/sort allowlist và stable `_id` tie-breaker. Detail chỉ trả summary/count có giới hạn, không populate toàn bộ task, metric, report hoặc audit log.
24. Không trả raw task response, HealthMetric, CareReport input/statistics, CareRule snapshot, note/audit nội bộ trong Program/Enrollment read projection. Consent chỉ trả policy version, purposes và accepted timestamp cho participant được phép.
25. Admin không có quyền read Care Enrollment trong DA2 hiện tại, kể cả list/detail hay clinical projection. `AuditLog` chỉ lưu evidence của command/lifecycle; nó không phải authority để mở dữ liệu clinical.
26. Patient không đọc CareRule. Doctor `active + approved` chỉ đọc summary của Rule `active` thuộc Program `published`: version, status và bounded test summary; không nhận raw declarative condition, `dataSources`, scenario input hoặc evaluation trace. Doctor không cần Enrollment trước để đánh giá Program, nhưng `view=draft` luôn bị từ chối.
27. Admin mặc định đọc `view=active`, hoặc yêu cầu rõ `view=draft`. Admin nhận raw declarative `rules`/`dataSources`; test evidence phải được map sang DTO allowlist, tối đa 50 sanitized scenario result và không chứa raw Patient/Enrollment/HealthMetric/check-in input, stack trace hay full interpreter trace. `CareRule.testResults` dạng Mixed không bao giờ được trả thẳng; thiếu schema an toàn thì chỉ trả summary hoặc bỏ evidence.
28. P0 Rule read chỉ phục vụ một Rule hiện hành, không pagination/version history. Draft mới nhất chọn deterministic bằng `status=draft`, `version DESC`, `_id DESC`. Program draft chỉ cho Admin đọc draft; Program published cho Admin đọc active/draft theo view và Doctor đọc active; Program retired chỉ cho Admin đọc active cuối cùng để audit, không cho Doctor đọc và không expose draft.
29. Rule không tồn tại theo view trả `CARE_RULE_NOT_FOUND`; Program/Rule ngoài actor scope dùng safe not-found; Doctor chưa active/approved hoặc yêu cầu draft trả forbidden; projection/evidence hỏng trả `CARE_RULE_PROJECTION_UNAVAILABLE`. Read endpoint không tự sửa duplicate draft hoặc lifecycle data.
30. CareRule read projection chỉ chấp nhận operator, fact key, primitive/range, severity và reason code thuộc declarative contract hiện hữu. `dataSources` chỉ nhận mapping `care_task_check_in` hợp lệ với Task Template. Evidence chỉ map các field allowlist; dữ liệu legacy/corrupt không được trả một phần mà fail closed.
31. CareReport PDF/CSV export P0 là asynchronous job, không render trong request. Patient owner hoặc Assigned Doctor tạo export cho report/enrollment thuộc scope và có entitlement; Admin không được cấp clinical export ngầm. `Idempotency-Key` bắt buộc và cùng key khác payload phải conflict.
32. Export luôn gắn immutable `careReportId`, `reportVersion`, `inputHash`, actor owner/audience và format. Worker reload persisted report/projection; không query lại raw clinical history để tạo một kết quả có thể thay đổi theo thời điểm chạy.
33. Export job có trạng thái `pending`, `processing`, `ready`, `failed`, `expired`. Chỉ owner đọc job; chỉ trạng thái `ready` mới được mint short-lived signed URL. URL không persist; storage luôn private và API không trả storage key/provider metadata.
34. PDF/CSV dùng cùng bounded audience-safe projection và không chứa raw HealthMetric, CareTask response, Rule input/snapshot, audit metadata, provider prompt hoặc dữ liệu ngoài report/summary được phép. Expiry/cleanup chỉ xóa artifact, không xóa immutable CareReport.
35. Queue/outbox event của export chỉ mang opaque export ID/version; không mang report body hoặc health data. TTL artifact và signed-link là config bắt buộc; thiếu config thì runtime fail closed. Renderer `care-report-export.v1` dùng deterministic unbranded PDF và explicit CSV v1 columns; thay branding/locale/columns phải tăng renderer version, không đổi ngầm output đã snapshot.

## Monitoring Task và mức độ hoàn thành

1. Monitoring Task được sinh từ schedule, timezone và version của Care Program; worker tạo task phải idempotent.
2. Task type P0 gồm `metric`, `check_in`, `education`, `appointment`, `doctor_review`; `medication` và `journal` chỉ bật khi feature tương ứng hoàn tất.
3. Mỗi task template phải có type, schedule, time window, completion rule, reminder policy, required/optional và version. LLM không được tự đánh dấu task hoàn thành.
4. Với task `metric`, HealthMetrics là source of truth; task chỉ tham chiếu metric dùng để hoàn thành, không nhân bản raw health value.
5. Một HealthMetric chỉ hoàn thành task `metric` khi đúng Patient, metric type và cửa sổ thời gian cho phép. Task type khác dùng response/progress/Consultation/DoctorReview canonical tương ứng.
6. Task có trạng thái `scheduled`, `due`, `completed`, `missed`, `cancelled`; task của enrollment paused/cancelled không tiếp tục nhắc.
7. Monitoring adherence bằng số task Patient-required đã completed chia số task Patient-required đến hạn hợp lệ; `doctor_review` không tính vào adherence của Patient.
8. Adherence chỉ phản ánh hoạt động theo dõi, không được mô tả là tuân thủ điều trị hoặc uống thuốc trừ khi medication module được định nghĩa riêng.
9. Sửa/xóa dữ liệu nguồn phải tạo bản ghi HealthMetric thay thế hoặc chuyển bản ghi cũ sang `voided`, ghi `AuditLogs` với `domain = health`, sau đó kích hoạt đánh giá lại và tạo phiên bản task/report/summary liên quan; không ghi đè âm thầm giá trị đã đo.
10. Mọi thời gian lưu UTC; việc xác định ngày và cửa sổ task dùng timezone snapshot của enrollment.
11. Worker chỉ materialize task trong rolling window cấu hình; không tạo toàn bộ task dài hạn ngay khi enroll nếu gây write amplification.
12. Quiet hours, giới hạn tần suất và trạng thái hoàn thành phải được kiểm tra trước khi gửi reminder để tránh notification fatigue.
13. Worker chuyển `scheduled -> due` tại `windowStart`; nguồn hoàn thành hợp lệ chuyển `scheduled|due -> completed`; quá `windowEnd` chuyển `due -> missed`. Enrollment bị pause/cancel hoặc task không còn áp dụng có thể chuyển `scheduled|due -> cancelled` với reason.
14. `completed`, `missed`, `cancelled` là trạng thái cuối trong DA2. Dữ liệu nhập sau hạn vẫn được lưu, hiển thị trong biểu đồ và có thể tạo evaluation mới nhưng không đổi task `missed` thành completed và không hồi tố adherence của cửa sổ cũ.
15. Patient có thể gửi `check_in` hoặc xác nhận `education` trước `windowStart` khi task còn `scheduled`, enrollment active và chưa quá `windowEnd`. Doctor review vẫn cần đến `windowStart`; metric hoàn thành task theo cửa sổ đo của metric. `allowedActions` chỉ để hiển thị, backend kiểm tra lại khi thực hiện.
16. HealthMetric correction dùng append-only replacement/void. Nếu có metric thay thế hợp lệ, task đã completed có thể đổi `completionSourceId` trong transaction và ghi audit; không đảo ngược trạng thái task. Evaluation/report/summary bị ảnh hưởng phải được tạo version thay thế, không ghi đè lịch sử.
17. CareTask list/detail lấy JWT làm authority: Patient chỉ đọc task của enrollment mình, assigned Doctor chỉ đọc task của enrollment được assign; Admin không đọc CareTask clinical data trong DA2.
18. List dùng filter allowlist, pagination hard cap và stable `_id` tie-breaker. List/detail không trả raw response, completion rule, reminder/rule snapshot, HealthMetric hoặc audit metadata.
18. Response command bắt buộc idempotency và conditional transition. Retry cùng key/payload replay kết quả đã lưu; cùng key khác request conflict; concurrent submit chỉ tạo một completion/audit.
19. Metric task không nhận response qua CareTask API. Consumer phải ghi HealthMetric qua `HLTH-02`; Health Tracking tiếp tục là source of truth.
20. Non-metric response fail-closed. Patient owner có thể acknowledge education task đã resolve exact published content hoặc submit `health-check-in.v1` khi template snapshot khai báo schema/allowlist hợp lệ. Metric vẫn dùng HLTH-02; appointment dùng canonical Consultation lifecycle; Doctor review dùng command riêng. Không nhận object tự do hoặc clinical score.
21. `check_in` là khai báo sức khỏe, không phải acknowledgement đơn thuần. Schema `health-check-in.v1` chỉ nhận `overallStatus`, `symptomCodes`, `severity`; không nhận text tự do. Sau persistence, backend phát event vào deterministic Rule Engine; chỉ CareRule `active` đã được approve mới có thể tạo CareAlert. Frontend không tự suy diễn escalation/severity.
22. Appointment task chỉ complete khi Consultation canonical có state `completed`. Consultation phải giữ explicit `careTaskId` làm canonical link. Consultation `no_show` chuyển task thành `missed`; cancellation chuyển task thành `cancelled` khi mục tiêu chăm sóc không còn cần thực hiện; reschedule cùng mục tiêu giữ task và thay canonical consultation reference. CareTask không tự tạo Consultation.
23. Chỉ Assigned Doctor được complete `doctor_review`; command phải bắt buộc `reasonCode` thuộc allowlist `reviewed_no_action`, `follow_up_needed`, `consultation_recommended`, `care_plan_adjustment_needed`, note plaintext tùy chọn và AuditLog. Patient không submit/complete `doctor_review`; task này không tính adherence Patient. Không dùng rich-text hoặc free-form clinical note trong task response.
24. Education acknowledgment chỉ mang nghĩa “đã xác nhận đã xem”, không chứng minh đã đọc, hiểu hoặc tuân thủ. Không dùng dwell time, scroll depth hay quiz score làm completion signal P0.
25. Education content snapshot/reference tối thiểu gồm `contentId`, `version`, `locale`, `displayType`; không dùng URL tự do hoặc HTML trực tiếp trong CareTask. Content được resolve từ nguồn approved theo reference/version bất biến.
26. `health-check-in.v1` version hóa contract kỹ thuật: `overallStatus` là `improved|stable|worsened`; `severity` là `none|mild|moderate|severe`; `symptomCodes` là mảng unique từ 0 đến 8 code snake_case thuộc allowlist của template snapshot. `severity=none` yêu cầu symptom rỗng; có symptom không được dùng `none`. Giới hạn 8 bảo vệ payload, không phải ngưỡng lâm sàng; danh mục symptom và ngưỡng Rule do Program/clinical owner cấu hình.
27. Rule Engine chỉ nhận scalar facts. Check-in được normalize thành `check_in.overall_status`, `check_in.severity`, `check_in.severity_rank` và `check_in.symptom.<code>`. Rule source mapping phải khai báo `kind=care_task_check_in`, schema version, template key và allowed fact prefixes; không được dùng condition ngoài mapping. `active` là trạng thái Admin đã activate/approve trong model hiện tại, không thêm cờ approval độc lập. Evaluation dùng Rule snapshot của Enrollment chỉ khi Rule cùng ID vẫn active.
28. Check-in command ghi CareTask response, audit và outbox trong cùng transaction. Event `care.task.check_in.submitted.v1` chỉ mang `eventVersion`, `careTaskId`, `enrollmentId`, `schemaVersion`, `submittedAt`; worker load lại source of truth từ database. Raw health response không vào outbox, Redis hay notification payload. `HealthEvaluation` phải phân biệt source `health_metric|care_task_check_in`; CareAlert tái sử dụng evaluation/dedupe hiện có.
29. Doctor review dùng command `POST /care-tasks/:id/doctor-review`, bắt buộc `Idempotency-Key`; DTO chỉ gồm reasonCode allowlist và optional plaintext `note` tối đa 500 ký tự. Backend không nhận HTML/object/upload; consumer render note đã escape. Chỉ Assigned Doctor, task `scheduled|due`, enrollment active và in-window được transition; review không tính adherence Patient.
30. Education resolve exact published content catalog record theo `{ contentId, version, locale, displayType }`; `displayType` P0 là `article|video|document`. Không có record khớp thì không có URL/HTML fallback, `allowedActions=[]` và response command fail-closed. Các command chưa có DTO/validation/transition/event/OpenAPI runtime tiếp tục trả `CARE_TASK_RESPONSE_POLICY_NOT_CONFIGURED` hoặc mã lỗi type-specific tương ứng.

## Người thân đồng hành và nhắc nhở hỗ trợ (P1)

1. Người thân đồng hành phải đăng ký tài khoản có role `Patient` bình thường và dùng cơ chế đăng nhập sẵn có; hệ thống không tạo role `family`. Việc là người thân không cấp quyền y tế hoặc quyền xem dữ liệu của Patient khác.
2. Một Patient có thể mời nhiều người thân nhưng số liên kết `active` không được vượt `familyLinkLimit` trong Plan/Subscription snapshot. Invitation có thể target một tài khoản Patient active khác chính mình hoặc chưa claim; người thân phải đăng nhập và xác nhận liên kết trước khi nhận notification.
2a. Invitation dùng một lifecycle thống nhất cho cả người đã có và chưa có account: hệ thống tạo link deep-link, QR và mã ngắn 6 chữ số cùng trỏ tới một invitation version. Link/QR chỉ chứa opaque token, không chứa email, user ID hoặc PHI. Invitation hết hạn sau 7 ngày; short code chỉ có hiệu lực 15 phút, one-time, có giới hạn thử và được lưu dạng hash.
2b. Patient tìm contact bằng thao tác GET trong module User, tìm gần đúng theo tên/email/số điện thoại đã xác minh và có pagination. Kết quả chỉ gồm Patient active đã verify email; Patient chọn một record và gửi `contactUserId` cho API tạo invitation. Backend luôn tải lại và kiểm tra eligibility, chống tự mời và không dựa vào kết quả tìm kiếm cũ. Không cần collection/reference trung gian. Tìm kiếm không cấp quyền đọc hồ sơ hoặc HealthMetrics.
3. Hai lựa chọn thông báo `missed_task_reminder` và `weekly_progress` không cấp quyền truy cập dữ liệu. Patient có thể cấp riêng quyền xem HealthMetric cho Companion của FamilyLink active, chọn `all` hoặc danh sách metric; `all` bao gồm cả loại mới khi có projection an toàn. Quyền bao gồm lịch sử và dữ liệu mới, không tự hết hạn; chỉ trả summary/trend và giá trị, thời điểm đo, không trả ghi chú hoặc nội dung lâm sàng khác. Patient đổi hoặc thu hồi quyền; pause tạm chặn, resume khôi phục grant còn hiệu lực và revoke link thu hồi grant. Kiểm tra quyền tại mỗi request và audit metadata, không suy ra quyền từ lời mời hoặc reminder permission. Care Alert, AI conversation, consultation và hồ sơ khác không được chia sẻ bởi grant này.

**Cửa sổ summary/trend của Companion:** mặc định là tuần lịch hiện tại, thứ Hai 00:00 đến thứ Hai kế tiếp 00:00 theo `Asia/Ho_Chi_Minh`, với biên `[start,end)`. Có preset tuần/tháng/quý/năm/toàn bộ lịch sử và khoảng tùy chỉnh; anchor chọn ngày nằm trong kỳ lịch để điều hướng. Cửa sổ chỉ lọc một lần đọc, không giới hạn quyền lịch sử. Trend gồm các điểm đo gốc; summary tính trên toàn cửa sổ bằng thống kê canonical của Health Tracking. API Patient giữ nguyên semantics hiện hữu.
4. Patient luôn nhận reminder trước. Contact chỉ nhận reminder khi task Patient-required đã `missed`, enrollment còn `active`, contact đã consent và qua một grace period cấu hình. Notification chỉ nói Patient có một hoạt động theo dõi chưa hoàn thành; không chứa metric, severity, diagnosis, Doctor name, AI content hay lý do alert.
5. `urgent` không tự gửi cho contact và không biến contact thành emergency contact. Patient chỉ có thể bật một consent riêng cho notification `urgent` sau khi đọc cảnh báo; nội dung gửi vẫn không nêu chi tiết y khoa và phải theo safety policy đã duyệt.
6. `pending -> active` chỉ khi đúng người được mời accept trước `invitationExpiresAt`; người được mời có thể chuyển `pending -> declined`, worker chuyển invitation quá hạn sang `expired`, Patient có thể hủy invitation thành `revoked`.
6a. Invitation chưa gắn account được phép giữ `familyUserId` rỗng cho tới khi người nhận đăng ký/đăng nhập và redeem token. Với contact đã chọn từ danh sách, invitation gắn trực tiếp user ID đã được backend xác thực. Với share invitation, recipient được bind sau khi redeem và accept.
7. Patient được chuyển `active -> paused` và `paused -> active`. Patient hoặc người thân có thể chuyển `active|paused -> revoked`; revoke có hiệu lực ngay cho notification/query mới nhưng không đăng xuất hay vô hiệu hóa tài khoản Patient độc lập của người thân.
8. Khi mời lại cùng cặp Patient–người thân ở trạng thái `revoked|declined|expired`, hệ thống tái sử dụng `FamilyLinks`, tăng `invitationVersion`, reset dữ liệu vòng mời hiện tại và chuyển về `pending`. Mọi FamilyPermission cũ vẫn revoked; khi accept phải tạo permission/consent version mới. Lịch sử các lần mời nằm trong `AuditLogs`.
9. Invitation, acceptance/decline/expiry, consent version, pause/resume, thay đổi scope, reminder decision, revoke và actor phải được ghi trong `AuditLogs` với `domain = care` và các bản ghi `FamilyReminders` liên quan. `FamilyReminders` chỉ giữ quyết định domain `scheduled|dispatched|skipped`, `notificationId` và skip reason; channel, provider message, retry và delivery result thuộc `Notifications`/`OutboxEvents`. Người thân không được xem danh sách Doctor hoặc lịch sử alert chỉ vì được liên kết.
10. Reminder cho contact tuân thủ quiet hours, frequency cap và deduplication độc lập với notification của Patient. Không gửi reminder nếu task đã hoàn thành, bị hủy hoặc enrollment không còn active.
10a. Với `missed_task_reminder`, notification Patient phải được persist thành công trước khi gửi cho Companion. Reminder trong cửa sổ task vẫn dùng event `care.task.reminder`; khi task chuyển `missed`, Chronic Care tạo event `care.task.missed-reminder.v1` riêng có idempotency theo task. Companion chỉ được nhận sau ít nhất 60 phút tính từ `CareTask.missedAt`, khi notification Patient tồn tại, task vẫn `missed + required`, `PatientCareProgram` còn `active`, FamilyLink còn `active`, permission đúng version còn active và feature flag đang bật. Event Patient còn pending/processing thì hoãn Companion; event dead hoặc đã kết thúc mà không có notification thì suppress. Nếu trạng thái không xác định thì không gửi.
10b. Giới hạn là tối đa một notification missed-task cho mỗi Companion trong 24 giờ trượt tính từ lần dispatch thành công gần nhất, áp dụng qua mọi Patient, FamilyLink và task. Conditional quota write dùng đồng hồ MongoDB và cùng transaction với Notification, thời điểm quota, trạng thái `FamilyReminder` và notification outbox. Khi quota còn hiệu lực, reminder được hoãn tới thời điểm đủ 24 giờ; retry sau lỗi không giữ quota nếu notification chưa commit. `weekly_progress` không dùng quota này và tiếp tục tuân thủ giới hạn một lần/tuần/link.
10c. Worker quét CareTask `missed + required` bằng keyset cursor `_id`, tối đa 200 task mỗi batch; mỗi lượt có thời điểm chụp `missedBefore`, lượt chạy kế tiếp tiếp tục nhận task mới. Reminder cùng dispatch outbox được tạo trong một transaction; lỗi của một task không chặn các task khác.
11. `FamilyLinks` đã biểu diễn quan hệ nhiều-nhiều giữa các tài khoản nên DA2 không tạo `FamilyGroups`. Chỉ thêm group khi có nghiệp vụ thật sự như hộ gia đình dùng chung, vai trò trưởng nhóm hoặc hội thoại nhóm.

**Entitlement directory pilot E3:** Mọi Patient account đang active được tìm Facility
trong pilot TP. Hồ Chí Minh, không phân biệt FREE/PLUS/CARE. `benefits.facilitySearch`
được giữ trong contract/snapshot tương thích nhưng không dùng để gate API E3; không
thay đổi hoặc âm thầm bỏ benefit này khỏi các policy khác.

## Care rule, evaluation và alert

1. Rule set có lifecycle `draft`, `active`, `retired`; chỉ version active áp dụng cho dữ liệu mới. Mọi Doctor `active + approved` có thể activate sau server validation; không có bước human approval riêng. Activate tự retire version active cũ của cùng Program version.
2. Rule engine phải deterministic và trả về `normal`, `attention` hoặc `urgent` cùng `reasonCodes`, `ruleSetVersion` và input references.
3. Rule có thể dùng giá trị hiện tại, số lần lặp, xu hướng ngắn hạn hoặc dữ liệu bị thiếu; không được trả về chẩn đoán/tên bệnh mới.
4. Ngưỡng và nội dung hành động không hard-code rải rác trong service. Mọi thay đổi phải có actor, lý do, version và audit log.
5. AI/LLM không được tạo, nâng/hạ severity hoặc ghi đè kết quả Care Evaluation.
6. Evaluation `urgent` dùng safety template đã duyệt để hướng Patient liên hệ cơ sở y tế/cấp cứu phù hợp; không chờ AI và không cam kết Doctor phản hồi tức thời.
7. Care Alert phải có deduplication key theo enrollment, rule và evaluation window để retry không tạo cảnh báo trùng.
8. Alert có trạng thái `open`, `acknowledged`, `resolved`, `dismissed`; acknowledge không đồng nghĩa đã giải quyết hoặc đã liên hệ Patient.
9. Chỉ Doctor được phân công, Patient sở hữu dữ liệu và Admin có quyền audit mới xem alert theo phạm vi tương ứng.
10. Resolve/dismiss phải lưu actor, timestamp và lý do; alert quan trọng không được hard-delete.
11. Assigned Doctor có thể chuyển `open -> acknowledged -> resolved` hoặc `open -> resolved`. Khi resolve trực tiếp từ `open`, backend phải ghi acknowledge và resolve cùng actor/time trong một transaction để không mất dấu đã tiếp nhận.
12. Assigned Doctor được chuyển `open|acknowledged -> dismissed` chỉ với reason code được phép như `duplicate`, `invalid_metric`, `rule_false_positive`. Admin có quyền audit nhưng không thay Doctor đưa ra clinical disposition.
13. `resolved` và `dismissed` là trạng thái cuối, không reopen. Evaluation trong cùng deduplication window phải dùng lại alert `open|acknowledged`; evaluation ở window mới hoặc sau khi alert cũ kết thúc tạo alert mới.

**Quyết định cho CC-003A — target đang triển khai:** Mọi metric mới hoặc đã chỉnh sửa phù hợp với chương trình đang `active` được đánh giá, kể cả ngoài task window; task chỉ hoàn thành khi metric phù hợp nằm trong cửa sổ của task. Dedupe theo enrollment, rule và ngày lịch địa phương của chương trình (không phải 24 giờ trượt). Nếu alert `attention` còn `open|acknowledged` và evaluation mới là `urgent` trong cùng ngày, nâng alert lên `urgent`, ghi audit và gửi thông báo an toàn mới. Nếu alert trước đã `resolved|dismissed`, giữ nguyên lịch sử và tạo alert urgent mới; không reopen alert cũ. Khi cutover giữ nguyên alert lịch sử, không tự đóng/gộp; quy tắc mới chỉ áp dụng cho alert mới. Không tự quét metric lịch sử không có event; backlog event đã ghi trong lúc flag tắt được xử lý khi bật, và dữ liệu cũ cần được rà soát riêng. Xử lý retry, correction và đồng thời phải giữ được các quy tắc này. Các hành vi này chưa được coi là có hiệu lực cho đến khi CC-003A đóng exit gate.

## Tìm cơ sở y tế theo nhu cầu theo dõi (P1)

1. E3 pilot áp dụng tại TP. Hồ Chí Minh. Danh mục `MedicalFacilities` do
   `super_admin` duyệt là nguồn chính; Patient chỉ thấy `verified`. Bản verified
   cần tên, loại, địa chỉ khu vực, GeoJSON point, ít nhất một specialty active,
   ít nhất một kênh liên hệ, nguồn chính thức, actor/thời điểm xác minh và
   `lastCheckedAt`. Các thay đổi quan trọng phải qua draft revision; bản verified
   hiện tại tiếp tục hiển thị đến khi revision mới được duyệt.
2. `MedicalSpecialties` là taxonomy canonical, khóa bằng `code` ổn định. Mapping
   versioned hỗ trợ Program và disease, do `super_admin` duyệt kèm nguồn tham khảo.
   Tìm theo Program ưu tiên mapping riêng Program, sau đó fallback mapping disease;
   thiếu cả hai thì yêu cầu Patient chọn specialty, không suy đoán bằng AI.
3. Mọi Patient account đang active được dùng directory trong pilot, không phân
   biệt FREE/PLUS/CARE. Field cũ `benefits.facilitySearch` được giữ tương thích
   nhưng không được dùng để từ chối E3 pilot. Không đổi nghĩa benefit ở các phần
   khác và không ảnh hưởng urgent/safety guidance.
4. Patient phải chọn rõ Program/disease hoặc specialty cùng khu vực hoặc vị trí
   do mình chủ động cung cấp. Khi dùng tọa độ chính xác, FE cần consent rõ; API
   nhận vị trí trong JSON body. Tọa độ Patient chỉ dùng cho query hiện tại, không
   lưu/log/audit/outbox/evidence.
5. Nội bộ chỉ trả Facility verified ở pilot HCMC. Có location: sort khoảng cách,
   tên đã chuẩn hóa, ID; chỉ area: tên đã chuẩn hóa, ID. Tất cả kết quả đều match
   specialty filter; thứ tự trong mapping không thể hiện chất lượng lâm sàng.
   Stable pagination có tie-breaker nhưng không cam kết snapshot bất biến khi dữ
   liệu thay đổi giữa các request.
6. Kết quả hiển thị source, specialty match, reason code, khoảng cách khi có và
   freshness label. Sau hơn 180 ngày từ `lastCheckedAt`, Facility vẫn có thể hiện
   nhưng mang nhãn “Thông tin cần được kiểm tra lại”; Admin có filter tương ứng.
   Không tuyên bố “tốt nhất”, phù hợp điều trị nhất, còn chỗ hoặc lịch đã đặt.
7. Google Maps/Places chỉ được gọi khi Patient chủ động chọn “Tìm thêm từ Google
   Maps”, kể cả khi internal search rỗng, hoặc khi `super_admin` tìm candidate.
   External result là unverified, trả attribution và chỉ tồn tại trong response.
   Place ID được lưu bền vững; tên/địa chỉ và Places content khác chỉ xuất hiện
   trong preview tạm, không ghi vào draft, receipt, audit hay cache. Tọa độ Places chỉ xuất hiện trong preview tạm và không được lưu.
   `super_admin` nhập dữ liệu sẽ công bố từ nguồn chính thức độc lập; Google không
   xác minh facility type, specialty, nguồn chính thức, liên hệ hay booking link.
   Đã rà soát [Places API policies](https://developers.google.com/maps/documentation/places/web-service/policies)
   và [Google Maps Platform Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms)
   ngày 26/11/2026; legal owner cần xác nhận điều khoản áp dụng cho project/region.
   FE hiển thị attribution và không đặt Google content lên non-Google map.
8. Google fallback có kill switch riêng, timeout và Redis rate cap mặc định 5
   request/phút/actor, 60/phút toàn hệ thống; Redis lỗi thì fallback fail-closed,
   nhưng internal search vẫn hoạt động. Provider không nhận PHI, HealthMetric,
   diagnosis, Care Alert, consultation history hoặc AI conversation.
9. AI-assisted Facility search được lên kế hoạch sau E3, không thuộc phase này.
   Không gọi LLM để suy luận bệnh/specialty/location hoặc xếp hạng. Luồng `urgent`
   luôn hiển thị safety template trước; directory/chỉ đường không được trì hoãn
   hướng dẫn cấp cứu.
10. Booking link chỉ được phép khi super_admin xác thực HTTPS host theo policy;
    không mô phỏng lịch, giá hoặc xác nhận đặt chỗ. `MedicalFacilities.status`
    chỉ gồm `draft|verified|retired`; freshness suy ra từ `lastCheckedAt` và ngưỡng
    cấu hình, không tạo status `stale`.
11. Tạo draft thủ công hoặc từ Google đều dò khả năng trùng trong Facility
    `draft|verified|retired`; verify dò lại các Facility `verified`. Kết quả chỉ là
    gợi ý bounded, không tự merge hoặc thay đổi record khác. Draft thiếu dữ liệu
    vẫn tạo được nhưng không được coi là đã kiểm tra sạch. Exact Place ID thuộc
    Facility khác luôn chặn, không có override.
12. Nếu có ứng viên, `super_admin` mở record để so sánh. Nếu đúng là một cơ sở,
    có thể dùng `PATCH /admin/medical-facilities/{id}` để gắn Place ID vào
    Facility nội bộ chưa có ID. Nếu là cơ sở khác, Admin
    gửi xác nhận theo từng candidate ID cùng lý do. Quyết định phương án A gắn
    chính xác cặp ID và được giữ khi verify kể cả khi nội dung thay đổi; ứng viên
    mới vẫn cần review, decision không lan sang ID khác.
13. So khớp pilot: tên gần giống kết hợp địa chỉ gần giống hoặc tọa độ cách tối
    đa 100 m. Khác quận/huyện không được xem là địa chỉ gần chỉ vì cùng tỉnh;
    chỉ gần tọa độ hoặc chỉ giống tên không đủ. Nếu candidate scan bị cắt, API
    trả `truncated=true` và không cho xác nhận tập chưa đầy đủ.

## Doctor Priority Inbox và follow-up

1. Priority Inbox là projection/query từ Care Alerts và enrollments, không phải nguồn dữ liệu lâm sàng mới.
2. Thứ tự mặc định: severity, detectedAt và `_id` tie-breaker; AI score không tham gia quyết định thứ tự P0.
3. Mọi list phải pagination, projection và hard limit; Doctor không được truy vấn Patient ngoài assignment hợp lệ.
4. Doctor có thể acknowledge, ghi chú liên hệ, tạo/liên kết Consultation và resolve alert.
5. Consultation liên kết alert vẫn phải tuân thủ đầy đủ booking, participant authorization và session state hiện có.
6. Sau consultation, Doctor có thể ghi follow-up note hoặc thay đổi chương trình trong phạm vi được cấp quyền; hệ thống phải lưu audit.

## Báo cáo và AI summary Chronic Care

1. Báo cáo 7/30 ngày được tính xác định từ HealthMetrics, Monitoring Tasks, Care Alerts và Consultations trong phạm vi được authorize.
2. Backend tính thống kê, trend và adherence; LLM chỉ diễn đạt từ payload chuẩn hóa, không tự tính lại hoặc bổ sung dữ kiện.
3. Summary phải lưu window, data cutoff, model/prompt version, nguồn dữ liệu/provenance và trạng thái generation.
4. Nếu AI timeout, lỗi hoặc evidence không đủ, hệ thống vẫn trả báo cáo số liệu và reason codes; narrative chuyển `unavailable`.
5. Patient summary dùng ngôn ngữ tham khảo, không chẩn đoán. Doctor summary phải phân biệt dữ kiện, dữ liệu thiếu và nội dung AI sinh.
6. RAG chỉ sử dụng document/chunk active, approved, chưa hết hạn; citation trả về phải được backend kiểm tra tồn tại.
7. Dữ liệu Patient chỉ được đưa vào summary trong đúng authorization scope; không dùng raw health payload để huấn luyện hoặc gọi provider ngoài policy.
8. Trước khi tạo summary, backend phải chuẩn hóa metric type, unit, timezone, source và report window; bản ghi không hợp lệ được loại bằng reason code, không được tự sửa hoặc bỏ qua âm thầm.
9. Backend, không phải LLM, tính expected/completed measurements, adherence, min/max/average/median, period delta, trend, missing windows, alert counts và consultation/follow-up references.
10. Mỗi lần sinh nội dung dùng một `SummaryInputSnapshot` bất biến gồm data cutoff, statistics, missing data, Care Evaluations và source references. Snapshot phải có hash/version để audit và tái tạo kết quả.
11. Structured output tối thiểu tách `overview`, `observations`, `missingData`, `alertsToMention`, `questionsForDoctor` và `disclaimer`; Patient và Doctor dùng hai presentation policy khác nhau trên cùng facts.
12. Output phải qua schema validation và grounding validation. Mọi con số, xu hướng, alert hoặc nhận xét sự kiện phải ánh xạ được về snapshot/source reference; nội dung không có nguồn bị loại.
13. Guard cấm diagnosis, prescription, dose change, stop-medication advice, thay đổi severity và tuyên bố chắc chắn không được chứng minh. Guard fail phải dùng deterministic fallback và ghi validation reason.
14. Summary generation idempotent theo enrollment, report window, data cutoff và summary version. Dữ liệu nguồn thay đổi tạo summary version mới; không ghi đè lịch sử đã được Doctor review.
15. Summary lưu `generated|fallback|failed`, model/prompt version, rule set version, input hash/source refs, validation result, token/latency metadata không chứa raw health data và Doctor review status nếu có.
16. RAG chỉ bổ sung kiến thức giáo dục từ tài liệu active/approved; RAG không tính thống kê, chọn threshold, thay đổi rule result hoặc quyết định hành động khẩn.
17. Role `ai_manager` tạo draft, upload, chỉnh metadata và yêu cầu ingest/re-ingest ở cấp `AiDocuments`; Admin có toàn quyền approve/reject/archive/delete và chọn version active. Không duyệt thủ công từng chunk, và `ai_manager` không được tự approve document của mình. `AiDocuments.reviewStatus` là nguồn chuẩn; khi document được duyệt/archived, worker dùng bulk update đồng bộ `AiDocumentChunks.reviewStatus/isActive`.
    17a. Mỗi `AiDocumentChunks` phải kế thừa metadata quản trị từ document và metadata vị trí từ parser: nguồn/tổ chức, trạng thái duyệt, phiên bản, ngày hiệu lực, chuyên khoa, ngôn ngữ, đối tượng đọc, trang và đường dẫn section.
18. Retrieval chỉ dùng chunk `isActive = true`, `reviewStatus = approved`, chưa hết hiệu lực và khớp phạm vi. `citation` phải trỏ đúng document, version, page/section và source URL; backend kiểm tra chunk/citation trước khi trả lời.
19. `contentHash` chống chunk trùng trong cùng document; `ingestionVersion` xác định parser/chunker/embedding version để re-ingestion. `parentChunkId` chỉ dùng lấy section cha đủ ngữ cảnh, không bỏ qua metadata filter của child hoặc parent.
20. Chunk lỗi hoặc không phù hợp được loại riêng bằng `isActive = false`, `excludedBy`, `excludedAt`, `exclusionReason`; thao tác này không thay đổi trạng thái duyệt của toàn document. Document version mới phải được duyệt trước khi thay thế version cũ đang active.
21. `AiDocuments.validUntil` là cutoff tùy chọn; `approvedBy/approvedAt` ghi Admin actor và thời điểm chịu trách nhiệm duyệt. Mọi transition review/active/archive/delete phải ghi actor, time và reason. `AiDocumentChunks.validUntil` là bản sao để Atlas Vector Search lọc trước retrieval, không phải nguồn chuẩn độc lập.
22. `AiConversations` là thread hỏi đáp có thể tiếp tục như ChatGPT, không có trạng thái `completed` hoặc `endedAt`. `archivedAt` nullable là nguồn chuẩn duy nhất: không có giá trị nghĩa là conversation vẫn mở, có giá trị nghĩa là đã archive và có thể unarchive bằng cách xóa giá trị.

## Quy tắc tài khoản và bác sĩ

`Users.email` được phép null đối với Patient OAuth-only account; đăng ký local vẫn bắt buộc email. Định danh OAuth chuẩn là `(provider, providerAccountId)`, không phải email; email chỉ unique khi tồn tại và `providerEmail` không được dùng để tự gộp tài khoản. Khi provider email có mặt, `(provider, providerEmail)` cũng unique có điều kiện để không tạo OAuth-only Patient thứ hai cho cùng Google email.

1. Chỉ tài khoản active được tư vấn, đặt lịch hoặc thanh toán.
2. Chỉ user có role doctor và hồ sơ được approved mới được mở slot, nhận yêu cầu hoặc tư vấn.
3. Presence online dùng Redis và Socket.IO. `Users.lastOnlineAt` trong MongoDB chỉ là thời điểm online gần nhất đã ghi bền vững, được cập nhật có giới hạn tần suất khi disconnect/heartbeat; không dùng field này để kết luận user đang online tức thời.
4. OAuth Google chỉ dành cho Patient OAuth-only và được định danh bởi một provider subject cho một user. Local password và OAuth là hai phương thức độc lập: không link/unlink và không tự gộp theo email. Nếu Google trả email đã thuộc local account, từ chối OAuth signup và hướng đăng nhập bằng password; không tạo OAuth-only Patient thứ hai.
5. Refresh token chỉ lưu dạng hash trong `AuthSessions`, có expiry và rotation. Token gửi cho client chứa `sessionId` và secret ngẫu nhiên; backend tìm session theo ID rồi so sánh hash, không query bằng plaintext token. Mỗi lần rotation revoke bản ghi cũ, tạo bản ghi mới cùng `familyId` và nối `rotatedFromSessionId/replacedBySessionId`; dùng lại token cũ sẽ revoke cả family. MongoDB là nguồn bền vững cho logout-all và replay detection; Redis chỉ là cache/revocation fast-path. OTP chỉ tồn tại trong Redis với TTL, giới hạn số lần thử và rate limit gửi lại.

## Lịch trống và đặt lịch chủ động

`doctorProfile.bookingSettings` là chính sách mặc định của từng Doctor. Khi booking thành công, backend snapshot các giá trị áp dụng vào Consultation để việc Doctor đổi cấu hình sau đó không làm thay đổi lịch đã đặt:

- `bookingPolicy`: `instant` xác nhận ngay; `approval_required` tạo yêu cầu chờ Doctor duyệt.
- `minNoticeMinutes`: thời gian tối thiểu từ lúc đặt tới giờ bắt đầu; chặn đặt quá sát giờ.
- `maxAdvanceDays`: số ngày xa nhất Patient được phép đặt trước.
- `cancellationDeadlineMinutes`: mốc cuối Patient được hủy đúng hạn để hoàn lượt/mở lại slot theo policy.
- `checkInEarlyMinutes`: số phút Patient được check-in trước giờ hẹn.
- `noShowAfterMinutes`: số phút chờ sau giờ hẹn trước khi có thể đánh dấu `no_show`.
- `defaultDurationMinutes`: thời lượng dự kiến khi tạo slot/on-demand; không tự kết thúc phiên.
- `bufferMinutes`: khoảng đệm tối thiểu giữa các lịch booked để giảm chồng chéo.

Các giá trị có hard limit hệ thống; Doctor không được đặt số âm hoặc vượt giới hạn vận hành. Admin có thể override giá trị của một Doctor với lý do được audit, nhưng không thay đổi các hard limit bằng API E1.

**E1 pilot:** `doctorProfile.bookingSettings` là nguồn chính sách canonical cho từng Doctor; không dùng biến môi trường để quyết định booking runtime. Pilot chỉ chấp nhận `bookingPolicy = instant`. Settings gồm buffer, minimum notice, cancellation deadline, check-in early window và no-show waiting period; Doctor chỉ cập nhật trong hard limit hệ thống, Admin có thể override với lý do/audit. Consultation chụp snapshot đầy đủ khi đặt lịch; đổi settings hoặc reschedule sau đó không hồi tố policy của lịch cũ. Doctor chưa có settings hợp lệ sẽ không thể tạo slot hoặc nhận scheduled booking (fail-closed).

**Chính sách CC-013B — đã triển khai ở backend (cần bật `CONSULTATION_STALE_RECOVERY_ENABLED=true` khi rollout):**

- Với on-demand `accepted` và `waiting`, thời hạn cơ bản là **60 phút** từ `respondedAt` — thời điểm backend ghi nhận Doctor accept, không phải lúc Patient gửi request. Consultation do Doctor tạo trực tiếp từ Care Alert cần ghi nhận mốc accept tương đương. Không reset thời hạn khi retry, reconnect hay cập nhật ETA. Pending chưa có reservation nên không thuộc timeout này.
- Sau **45 phút**, tạo thông báo cảnh báo cho cả Patient và Doctor rằng request có thể bị hệ thống hủy sau ít nhất 15 phút nữa. Notification được ghi bền vững qua outbox và có thể xem trong ứng dụng; push là kênh bổ sung, không thể đảm bảo người dùng nhận hoặc đọc. Nếu job chạy trễ, tính mốc hủy là thời điểm muộn hơn giữa `respondedAt + 60 phút` và `thời điểm ghi nhận cảnh báo vào outbox + 15 phút`; lỗi ghi cảnh báo thì chưa tự hủy và cần retry/cảnh báo vận hành.
- Nếu tại mốc hủy có tín hiệu đáng tin cậy cho thấy Patient hoặc Doctor đang vào phòng/thiết lập kết nối của consultation đó, gia hạn **một lần tối đa 10 phút**, không reset bởi heartbeat hoặc reconnect liên tục; thông báo thời hạn mới. Nếu hết gia hạn vẫn chưa `in_consultation`, hệ thống hủy; trước đó nếu phiên bắt đầu thì dừng timeout và xử lý quota theo luồng start. Phải thiết kế tín hiệu phòng chờ có TTL, gắn consultation/user đã xác thực; heartbeat hiện có chỉ dùng cho phiên đã bắt đầu nên chưa chứng minh được đang kết nối trước start. Khi không xác minh được trạng thái kết nối do lỗi Redis/hạ tầng, hoãn tự hủy và chuyển retry/review, không mặc định là vắng mặt.
- Hủy tự động là **system cancellation**, không phải Patient `no_show` và không count lượt; cập nhật consultation, release reservation nếu có, audit và outbox cùng transaction. Nếu `care_program_included` hoặc legacy exempt thì không tạo/release ledger quota thông thường. Không tự release ledger trong khi consultation vẫn active; xử lý race với start/cancel bằng conditional update và idempotency.
- Patient có thể gửi request mới ngay sau khi lần trước đã hủy xong; request mới có ID riêng và phải kiểm tra lại quyền truy cập, quota, trạng thái bác sĩ và các ràng buộc chống trùng như request mới bình thường. Pending mới không giữ lượt; khi được accept mới reserve theo policy. Có rate limit chống spam, không áp dụng cooldown mặc định cho Patient; thông số rate limit cần chốt khi thiết kế. Với consultation gắn Care Alert, không tự tạo lại bằng API thông thường: unique `careAlertId` hiện chỉ cho một consultation; CC-013B cần chốt và triển khai cơ chế retry/link an toàn trước khi cho tạo lại từ cùng alert, không gỡ liên kết hoặc tạo trùng ngầm.
- Với scheduled đã quá giờ, giữ cơ chế Doctor đánh dấu no-show sau 10 phút theo snapshot; sau **24 giờ** chưa xử lý, job gửi cảnh báo và đưa vào danh sách vận hành/Doctor review, chưa tự no-show, hủy hoặc release chỉ vì hết 24 giờ. Không dùng thời điểm subscription hết hạn làm mốc hủy. Chính sách xử lý tiếp và quota cho lịch đặt ở chu kỳ sau vẫn cần quyết định riêng.

Các mốc 45/60/10 phút và 24 giờ là chính sách khởi đầu đã thống nhất; có thể điều chỉnh sau khi kiểm thử thực tế. Worker chạy mỗi phút khi feature flag được bật. Tín hiệu waiting-room là Redis TTL 90 giây, chỉ ghi nhận qua API xác thực khi lịch `accepted/waiting`; Redis lỗi sẽ defer, không tự hủy mù quáng. Cần bảo đảm cảnh báo an toàn không thay thế tư vấn khẩn cấp và không biến việc chờ consultation thành điều kiện để nhận Care Alert.

Các lịch đã accepted trước CC-013 và thiếu ledger chỉ được miễn quota nếu được xác định rõ và gắn `legacyQuotaExempt` qua thao tác có audit; thiếu ledger đơn thuần không đồng nghĩa được miễn. Lịch đã hoàn tất trước CC-013 không tự tạo quota lịch sử.

**CC-013A — đã triển khai backend (20/10/2026):** Consultation do assigned Doctor tạo từ Care Alert `urgent` còn `open|acknowledged` được backend xác minh và snapshot `quotaPolicy = care_program_included`. Nó không gọi reserve/count/release quota thông thường, không cần Subscription còn active và không đổi khi enrollment/subscription sau đó hết hạn, pause hoặc downgrade. Đây là snapshot an toàn cho safety follow-up đã được tạo từ alert; nó không thay đổi severity, không bảo đảm Doctor/slot và không thay thế hướng dẫn cấp cứu. Alert `attention` và mọi consultation HTTP thông thường snapshot `consultation_limit`, tiếp tục dùng ledger chuẩn. Client không thể gửi severity hoặc quota policy để tự miễn. Retry trả đúng consultation/policy cũ; `legacyQuotaExempt` vẫn chỉ dành cho booking lịch sử được audit.

**Charge contract:** `care_program_included` nghĩa là không tạo khoản phí riêng cho consultation đó. `CC-PAY-001` chỉ xử lý mua/gia hạn Subscription và không tạo PaymentOrder cho từng Consultation. Nếu một consultation-charging slice được bổ sung sau này, nó bắt buộc đọc snapshot policy và từ chối tạo charge cho `care_program_included`; không mở lại exit gate `CC-PAY-001`. Không được suy ra miễn phí từ việc thiếu ledger hoặc dùng `legacyQuotaExempt` thay policy.

1. Bác sĩ tạo AvailabilitySlots với start time, end time và timezone. Một bác sĩ không được có hai slot cùng start time.
2. Slot có các trạng thái available, booked, blocked hoặc expired.
3. Mặc định booking policy là instant: bệnh nhân đặt thành công thì lịch được xác nhận ngay, không cần bác sĩ duyệt lại.
4. Phiên bản sau có thể hỗ trợ approval required. Khi đó booking tạo consultation có request status pending.
5. Bệnh nhân chỉ thấy slot available, chưa qua giờ bắt đầu và thỏa min notice minutes của bác sĩ.
6. Bệnh nhân chỉ được đặt trong max advance days tính từ hiện tại.
7. Booking là thao tác atomic: backend chỉ tạo Consultation khi đổi thành công slot từ available sang booked. Nếu tạo consultation lỗi, slot phải được trả về available.
8. Khi bệnh nhân hủy đúng hạn cancellation deadline, slot quay lại available. Slot bị bác sĩ block hoặc đã hết giờ không được mở lại.
9. Slot qua giờ mà không có consultation hợp lệ chuyển expired.
10. Slot của cùng Doctor không được overlap và phải tôn trọng `bufferMinutes`; việc kiểm tra dùng transaction/conditional query, không chỉ dựa vào unique start time.
11. MongoDB lưu `startAt/endAt` dưới dạng UTC instant; `timezone` bắt buộc là IANA timezone hợp lệ và chỉ là snapshot cho hiển thị/policy.
12. Doctor có write-fence theo `doctorId` trong transaction để serialize kiểm tra overlap; Patient booking claim slot bằng conditional update và sparse unique `Consultation.availabilitySlotId`.
13. Booking/reschedule bắt buộc `Idempotency-Key`. Retry cùng key/payload trả kết quả cũ; đổi payload trả `IDEMPOTENCY_CONFLICT`.
14. Admin override slot không được bật trong DA2 slice này.
15. Patient query slot bằng `from/to/page/limit/sortOrder`; backend luôn khóa
    `status = available` và áp notice window. Doctor query slot của chính mình
    bằng `from/to/status/page/limit/sortOrder`. Hai list dùng stable sort
    `startAt + _id`, projection giới hạn và hard limit 100 bản ghi mỗi trang.

## Tư vấn nhanh theo yêu cầu

1. Bệnh nhân tạo consultation on-demand với request status pending, session status not started và không có availability slot.
2. Bác sĩ có thể accept hoặc decline yêu cầu; trường declined reason là tùy chọn.
3. Yêu cầu chưa xử lý chuyển expired tại request expires at. Giá trị MVP đề xuất là 24 giờ.
4. Một bệnh nhân chỉ có tối đa một yêu cầu pending tới cùng bác sĩ để hạn chế spam.
5. Chỉ khi request được accepted, hai bên mới truy cập ConsultationMessages hoặc phòng tư vấn.
6. Bác sĩ có thể accept nhiều yêu cầu nhưng chỉ được có một consultation in consultation tại một thời điểm.
7. Doctor không được accept on-demand như một cam kết bắt đầu ngay nếu có scheduled consultation sắp tới trong `expectedDurationMinutes + bufferMinutes`. Hệ thống có thể cho request tiếp tục pending hoặc accepted/waiting kèm ETA.

## Trạng thái Consultation

### Request status

| Trạng thái | Ý nghĩa                                 |
| ---------- | --------------------------------------- |
| pending    | Chờ bác sĩ duyệt.                       |
| accepted   | Có thể bắt đầu hoặc chờ tới giờ tư vấn. |
| declined   | Bác sĩ từ chối.                         |
| cancelled  | Bệnh nhân hoặc bác sĩ hủy.              |
| expired    | Không được xử lý trước hạn.             |

### Session status

| Trạng thái      | Ý nghĩa                                                                               |
| --------------- | ------------------------------------------------------------------------------------- |
| not started     | Chưa check-in hoặc chưa bắt đầu.                                                      |
| waiting         | Bệnh nhân đã check-in và đang chờ.                                                    |
| in consultation | Bác sĩ đang tư vấn.                                                                   |
| interrupted     | Phiên bị gián đoạn do mất heartbeat/kết nối; có thể resume hoặc được Doctor hoàn tất. |
| completed       | Phiên tư vấn đã kết thúc.                                                             |
| no show         | Bệnh nhân không xuất hiện đúng quy định.                                              |

## Check-in và hàng đợi

1. Scheduled queue hiện chỉ chứa Consultation `scheduled + accepted + waiting`
   có `queueJoinedAt` và `queuePriorityAt`; on-demand queue là follow-up hậu DA2,
   không thuộc implementation hiện tại.
2. Bệnh nhân có lịch được check-in sớm tối đa `checkInEarlyMinutes`. Baseline
   pilot đã chốt là 15 phút: snapshot có giá trị thì dùng snapshot; booking cũ
   dùng cấu hình có tên rõ; thiếu cả hai thì fail-closed. Giá trị này phải được
   đánh giá lại bằng dữ liệu arrival/no-show và tải queue trước khi thay đổi.
3. Scheduled queue sắp theo `queuePriorityAt = scheduledStartAt`, sau đó
   `queueJoinedAt`, rồi `_id`. Vị trí hiển thị chỉ là snapshot do server tính.
4. Khi bác sĩ gọi người tiếp theo, backend atomically ghi `calledAt` cho queue
   head nhưng vẫn giữ session `waiting`. Chỉ command start sau đó mới chuyển
   sang `in_consultation` và count quota.
5. Nếu bệnh nhân không xuất hiện sau `noShowAfterMinutes` snapshot tính từ giờ
   hẹn, Doctor có thể chuyển session sang `no_show`; baseline hiện tại là 10 phút.
6. Một Doctor chỉ có tối đa một item đã called nhưng chưa start và tối đa một
   Consultation `in_consultation`; hai partial unique index là lớp bảo vệ cuối.
7. Check-in và call-next không reserve, release hoặc count quota, không tạo
   PaymentOrder và không gọi VNPAY.
8. ETA chưa có policy đo lường đáng tin cậy nên API trả `null` cùng reason code,
   không nhân vị trí với duration mặc định.

## Kết thúc và gián đoạn Consultation

1. `scheduledEndAt` hoặc thời lượng dự kiến chỉ dùng cho lịch, cảnh báo và ETA; hệ thống không tự chuyển Consultation sang `completed` khi hết giờ.
2. Doctor chủ động kết thúc cuộc gọi (`callEndedAt`) và xác nhận hoàn tất Consultation (`completedAt`, `completedBy`). Hai mốc có thể khác nhau để Doctor hoàn thiện note.
3. Trước giờ dự kiến kết thúc, hệ thống có thể cảnh báo. Khi quá giờ, ghi `overtimeStartedAt`; không tự đóng chat/call hoặc đánh dấu đã hoàn thành. `expectedDurationMinutes`, `estimatedWaitMinutes` và `overtimeStartedAt` được giữ trong Consultation.
4. Heartbeat realtime của từng participant được lưu trong Redis với TTL, không ghi `lastHeartbeatAt` liên tục vào MongoDB. Nếu phiên `in_consultation` mất heartbeat quá giới hạn kỹ thuật, worker chuyển sang `interrupted` bằng conditional update, ghi lý do và giải phóng khóa một phiên đang chạy. Worker không được ghi `completed` thay Doctor.
5. Doctor có thể resume phiên interrupted nếu không có phiên khác đang chạy, hoặc hoàn tất với ghi chú/lý do. Mọi interrupt/resume/complete ghi `AuditLogs` với `domain = consultation`.

## Chat, video và quyền truy cập

1. ConsultationMessages thuộc đúng một consultation và chỉ patient hoặc doctor của consultation đó mới xem hoặc gửi message.
2. Room ID chỉ tạo sau khi consultation được accepted và phải unique.
3. WebRTC signaling đi qua Socket.IO. Không lưu signaling message vào MongoDB.
4. File đính kèm lưu trên Cloudinary; database chỉ giữ metadata, URL và public ID.
5. Bệnh nhân phải xác nhận consent với phiên bản chính sách hiện hành trước audio hoặc video consultation.

## Review và vi phạm

1. Một consultation có tối đa một review, được bảo vệ bằng unique index của consultation ID.
2. Chỉ patient thuộc consultation accepted và completed mới được review.
3. Khi tạo, sửa, ẩn hoặc xóa review, cập nhật rating sum, review count và average rating của doctor profile trong cùng transaction.
4. Admin không xóa cứng review vi phạm; chuyển status sang hidden hoặc removed để giữ audit.
5. Violation report có bốn trạng thái pending, processing, resolved, dismissed; severity gồm low, medium, high.
6. Evidence phải tham chiếu message, consultation hoặc file Cloudinary. AI classification chỉ hỗ trợ phân loại, không tự động khóa tài khoản.

## Gói dịch vụ, quota AI và VNPAY

1. Giá, quyền lợi và quota tại lúc mua phải được snapshot trong PaymentOrders và Subscriptions.
2. Tiền VND lưu dưới dạng integer, không dùng số thực.
3. Return URL chỉ hiển thị kết quả. Chỉ IPN có chữ ký hợp lệ mới chuyển payment order sang paid và ghi yêu cầu cấp Subscription vào transactional outbox.
4. IPN lặp phải idempotent: cùng transaction reference không được tạo transaction, outbox event hoặc Subscription grant hai lần.
5. Billing usage ledger kiểm quota AI atomically theo kỳ; `AiUsageDaily` là aggregate bền vững cho thống kê/đối soát và `AiQuotaReservations` giữ chỗ từng request trong lúc provider đang xử lý.
6. Khi subscription hết hạn, API AI áp dụng quota Free ở request tiếp theo. Worker chỉ hỗ trợ thông báo hết hạn.
7. Hệ thống có ba mã Plan ổn định `FREE`, `PLUS`, `CARE`; `Plans.code` là định danh nhóm xuyên suốt các version và không lưu thêm field `tier` trùng lặp. Giá, giới hạn và hành vi nằm trong Plan/Subscription snapshot, không hard-code theo code.
8. Free luôn có quyền nhập/xem HealthMetrics của chính Patient, biểu đồ cơ bản, một Care Program cơ bản, in-app notification, quota AI cơ bản và safety alert thiết yếu.
9. Plus bao gồm Free và có thể cấp nhiều Care Program, báo cáo 7/30/90 ngày, weekly AI summary, smart reminder/quiet hours, medication reminder, PDF/CSV và quota AI cao hơn theo Plan.
10. Care bao gồm Plus và có thể cấp Doctor-assigned Program, Doctor review theo cadence, Priority Inbox, follow-up, nhắc tái khám và ưu đãi giá consultation theo Plan snapshot.
    10a. Khi tính năng Người thân đồng hành P1 được bật, số người thân active lấy từ `familyLinkLimit` trong Plan snapshot; pilot E2 chốt FREE = 1, PLUS = 3 và CARE = 5, chưa mở add-on. Entitlement chỉ cấp số lượng liên kết, không ghi đè consent hoặc mở quyền xem dữ liệu chi tiết.
11. Doctor-reviewed/confirmed report chỉ xác nhận Doctor đã xem báo cáo; không được trình bày thành chẩn đoán, đơn thuốc hoặc bảo đảm kết quả điều trị.
12. Nhắn tin Doctor chỉ tồn tại trong Consultation được authorize. Không tier nào mặc định tạo chat 24/7 hoặc cam kết phản hồi cấp cứu.
13. DA2 chưa có Clinic/Clinic Admin và không quảng bá SLA phản hồi. Giao diện phải nêu rõ Doctor không theo dõi realtime; SLA theo tổ chức chỉ được xem xét sau DA2 khi có mô hình Clinic, giờ phục vụ, nhân sự, escalation và cơ chế đo lường.
14. Cảnh báo `urgent`, safety template và quyền truy cập dữ liệu cơ bản của Patient không được tắt khi hết hạn, downgrade hoặc vượt quota AI.
15. Downgrade/hết hạn không xóa HealthMetrics, Care Alerts hoặc báo cáo lịch sử. Quyền lợi trả phí mới dừng theo `paidThroughAt` và grace policy đã snapshot.
16. Giới hạn lưu lịch sử theo tier chỉ được áp dụng sau privacy/retention review; không được làm mất quyền truy cập/xuất dữ liệu tối thiểu của chính Patient.
17. Consultation dùng quota thông thường có `ConsultationUsages` gắn với một Consultation và chu kỳ reserve, cập nhật nguyên tử theo vòng đời `reserved → counted|released`; `expired` là trạng thái legacy, không tự expire lịch đã xác nhận. Khóa chống xử lý trùng bảo đảm retry không đếm một Consultation nhiều lần. Mỗi lần đổi trạng thái phải ghi audit với `domain = billing`; DA2 không xây event sourcing riêng. Ngoại lệ urgent Care Alert theo target `CC-013A` không tạo ledger tiêu thụ quota thông thường.
18. Quyền truy cập chương trình được kiểm tra phía backend. Client không được tự khai `planCode`, AI quota, consultation limit, Doctor review hoặc quyền Care Program.
19. Plan trả phí không được thay đổi Care Evaluation severity, thứ tự ưu tiên lâm sàng hoặc quyền được nhận safety escalation.
20. Khi VNPAY chưa nằm trong cut-line, seed/demo subscription có thể dùng để kiểm thử entitlement nhưng phải được đánh dấu rõ, không ghi nhận là doanh thu thật.
21. Trong DA2, VNPAY Sandbox payment/subscription và cancel unpaid order là P0 bắt buộc; seed subscription không thay thế acceptance demo giao dịch Sandbox.
22. Full refund vẫn là P1 và chỉ được bật khi payment, IPN, cancel, entitlement và reconciliation đã đạt release gate.
23. Số consultation tối đa mỗi cycle mặc định là Free `1`, Plus `3`, Care `6`. Field chuẩn là `consultationLimitPerCycle` trong Plan/Subscription snapshot; đây không phải AI quota.
24. Plus/Care dùng `currentPeriodStart/currentPeriodEnd` của Subscription. Free cũng tạo bản ghi `Subscriptions` với `source = free_grant` và chu kỳ 30 ngày neo tại thời điểm kích hoạt; không tạo PaymentOrder cho Free và không tạo Subscription mới mỗi chu kỳ. `ConsultationUsages` phải gắn chu kỳ cụ thể, không reset toàn bộ người dùng bằng một cron chung.
    24a. Khi tạo hoặc retry PaymentOrder còn payable, backend trả `paymentUrl` đã ký và `paymentQrDataUrl` mã hóa đúng URL đó để client hiển thị QR. Đây là artifact tạm thời: không lưu QR/URL ký vào database hoặc log, không có endpoint QR riêng, và order `paid|cancelled|expired` phải trả cả hai giá trị là `null`.
25. `consultationsUsed` đếm trực tiếp số Consultation đã sử dụng; số còn lại bằng limit trừ số đã dùng và reservation đang hoạt động.
26. Giới hạn consultation không đồng nghĩa phiên miễn phí và không bảo đảm Doctor còn slot. Chi phí/ưu đãi của từng phiên là chính sách giá độc lập trong Plan.
27. Add-on có thể tăng consultation limit hiệu dụng; add-on phải có source order, expiry, số lượt bổ sung và ledger idempotent.
28. Scheduled và on-demand consultation thông thường dùng chung một limit. Pending on-demand request chưa tạo reservation; reservation được tạo atomically khi Doctor accept. Ngoại lệ urgent Care Alert dùng snapshot `care_program_included` của `CC-013A` theo quy định riêng ở trên.
29. Scheduled consultation tạo reservation khi booking được xác nhận. Reservation phải chống race để hai request đồng thời không vượt số lượt còn lại.
30. Consultation được count khi chuyển `in_consultation`; Patient `no_show` cũng được count theo no-show policy. Doctor/system cancel hoặc Patient cancel đúng hạn phải hủy reservation.
31. Retry, duplicate event hoặc reconnect không được count/hủy reservation hai lần; ledger entry phải gắn `consultationId` và idempotency key.
32. Khi hết số lượt, Patient có thể chờ cycle mới, nâng gói hoặc mua add-on. Safety alert vẫn hoạt động và tình huống khẩn cấp phải hướng tới cơ sở y tế/cấp cứu. Sau `CC-013A`, consultation đủ điều kiện từ urgent alert không bị chặn bởi quota consultation thông thường và không thu phí riêng.
33. AI chat dùng `aiTokenLimit` làm quota chính, tính trên tổng input + output token đã commit trong kỳ. `aiRequestLimit` là giới hạn phụ chống spam và trường hợp request rất nhỏ; summary job có ngân sách token riêng. Các giới hạn này không dùng chung với consultation limit. Artifact khởi đầu dùng quota ngày: `FREE = 10 request / 25,000 token`, `PLUS = 40 / 120,000`, `CARE = 80 / 250,000`.
    33a. Trước khi gọi model, backend reserve một envelope `estimatedInputTokens + maxOutputTokens` trong usage ledger để admission atomically. Khi Gemini trả kết quả, backend phải lấy `response.usageMetadata.promptTokenCount` và `candidatesTokenCount` của **mọi** provider call thuộc request (phân tích ảnh, trả lời chính và tóm tắt topic nếu có), commit tổng token thực tế vào `AiUsageDaily` và release phần dư. Estimate chỉ là mức giữ chỗ, không là số liệu quyết toán. Request lỗi/timeout phải release reservation; retry dùng idempotency key để không trừ token hai lần. Nếu không nhận được usage metadata, không được âm thầm quay về `text.length / 4`: giữ reservation để reconciliation/audit hoặc áp dụng policy fail-closed đã version hóa.
34. PaymentOrder dùng state machine `created|pending|processing|paid|failed|expired|cancelled|refund_pending|refunded`; mọi transition là conditional, có actor/source/time và audit. Timeout/unknown không được tự chuyển thành failed nếu chưa đối soát provider.
35. Trong một Mongo transaction, IPN hợp lệ upsert PaymentTransaction, chuyển order sang paid và ghi đúng một `SubscriptionGrantRequested` OutboxEvent. Không gọi VNPAY hoặc dịch vụ ngoài trong transaction.
36. Worker cấp Subscription idempotent theo `sourceOrderId`/grant key. Lỗi worker được retry; không tạo payment mới và không chuyển order paid về pending.
37. Reconciliation phải phát hiện order processing quá lâu, paid-without-grant, duplicate/mismatch provider reference và xác minh lại trước thao tác sửa trạng thái.
38. DA2 không dùng Saga framework vì Payment, Subscription và Outbox nằm trong một modular monolith/MongoDB. Chỉ xem xét Saga khi các bước thuộc service/database độc lập và cần compensation liên dịch vụ.
39. Mỗi user chỉ có một Subscription `active`, được bảo vệ bằng partial unique index. Không được tạo hai gói active song song rồi cộng quyền lợi.
40. Nếu đã có PaymentOrder `created|pending|processing` cho cùng user và cùng thao tác đổi gói, request lặp phải trả lại order hiện có; không tạo order mới.
41. Nếu user đang dùng Free, gói trả phí đã thanh toán được kích hoạt ngay trong transaction cấp quyền và thay thế Free. Nếu đang dùng Plus/Care, mua cùng gói hoặc đổi gói được lên lịch cho chu kỳ kế tiếp bằng `nextPlanId`, `nextPlanSnapshot`, `nextPlanOrderId`, `nextPlanStartsAt`; tại một thời điểm chỉ có một thay đổi kế tiếp.
42. Khi đã có thay đổi gói kế tiếp, lần mua mới bị từ chối cho tới khi thay đổi cũ được hủy theo policy hoặc đã có hiệu lực. DA2 không prorate, không cộng dồn hai Plan và không nâng cấp giữa chu kỳ; chính sách này phải hiển thị trước thanh toán.
43. Worker chuyển chu kỳ bằng conditional update: kiểm tra active subscription và `nextPlanStartsAt`, tăng `cycleNumber`, áp dụng snapshot mới, xóa các field `nextPlan*` và ghi `AuditLogs`. Retry không được chuyển chu kỳ hai lần.
44. `Plans` được version hóa. Admin chỉ sửa version `draft`; publish tạo version bán được với `effectiveFrom/effectiveUntil`. PaymentOrder và Subscription luôn snapshot Plan đã publish, nên sửa Plan mới không âm thầm đổi quyền lợi đã mua.
45. Patient xem lịch sử PaymentOrder qua owner-scoped read API. JWT subject là authority;
    client không truyền patient/user owner. List chỉ nhận status/sort allowlist, có
    pagination hard limit 100 và stable sort `createdAt + _id`.
46. PaymentOrder history chỉ trả bounded projection gồm order identity, public status,
    amount/currency, Plan `code/name/version` từ immutable order snapshot và các
    timestamp public có nguồn thật. Không trả raw order snapshot, benefit/refund rule,
    PaymentTransaction, VNPAY/IPN/Return, gateway, reconciliation, grant, outbox hoặc
    audit metadata. Empty history là kết quả hợp lệ; projection corrupt fail-closed.
47. Patient Plan catalog chỉ trả Plan `published` trong cửa sổ hiệu lực, dùng public
    projection bounded và pagination hard limit. Draft/retired, refund policy nội bộ,
    audit/source và provider configuration không thuộc Patient response.
48. `GET /subscriptions/me` trả history owner-scoped cùng `effective` Subscription do
    billing lifecycle authority hiện hữu lựa chọn. Entitlement lấy từ immutable
    `planSnapshot`, không join ngược mutable Plan. Safe queued-renewal summary không
    chứa PaymentOrder/gateway identifier.
49. Patient consultation usage dùng chính counter atomically maintained trên current
    Subscription: `available = limit - counted - reserved`. Released/cancelled/stale
    reservation đã được transition/reconcile ra khỏi active counter và không được read
    endpoint cộng lại. Snapshot/cycle/counter không nhất quán phải fail-closed, không
    giả thành `0` hoặc unlimited.
50. Schema Plan hiện tại không có unlimited sentinel cho consultation. Patient usage
    trả `unlimited=false` và numeric `limit/available`; không dùng magic number. Nếu
    domain bổ sung unlimited sau này thì contract dùng `unlimited=true` với
    `limit/available=null` sau migration/versioned policy.
51. `care_program_included` không đi qua ordinary consultation ledger/counter, không
    giảm quota và không tạo charge. Billing read không trả clinical origin và không
    được suy ra included policy từ một ledger row bị thiếu.

## Quản lý cấu hình hệ thống và cấu hình kinh doanh

1. ENV chỉ chứa secret/hạ tầng và hard ceiling kỹ thuật, ví dụ database URL, provider key, request timeout, batch size tối đa, token tối đa/request, số consultation/family link tối đa hệ thống. Không lưu giá hoặc quota từng gói trong ENV.
2. Admin UI quản lý chính sách kinh doanh có version trong database: Plan price/duration, AI token/request limit, consultation limit, Care Program limit, family link limit và feature benefits.
3. Doctor chỉ sửa `bookingSettings` của mình trong min/max do hệ thống quy định. Admin có thể thay default/range vận hành nhưng không sửa lịch đã booked vì Consultation giữ snapshot.
4. Clinical thresholds, Care Rules và safety templates nằm trong database có version và audit; không là ENV và không cho bất kỳ actor nào sửa trực tiếp bản active/published.
5. State transition, authorization, công thức quota và quy tắc một active Subscription/một `in_consultation` là invariant trong code/database constraint, không phải cấu hình Admin.
6. Mọi thay đổi cấu hình qua Admin phải validate hard ceiling, có `effectiveFrom`, actor/reason và `AuditLogs`; thay đổi chỉ áp dụng cho dữ liệu/chu kỳ mới trừ khi có migration được duyệt rõ ràng.

## Chính sách hoàn tiền toàn phần (P1)

1. DA2 chỉ hỗ trợ hoàn toàn bộ tiền đúng một lần cho một `PaymentOrder` đã thu tiền. Không hỗ trợ hoàn một phần, nhiều lần, chargeback hoặc tự động hoàn khi hủy consultation.
2. Điều kiện hoàn tiền không dùng một tỷ lệ sử dụng chung. Hệ thống đánh giá riêng từng quyền lợi trả phí theo `refundPolicy` của phiên bản Plan đã được snapshot trong `PaymentOrders.orderSnapshot`.
3. Yêu cầu thông thường chỉ hợp lệ khi người yêu cầu là chủ order, order đang `paid`, còn trong `refundWindowHours` và chưa có refund lifecycle trước đó. Lỗi thanh toán/hệ thống như thu trùng, đã thu nhưng không cấp quyền hoặc cấp sai quyền được đưa vào `review_required` thay vì tự động từ chối.
4. Khi nhận yêu cầu, hệ thống chụp `usageSnapshot` gồm AI token đã dùng, consultation đang giữ chỗ/đã tính lượt, Doctor review đã hoàn thành, báo cáo trả phí đã tạo và nhiệm vụ Care trả phí đã hoàn thành. Quyền lợi Free và cảnh báo an toàn không được tính để chặn hoàn tiền.
5. Consultation mới chỉ `reserved` phải được hủy/giải phóng reservation theo chính sách consultation trước khi xét hoàn tiền. Consultation đã `counted` hoặc `no_show`, Doctor review đã hoàn thành và đầu ra trả phí đã phát sinh được so với từng ngưỡng trong policy; không quy đổi tất cả thành một phần trăm mơ hồ.
6. Transaction tạo request phải chuyển order `paid -> refund_pending`, tạo `PaymentRefunds`, lưu policy/usage snapshot và tạm dừng việc tạo hành động trả phí mới. Patient vẫn truy cập dữ liệu của mình, quyền Free và safety alert.
7. Ngay trước khi Admin duyệt, backend phải chụp `finalUsageSnapshot` và đánh giá lại để ngăn race giữa sử dụng dịch vụ và duyệt refund. Nếu không còn đủ điều kiện thì không gọi provider; request bị reject hoặc chuyển `review_required` theo reason code.
8. Mọi refund cần Admin duyệt. Admin chỉ được override ngưỡng sử dụng cho trường hợp ngoại lệ có lý do; không được bỏ qua invariant số tiền không vượt khoản đã thu, đúng giao dịch provider, một refund lifecycle/order và idempotency. Quyết định/override phải vào `AuditLogs` với `domain = billing`.
9. Worker gọi VNPAY ngoài MongoDB transaction và giữ nguyên `providerRequestId` khi retry. Timeout/kết quả không xác định chuyển `manual_review`; phải query/reconcile provider trước lần gọi tiếp theo.
10. Chỉ khi provider xác nhận thành công mới chuyển refund sang `succeeded`, order sang `refunded` và hủy đúng Subscription grant. Khi reject hoặc provider failure đã có kết luận, order trở về `paid` và quyền lợi trả phí được mở lại.
11. `refundPolicy` là cấu hình nghiệp vụ có version do Admin quản lý trong Plan draft rồi publish; sửa Plan không hồi tố order cũ. ENV chỉ giữ feature flag/kill switch, provider timeout, số lần retry và hard ceiling kỹ thuật.
12. Giá trị seed khuyến nghị để review sản phẩm là `refundType = full_only`, `refundWindowHours = 168`, mọi ngưỡng sử dụng trả phí bằng `0`, `requireAdminApproval = true`. Đây là mặc định kỹ thuật, phải được chủ sản phẩm rà soát trước khi phát hành và không thay thế điều khoản pháp lý.

## Notification, Outbox và worker

1. Notifications là inbox hiển thị trong app; OutboxEvents là hàng đợi sự kiện bền vững để worker gửi Socket.IO, FCM hoặc email.
2. Thay đổi nghiệp vụ quan trọng phải tạo entity chính, notification và outbox event trong cùng MongoDB transaction.
3. Worker claim OutboxEvents theo status pending và available at, gửi theo channel phù hợp, sau đó đánh dấu completed, retry failed hoặc dead khi hết số lần thử.
4. BullMQ dùng Redis cho delayed jobs: nhắc lịch 24 giờ và 15 phút trước cuộc hẹn, gửi campaign theo batch và retry tác vụ ngoài hệ thống.
5. Broadcast campaign phải được worker fan-out theo batch; không tạo toàn bộ notification trong HTTP request của admin.
6. Thông báo hệ thống và campaign dùng chung inbox. Campaign cố định nội dung và targetFilter khi lên lịch. Worker duyệt từng batch trong ranh giới tập user được lưu khi bắt đầu, đánh giá role/gói/trạng thái lúc đọc từng batch. Pilot không lưu bảng recipient. Unique key theo campaign/user chống tạo trùng khi retry.
7. `Notifications` là trạng thái inbox riêng của từng user, vì vậy đọc/xóa của người này không ảnh hưởng người khác. `uniqueKey` chống tạo trùng khi worker retry; `delivery` lưu trạng thái từng kênh in-app/push/email.
8. Chỉ super_admin quản lý campaign pilot. Target dùng bộ lọc allowlist và giới hạn audience/batch/cursor. Chỉ hủy ở draft/scheduled.
9. UserDevices biểu thị opt-in push theo thiết bị; token được mã hóa và không xuất hiện trong response. FCM dùng nội dung tổng quát cho Patient task reminder, cập nhật lịch/consultation và campaign bật push. Companion và Care Alert giữ in-app trong pilot; ghi HealthMetric bình thường không phát push. OTP theo luồng auth. Email delivery của inbox để sau.

## Kiểm duyệt Violation Report

1. `ViolationReports` không lưu `aiClassification` trong DA2; AI moderation vẫn là P1 và nếu triển khai sau chỉ được đưa ra gợi ý, không quyết định outcome.
2. Outcome hiện hành được lưu bằng `resolutionNote`, `actionTaken`, `resolvedBy`, `resolvedAt`; status `resolved|dismissed` phải có actor/time. `AuditLogs` giữ lịch sử transition, không thay thế projection outcome hiện hành.

## Quy tắc vận hành và dữ liệu

1. MongoDB transaction cần Atlas hoặc MongoDB replica set. Local development phải chạy replica set để test transaction.
2. Redis là cache, presence, quota và hàng đợi job; MongoDB là nguồn dữ liệu nghiệp vụ chính.
3. Không lưu secret, plaintext refresh token, OTP plaintext hoặc khóa VNPAY trong database.
4. Tất cả thời gian lưu UTC; timezone chỉ dùng để hiển thị và kiểm tra lịch của bác sĩ hoặc bệnh nhân.
5. Các enum, thời hạn và limit trong tài liệu này phải được đặt thành cấu hình, không hard-code rải rác trong service.

## Product and architecture overview

# Healthcare Application — Tổng quan sản phẩm DA2

## 1. Mục đích tài liệu

Tài liệu mô tả phạm vi sản phẩm, nghiệp vụ, kiến trúc và trạng thái chuyển đổi của Healthcare Application từ DA1 sang DA2. Nguồn chuẩn đi kèm:

- Nghiệp vụ/command contract Chronic Care: `docs/chronic-care-spec.md` (ADR-0002).
- Dữ liệu đã triển khai trước migration: `docs/db-template-v7.dbml`; target schema DA2 đã duyệt: `docs/data-model.dbml`.
- Kế hoạch implementation Chronic Care: `plan/roadmap.md`; `plan/archive/refactor-history.md` chỉ giữ dependency/refactor/cut-line lịch sử.
- Hợp đồng tích hợp frontend: `docs/integration-contract.md`.

DA2 được triển khai trong giai đoạn 09/2026–12/2026, deadline mục tiêu 31/12/2026. Những chức năng được mô tả là **mục tiêu của phiên bản DA2**, không mặc định đã tồn tại trong code DA1.

## 2. Định vị sản phẩm

Healthcare Application được định vị thành **HealthAI Chronic Care — nền tảng theo dõi và hỗ trợ chăm sóc bệnh mạn từ xa**, không phải hệ thống khám bệnh, chẩn đoán hoặc thay thế cơ sở y tế. MVP bắt buộc có hai Care Program dùng chung Program engine: tăng huyết áp và tiểu đường.

Sản phẩm hỗ trợ:

- Bệnh nhân theo dõi chỉ số sức khỏe và nhận cảnh báo tham khảo.
- Bệnh nhân tham gia Care Program, nhận lịch đo và xem mức độ hoàn thành theo dõi.
- Ở phạm vi P1, bệnh nhân có thể mời một hoặc nhiều người thân đồng hành trong giới hạn `familyLinkLimit` để nhận lời nhắc chung khi bệnh nhân bỏ lỡ hoạt động theo dõi, trên cơ sở đồng ý và quyền chia sẻ do bệnh nhân kiểm soát.
- Rule engine version hóa phân tầng `normal|attention|urgent` với lý do giải thích được; kết quả không phải chẩn đoán.
- Bác sĩ theo dõi Priority Inbox và báo cáo 7/30 ngày thay vì đọc toàn bộ dữ liệu thô.
- Bệnh nhân chủ động đặt lịch theo slot bác sĩ đã mở.
- Ở mức P1, Patient tìm cơ sở y tế theo Program/disease hoặc specialty và khu vực/vị trí. Pilot TP. Hồ Chí Minh dùng danh mục nội bộ do `super_admin` duyệt; Google Maps/Places chỉ được gọi qua thao tác mở rộng rõ ràng của Patient hoặc tìm candidate của `super_admin`, không tự gọi khi nội bộ rỗng.
- Bệnh nhân gửi yêu cầu tư vấn nhanh theo cơ chế on-demand.
- Bác sĩ tiếp nhận yêu cầu, quản lý lịch, hàng đợi và tư vấn qua chat/audio/video.
- AI cung cấp thông tin, tóm tắt và truy xuất tri thức RAG; không tự đưa ra chẩn đoán.
- Gói hội viên và quota kiểm soát quyền lợi AI.
- Ba tier `Free`, `Plus`, `Care` lần lượt phục vụ theo dõi cơ bản, tự theo dõi nâng cao và chương trình có Doctor đồng hành. Clinic/Clinic Admin chưa thuộc phạm vi DA2.
- Mọi enrollment đều bắt buộc Doctor assignment để xác định ownership; chỉ tier Care mặc định có quyền lợi Doctor review theo cadence đã snapshot.
- Thanh toán, cancel payment order và full refund có quản trị viên duyệt.
- Quản trị người dùng, hồ sơ bác sĩ, tri thức AI, billing và báo cáo vi phạm.

Khi có dấu hiệu khẩn cấp, hệ thống phải hướng người dùng tới cơ sở y tế hoặc dịch vụ cấp cứu phù hợp, không tiếp tục mô phỏng chẩn đoán.

## 3. Vai trò và kênh sử dụng

| Vai trò | Web Client                                                                                | Mobile                                              | Web Admin                                                                                |
| ------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Patient | Theo dõi sức khỏe, tìm bác sĩ, đặt lịch, on-demand, queue, chat/call, AI, billing         | Critical patient flows, FCM và secure token storage | Không                                                                                    |
| Doctor  | Care Program, Priority Inbox, dashboard, slot, request, queue, chat/call, hồ sơ và review | Critical doctor flows, FCM và call foreground       | Không                                                                                    |
| Admin   | Không dùng client cho nghiệp vụ quản trị                                                  | Ngoài MVP                                           | Dashboard, users, doctor verification, AI knowledge, plans, payments/refunds, moderation |

Frontend sẽ được tách thành repository riêng gồm:

```text
healthcare-frontend/
├── apps/web-client
├── apps/web-admin
├── apps/mobile
└── packages/
    ├── ui
    ├── api-client
    └── realtime-contracts
```

Backend trở thành repository NestJS độc lập. REST types phía frontend được sinh từ OpenAPI; frontend không import trực tiếp Mongoose schemas hoặc domain source của backend.

## 4. Chức năng theo vai trò

### 4.1 Patient

- Đăng ký local hoặc OAuth, xác thực email, đăng nhập và quản lý phiên.
- Quản lý hồ sơ, avatar và thông tin liên hệ.
- Xem danh sách bác sĩ active + approved và hồ sơ chuyên môn.
- Xem AvailabilitySlots và đặt lịch chủ động.
- Gửi on-demand request cho bác sĩ khi không chọn slot.
- Hủy consultation theo policy; check-in và theo dõi vị trí hàng đợi.
- Chat, gửi tệp/hình ảnh và tham gia audio/video call khi consultation cho phép.
- Nhập, sửa, xóa và xem biểu đồ HealthMetrics.
- Tham gia Care Program, xem nhiệm vụ đo, mức độ hoàn thành và báo cáo 7/30 ngày.
- Mời, xác nhận, sửa hoặc thu hồi quyền của người thân đồng hành trong giới hạn `familyLinkLimit`; chọn nhận lời nhắc bỏ lỡ nhiệm vụ mà không cần chia sẻ chỉ số sức khỏe chi tiết.
- Nhận Care Alert có lý do rõ ràng và chuyển sang đặt lịch/on-demand consultation khi cần.
- Tìm cơ sở y tế theo chuyên khoa, địa điểm và khoảng cách; xem lý do gợi ý, nguồn dữ liệu và liên kết chỉ đường. Kết quả không phải khuyến nghị về chất lượng chuyên môn.
- Hỏi AI, xem citation/lịch sử và phần trăm quota token còn lại.
- Xem Plans, tạo PaymentOrder, xem lịch sử PaymentOrder owner-scoped, mở chi tiết để
  theo dõi kết quả thanh toán và xem Subscription.
- Cancel order chưa thanh toán; gửi full-refund request cho order đã paid.
- Review bác sĩ sau consultation completed và gửi ViolationReport.
- Nhận notification trong app và FCM trên mobile.

### 4.2 Doctor

- Đăng ký, cập nhật DoctorProfile và tải tài liệu xác minh.
- Chỉ doctor `active + approved` được mở slot, nhận request hoặc bắt đầu tư vấn.
- Tạo, block và quản lý AvailabilitySlots.
- Accept/decline on-demand request.
- Theo dõi patient đã check-in, gọi người tiếp theo bằng thao tác atomic và xử lý no-show.
- Chat/call trong consultation được authorize.
- Xem health context của patient trong phạm vi consultation.
- Enroll Patient vào Care Program đã duyệt; xem Priority Inbox và xử lý Care Alert được phân công.
- Xem báo cáo xu hướng xác định và AI summary trước consultation; AI không quyết định severity.
- Ghi consultation note, hoàn tất phiên và xem review.
- Nhận notification về request, queue, lịch, message và verification.

### 4.3 Admin

- Xem dashboard tổng hợp từ endpoint chuyên dụng, không tải toàn bộ collection về trình duyệt để tự đếm.
- Tìm kiếm, lọc, khóa/mở khóa tài khoản và xem audit liên quan.
- Approve/reject hồ sơ bác sĩ kèm lý do.
- Quản lý Plans và trạng thái hiển thị.
- Xem PaymentOrders, PaymentTransactions và trạng thái đối soát.
- Review/approve/reject PaymentRefunds; provider call do worker thực hiện.
- Quản lý tài liệu RAG và blacklist keywords.
- Admin tạo/chỉnh draft Care Program và Rule theo permission, publish/retire Program và retire Rule; mọi Doctor `active + approved` có thể activate Rule version sau server validation, không có bước duyệt riêng.
- Xử lý ViolationReports theo workflow bốn trạng thái.
- Tạo và theo dõi NotificationCampaigns nếu còn trong release cut-line.

## 5. Nghiệp vụ cốt lõi

### 5.1 Identity và OAuth

`Users.email` là email chuẩn tùy chọn của tài khoản OAuth-only. Local login vẫn bắt buộc email; OAuth không có email phải bổ sung email trước khi dùng chức năng cần kênh liên hệ.

1. Một tài khoản nằm trong `Users`; doctor/admin profile chỉ là dữ liệu theo vai trò.
2. Tài khoản OAuth Google được ánh xạ qua `OAuthAccounts`; chỉ Patient OAuth-only có thể không có `passwordHash`. Không có account linking/unlinking với local account.
3. OTP hash, attempts và TTL nằm trong Redis, không nằm trong Users.
4. Refresh token chỉ lưu hash trong `AuthSessions`, có rotation theo `familyId` và phát hiện replay.
5. Password change, logout-all hoặc account ban phải revoke session liên quan.
6. OAuth Google dùng state, callback allowlist và PKCE. Provider email chỉ là attribute: email trùng local bị từ chối signup an toàn, không phải merge key.
7. Khi tạo Google Patient mới, backend lưu `Users` và `OAuthAccounts` trong cùng transaction. Email từ Google được trim/lowercase; chỉ claim `email_verified=true` lấy từ profile OIDC đã xác thực mới đặt `emailVerifiedAt`. Email chưa được chứng minh vẫn là thuộc tính liên hệ và không được xem là đã verify. Đăng nhập lại tìm theo `(provider, providerAccountId)` và không tự đổi email người dùng khi provider thay đổi.
8. Mobile OAuth dùng app-generated verifier/challenge riêng với PKCE của Google: attempt ID do backend sinh có TTL 5 phút; callback tạo ticket một lần TTL 60 giây; exchange cần cả attempt ID, ticket và verifier đúng. Redis dùng chung giữa API instances, state browser vẫn gắn HttpOnly cookie, và session chỉ được tạo sau exchange hợp lệ. Mất verifier hoặc hết hạn thì bắt đầu lại đăng nhập.
9. Bổ sung email cho OAuth account cũ chỉ qua maintenance command riêng, mặc định dry-run. Apply chỉ gán email còn thiếu từ identity Google đã lưu, không merge/xóa tài khoản và không tự đặt `emailVerifiedAt`; va chạm được bỏ qua để xử lý thủ công. GET profile và login không làm backfill.
10. Local registration creates `pending_verification`; it queues the first six-digit email OTP. `POST /auth/request-email-verification` is the explicit request/resend action for pending local accounts and for active accounts whose contact email is not yet verified. `POST /auth/verify-email` accepts `{ email, otpCode }`: it activates a pending local account, or only records `emailVerifiedAt` for an already-active account. It never by itself approves a Doctor profile. Responses include `emailVerified` so clients can gate email-dependent features without treating a Google email attribute as verified.
11. A rejected Doctor may restore the previous application with email + password, then resubmit edited professional fields and new files. The server retains previously owned verification documents by default and never accepts client-provided document URLs. Reapplication returns the profile to Doctor-approval pending; it does not re-verify an already active email. OTP is sent only when that existing account is still `pending_verification`.
12. If Google supplies no email, Patient OAuth authentication may still use the stable provider subject, but the account has no email verification channel. No current authenticated add/change-email API exists; email-dependent features must remain unavailable until a separately approved email-ownership workflow is implemented. Never infer an email or merge another account to fill this gap.
13. OAuth collision responses are distinct: `AUTH_GOOGLE_LOCAL_ACCOUNT_EXISTS` directs the user to the existing password method; `AUTH_GOOGLE_IDENTITY_EXISTS` directs the user to the original Google account or support. A different Google subject with a matching normalized email is never silently signed in or merged.

Mobile OAuth callback dùng redirect cố định do deployment cấu hình (`healthcare://`
hoặc universal link HTTPS; localhost chỉ dành cho development), không nhận redirect
từ request. Redis unavailable hoặc state/cookie/PKCE mismatch thì fail-closed; local
password login vẫn độc lập. Mobile session chỉ được tạo sau lần exchange hợp lệ đầu
tiên; ticket/attempt replay không trả session.

### 5.2 Scheduled consultation

```mermaid
sequenceDiagram
    participant P as Patient
    participant API as NestJS API
    participant DB as MongoDB
    participant W as Worker
    P->>API: Xem slot available
    P->>API: Book slot + Idempotency-Key
    API->>DB: Transaction claim slot + create Consultation + OutboxEvent
    DB-->>API: Consultation accepted/not_started
    API-->>P: Booking confirmed
    W->>P: Reminder 24h/15m
    P->>API: Check-in trong cửa sổ hợp lệ
    API->>DB: sessionStatus=waiting, queuePriorityAt được gán
```

- Patient chỉ được chọn slot do doctor tạo sẵn; không gửi `scheduledAt` tùy ý.
- Claim slot là atomic, một slot chỉ tạo tối đa một consultation.
- Cancel đúng policy mở lại slot nếu slot vẫn còn hợp lệ.
- Scheduled instant booking có `requestStatus=accepted` ngay sau transaction.

### 5.3 On-demand consultation

```mermaid
stateDiagram-v2
    [*] --> pending: Patient gửi request
    pending --> accepted: Doctor accept
    pending --> declined: Doctor decline
    pending --> cancelled: Patient cancel
    pending --> expired: requestExpiresAt
    accepted --> waiting: Check-in/join queue
    accepted --> cancelled: Một bên hủy hợp lệ
    waiting --> waiting: Doctor call-next atomically (calledAt)
    waiting --> in_consultation: Doctor start called consultation
    waiting --> no_show: Quá hạn
    in_consultation --> interrupted: Mất heartbeat/kết nối
    interrupted --> in_consultation: Doctor resume
    interrupted --> completed: Doctor hoàn tất có lý do
    in_consultation --> completed: Doctor hoàn tất
```

- Một patient chỉ có tối đa một on-demand request pending tới cùng doctor.
- Doctor chỉ có tối đa một consultation `in_consultation`.
- `scheduledEndAt` là mốc dự kiến, không tự động hoàn tất phiên. Doctor kết thúc; worker chỉ được chuyển phiên mất heartbeat sang `interrupted`.
- `requestStatus` mô tả vòng đời yêu cầu; `sessionStatus` mô tả vòng đời phiên thực tế.
- Không dùng `active` cho nhiều nghĩa và không dùng `rejected` để biểu diễn cancel.

### 5.4 Hàng đợi

Hàng đợi là truy vấn nghiệp vụ từ `Consultations`, không phải BullMQ queue. Một item nằm trong queue khi:

```text
requestStatus = accepted
sessionStatus = waiting
queueJoinedAt != null
queuePriorityAt != null
```

Slice hiện tại chỉ đưa scheduled Consultation vào hàng đợi. Thứ tự là
`queuePriorityAt = scheduledStartAt`, `queueJoinedAt`, `_id`; `call-next` dùng
transaction/conditional update và unique index để hai request đồng thời không
claim hai item. Call-next chỉ ghi `calledAt`; `/start` mới chuyển
`in_consultation`. Việc trộn on-demand vào cùng queue và policy chen giữa hai
lịch scheduled vẫn là câu hỏi mở, không phải behavior mặc định.

### 5.5 Chat, call và review

- Message gắn với `consultationId`; server kiểm tra participant trước read/send/join room.
- `clientMessageId` chống tạo message trùng khi client retry.
- Socket.IO phục vụ chat, notification, queue update và WebRTC signaling.
- WebRTC media đi peer-to-peer/TURN; database chỉ lưu metadata bắt đầu/kết thúc và consent.
- `callEndedAt` ghi cuộc gọi đã dừng; `completedAt` chỉ được ghi khi Doctor xác nhận hoàn tất consultation/note. Quá thời lượng chỉ tạo cảnh báo/overtime, không tự complete.
- Patient chỉ review consultation của mình sau khi completed; một consultation có tối đa một review.
- Rating summary của doctor được cập nhật trong transaction và có job đối soát.

### E4 — Campaign notification, FCM và WebRTC foreground

**RTC-02 — backend đã triển khai, chờ nghiệm thu client:** lời mời foreground và background
cho Patient/Doctor thuộc Consultation đủ điều kiện, ringing 30 giây, nhiều thiết bị
nhưng accept đầu tiên thắng; offline/hết hạn thành missed/expired. Chọn audio/video,
người nhận xác nhận trước khi camera bật. Lock screen được hiện tên và role người
gọi, không có nội dung y tế. Triển khai foreground và Android background theo
roadmap; không thực hiện iOS trong phạm vi RTC-02.

- Inbox dùng chung cho campaign và producer hệ thống. REST là source of truth;
  Socket.IO chỉ phát `notifications.v1` với notification ID để client refetch.
  `severity`, `category` (server-owned), `resourceType/resourceId`, `data`,
  `delivery`, `isRead/readAt` là contract runtime. Client không có API tạo
  notification cho recipient tùy ý.
- `super_admin` quản lý campaign qua draft → scheduled → processing → completed
  hoặc failed; chỉ draft/scheduled được cancel. Nội dung, audience và lựa chọn
  push đóng băng khi schedule. Audience allowlist gồm ID người nhận, role Patient/
  Doctor hoặc all; không nhận raw Mongo filter hoặc filter theo plan/khu vực/
  Program trong pilot.
- Campaign worker quét theo batch 100 và cursor `(createdAt,userId)`, chụp
  `startedAt` và chỉ xét user có `createdAt < startedAt`; `_id` là tie-break
  ổn định. Cutoff dựa trên `createdAt` do API instances ghi; lệch đồng hồ giữa
  instance là giới hạn vận hành cần đồng bộ thời gian. Eligibility active Patient
  hoặc active approved Doctor được đánh giá lại ở từng batch. Hard cap 50.000;
  kill switch dừng batch kế tiếp và giữ cursor.
- Device token là opt-in theo thiết bị. API trả device ID/platform/lastSeenAt,
  không trả token. Đăng nhập lại, logout, OS permission, token rotation và
  account switch phải cập nhật hoặc gỡ token theo owner.
- Chỉ appointment, consultation update, Patient task reminder và campaign được
  bật push mới đủ điều kiện FCM. Companion, Care Alert và HealthMetric thường
  chỉ in-app; OTP thuộc auth, email notification chưa mở. FCM chỉ hiện banner
  chung không nhạy cảm và gửi pointer `{ notificationId, route: "inbox" }`;
  nội dung tải qua API có auth. Cùng notification ID được dùng để collapse
  thông báo lặp theo khả năng từng nền tảng.
  `accepted` chỉ là provider nhận request. Retry không gửi lại device đã accepted;
  token invalid được gỡ, FCM có kill switch độc lập.
- Call foreground 1:1 chỉ dành Patient/Doctor là participant của consultation
  đã accepted và session đang active hoặc reconnect từ interrupted. Mỗi call
  event kiểm tra session `sid`, account, role/participant và consultation state;
  server tự route peer. TURN credential ngắn hạn; SDP/ICE không persist/log.
  Media P2P/TURN không recording và không có background incoming call. Revoke
  chặn signaling mới; media đã thiết lập có thể chờ client nhận event/heartbeat
  mới dừng vì backend không điều khiển được PeerConnection đang chạy.
- Channel flag mặc định tắt. Feature flags tách riêng campaign, FCM và RTC.
  Exit gate thực tế cần provider/device/relay smoke, staging và FE/mobile
  consumer validation; local Mongo/Redis tests không thay thế các bằng chứng đó.

### 5.6 Chronic Care, Health tracking và AI

- HealthMetrics lưu theo UTC; timezone dùng cho hiển thị.
- Care Program xác định loại metric, tần suất đo, timezone, thời hạn và rule set áp dụng.
- Monitoring task được hoàn thành bởi HealthMetric hợp lệ; adherence chỉ phản ánh mức độ hoàn thành theo dõi, không phải tuân thủ điều trị.
- Alert threshold/rule chỉ là cảnh báo tham khảo. Rule engine là deterministic, version hóa và trả về reason codes; AI không được tạo hoặc thay đổi severity.
- Care Alert `urgent` phải hiển thị hành động an toàn từ template đã duyệt và không chờ LLM.
- Người thân đồng hành là tính năng P1, không phải vai trò y tế mới: người thân đăng ký tài khoản Patient bình thường, đăng nhập bằng cơ chế sẵn có rồi xác nhận liên kết do Patient mời. Người thân chỉ nhận nhắc nhở chung sau khi Patient bỏ lỡ nhiệm vụ quá khoảng thời gian cấu hình; mặc định không xem HealthMetrics, nội dung AI, consultation hoặc Care Alert.
- Patient luôn được nhắc trước. Thông báo cho contact không chứa chỉ số, chẩn đoán hay lý do cảnh báo; mọi consent, thay đổi quyền, gửi thông báo và thu hồi quyền phải audit. `urgent` không biến contact thành kênh cấp cứu; chỉ thông báo contact nếu Patient bật lựa chọn riêng.
- Tìm cơ sở y tế E3 nhận Program/bệnh hoặc specialty rõ ràng cùng khu vực/vị trí. Mọi Patient active đều được tìm, không phân biệt gói. Mapping và Facility do `super_admin` duyệt; provider chỉ được gọi sau thao tác mở rộng rõ ràng. AI-assisted search nằm sau E3.
- AI chỉ chuẩn hóa truy vấn tự nhiên thành specialty/khu vực và giải thích reason code; AI không suy luận diagnosis, không xếp hạng chất lượng cơ sở và không thay thế safety flow. External map result phải có source label, chỉ được dùng làm fallback và không tự thành dữ liệu verified.
- Doctor Priority Inbox chỉ chứa Patient thuộc enrollment được phân công và có pagination/stable sort.
- Báo cáo 7/30 ngày tính số liệu bằng backend; LLM chỉ diễn đạt từ payload chuẩn hóa và phải có fallback.
- Chuỗi AI summary là `normalize metrics → deterministic aggregate → rule evaluation → SummaryInput snapshot → structured LLM output → grounding/safety guard → summary hoặc fallback`. Mọi con số và nhận xét phải truy về snapshot/source reference; Patient và Doctor dùng presentation policy khác nhau trên cùng facts.
- `AiQuotaReservations` reserve/commit/release quota token theo kỳ; `AiUsageDaily` là aggregate bền vững, tách token chat khỏi token sinh summary. Request cap vẫn được giữ để chống spam. Quyết toán dùng Gemini `usageMetadata`, không dùng độ dài text ước lượng.
- Không dùng cron reset quota theo tên gói; period được xác định từ immutable Subscription snapshot. Reservation chưa kết thúc phải có reconciliation/audit policy riêng.
- RAG dùng `AiDocuments`, `AiDocumentChunks` và Atlas Vector Search.
- `ai_manager` quản lý upload/draft/metadata và yêu cầu ingest; Admin duyệt độc lập ở cấp `AiDocuments`. Trạng thái trên chunk là bản sao phục vụ Atlas filter. Chunk lỗi có thể bị loại riêng nhưng không yêu cầu duyệt từng chunk.
- AI response phải có safety policy/disclaimer và không chẩn đoán.

### 5.7 Billing, cancel và refund

- Free giữ HealthMetrics, biểu đồ cơ bản, safety alert, một Care Program cơ bản, in-app notification và quota AI cơ bản.
- Plus bổ sung nhiều Care Program, báo cáo 7/30/90 ngày, weekly AI summary, smart reminder, medication reminder, export và quota AI cao hơn.
- Care bao gồm Plus cùng Doctor-assigned Program, review định kỳ, Priority Inbox, follow-up, tái khám và ưu đãi giá consultation theo Plan snapshot.
- `consultationLimitPerCycle` mặc định: Free `1`, Plus `3`, Care `6`; hệ thống đếm trực tiếp `consultationsUsed` và số còn lại.
- Scheduled/on-demand dùng chung consultation limit và reservation ledger idempotent. Quota AI là entitlement khác, dùng tổng input/output token và request cap, không dùng chung với consultation.
- Subscription không được thay đổi severity/ưu tiên lâm sàng; safety alert và quyền truy cập dữ liệu cơ bản không bị khóa khi hết hạn.
- Plan được version hóa `draft → published → retired`. Admin sửa chính sách kinh doanh trong database và hard ceiling hệ thống; Subscription giữ snapshot nên quyền lợi đã mua không đổi âm thầm.

```mermaid
stateDiagram-v2
    [*] --> created
    created --> pending: Tạo payment URL
    created --> cancelled: Cancel trước thanh toán
    pending --> cancelled: Cancel trước thanh toán
    pending --> paid: IPN hợp lệ
    pending --> expired: Hết hạn
    cancelled --> paid: Late valid IPN
    paid --> refund_pending: Tạo refund request
    refund_pending --> paid: Reject/fail có kết luận
    refund_pending --> refunded: Provider xác nhận thành công
```

- Return URL chỉ hiển thị trạng thái; IPN hợp lệ mới ghi nhận paid và tạo outbox event yêu cầu cấp quyền lợi.
- API P0: `POST /billing/payments/orders` (Patient, bắt buộc `Idempotency-Key`, server nhận `planId` nhưng tự chụp giá/quyền lợi và trả `paymentUrl`/`paymentQrDataUrl` khi order còn payable), `GET /billing/payments/orders` (Patient-only owner history, status/page/limit/sort allowlist, bounded snapshot projection), `GET /billing/payments/orders/:id` (chỉ owner; Return UI dùng để đọc trạng thái), `POST /billing/payments/orders/:id/cancel` (chỉ owner, chỉ unpaid) và public `GET /billing/payments/vnpay/ipn` theo callback contract của VNPAY. API không nhận amount, benefit, transaction reference hoặc trạng thái từ client.
- Khi provider feature flag tắt, hệ thống từ chối tạo order mới nhưng vẫn nhận IPN hợp lệ cho order đã tạo; điều này ngăn phát sinh giao dịch mới mà không bỏ sót tiền đã thu.
- Mỗi Patient chỉ có một đơn `created|pending` còn hạn. Cùng key và cùng `planId` trả lại đơn cũ. Key dùng lại với gói khác trả conflict.
- IPN thất bại hợp lệ trên đơn đang mở còn hạn chuyển đơn sang `failed`. IPN thành công hợp lệ đến sau vẫn được ghi nhận và IPN thất bại đến sau không ghi đè giao dịch thành công.
- Gói kỳ sau bắt đầu tại ngày đã xếp lịch. Request đọc quyền và worker dùng chung logic chuyển kỳ trước khi xét Free. Duplicate IPN không tạo grant thứ hai.
- Mỗi paid order tạo một Subscription grant có `sourceOrderId` unique.
- Worker cấp grant idempotent và reconciliation phục hồi trường hợp paid-without-grant. DA2 dùng state machine + Mongo transaction + transactional outbox, chưa dùng Saga framework.
- Cancel order chỉ dành cho `created|pending`; không gọi refund provider.
- Late valid IPN của order cancelled/expired vẫn phải ghi nhận, không bỏ qua tiền đã thu.
- Full refund MVP: patient request, admin approve/reject, worker gọi VNPAY, timeout chuyển `manual_review` để đối soát.
- Refund không xét theo một phần trăm sử dụng chung. Mỗi phiên bản Plan có `refundPolicy` riêng; policy được snapshot vào order và đánh giá theo từng quyền lợi trả phí như AI token, consultation đã tính lượt, Doctor review, báo cáo và nhiệm vụ Care trả phí.
- Khi tạo yêu cầu, hệ thống chụp mức sử dụng và tạm dừng hành động trả phí mới nhưng vẫn giữ dữ liệu, quyền Free và cảnh báo an toàn. Backend kiểm tra lại mức sử dụng ngay trước khi Admin duyệt để tránh race condition.
- Lỗi thu trùng/đã thu nhưng chưa cấp hoặc cấp sai quyền đi vào `review_required`. Admin có thể duyệt ngoại lệ với lý do và audit, nhưng không thể vượt số tiền đã thu hoặc tạo nhiều refund cho cùng order.
- Chỉ khi provider xác nhận refund thành công mới chuyển order `refunded` và cancel đúng subscription grant.
- Partial refund, chargeback, auto-approve và auto-refund do hủy consultation nằm ngoài DA2.

### 5.8 Notification, Outbox và worker

```text
MongoDB transaction
  -> business entity
  -> Notification
  -> OutboxEvent
  -> dispatcher
  -> BullMQ
  -> Socket.IO / FCM / Email / external job
```

- Outbox đảm bảo side effect không mất sau commit.
- BullMQ phục vụ reminder, expiration, no-show, notification retry, RAG ingestion và payment/refund reconciliation.
- Consumer phải idempotent vì delivery là at-least-once.

## 6. Kiến trúc hệ thống đích

```mermaid
flowchart LR
    WC[Web Client] --> API[NestJS Modular Monolith]
    WA[Web Admin] --> API
    M[React Native Expo] --> API
    WC <--> WS[Socket.IO]
    WA <--> WS
    M <--> WS
    WS --> API
    API --> MG[Mongoose]
    MG --> DB[(MongoDB Atlas)]
    API --> R[(Redis)]
    API --> O[OutboxEvents]
    O --> B[BullMQ Workers]
    B --> F[FCM / Email / VNPAY]
    API --> AI[Google GenAI + RAG]
    AI --> VS[Atlas Vector Search]
    API --> C[Cloudinary]
    WC <--> RTC[WebRTC + TURN]
    M <--> RTC
```

Backend sử dụng Modular Monolith, chia theo capability:

| Module                  | Dữ liệu sở hữu                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| authentication          | Users, OAuthAccounts, AuthSessions, UserDevices                                                                                                                     |
| practitioner-management | DoctorProfile embedded trong Users và verification policy                                                                                                           |
| consultations           | AvailabilitySlots, Consultations, ConsultationMessages, Reviews                                                                                                     |
| health-tracking         | HealthMetrics                                                                                                                                                       |
| chronic-care            | CarePrograms, CareRules, PatientCarePrograms, CareTasks, HealthEvaluations, CareAlerts, CareReports, CareSummaries, FamilyLinks, FamilyPermissions, FamilyReminders |
| care-directory          | MedicalFacilities, MedicalFacilityRevisions, MedicalSpecialties, DiseaseSpecialties, FacilityCommandReceipts                                                         |
| ai-advisory             | AiConversations, AiMessages, AiUsageDaily, AiDocuments, AiDocumentChunks, BlacklistKeywords                                                                         |
| billing                 | Plans, PaymentOrders, PaymentTransactions, Subscriptions, SubscriptionAddOns, ConsultationUsages, PaymentRefunds                                                    |
| notifications           | NotificationCampaigns, Notifications, UserDevices, OutboxEvents                                                                                                    |
| moderation              | ViolationReports                                                                                                                                                    |
| platform-audit          | AuditLogs dùng chung, phân biệt bằng `domain`                                                                                                                       |

Mongoose là ODM chính. Mỗi collection có một canonical model thuộc module sở hữu; module khác truy cập qua application facade/query port, không inject model trực tiếp.

## 7. Dữ liệu

DB v7 gồm 27 collections và vẫn là baseline đã triển khai trước migration. `docs/data-model.dbml` gồm 42 collections, trong đó có hai collection hạ tầng migration/lock, và đã được duyệt làm target schema DA2. V8 bổ sung Chronic Care, báo cáo xác định/AI summary, quyền lợi gói dịch vụ/lượt tư vấn, người thân đồng hành, tìm cơ sở y tế và một `AuditLogs` dùng chung. V8 có thể dùng làm nguồn vẽ ERD và triển khai model, nhưng chưa được xem là đã triển khai vật lý cho tới khi có migration, verifier và kiểm thử tương ứng.

Nguyên tắc:

- MongoDB là source of truth cho dữ liệu nghiệp vụ; Redis chỉ giữ cache, presence, quota, OTP và queue jobs.
- Dùng versioned migration files; không dùng `autoIndex`, `syncIndexes()` hoặc script rời làm deployment migration.
- Partial/sparse/TTL index, time-series options, validators và Atlas Search definition được tạo/verify qua migration.
- Timestamp lưu UTC; tiền VND lưu integer; secret/token/OTP plaintext không nằm trong database.
- Frontend chỉ nhận API DTO, không nhận raw Mongoose Document hoặc field nội bộ như hash, lock và gateway payload.

## 8. API và realtime contract

- REST prefix: `/api/v1`.
- OpenAPI là nguồn contract chuẩn giữa backend và frontend repository.
- Lỗi chuẩn: `code`, `message`, `details`, `correlationId`.
- Pagination chuẩn: `items`, `page`, `limit`, `total`, `hasNext`.
- Command có nguy cơ retry như booking, message, create order, cancel và refund dùng `Idempotency-Key` hoặc conditional transition.
- Socket event có version, ví dụ `consultation.v1.updated`, `message.v1.created`, `queue.v1.changed`, `notification.v1.created`.
- Frontend integration chi tiết theo từng page nằm trong `docs/integration-contract.md`.

## 9. Công nghệ

| Nhóm             | Công nghệ                                             | Vai trò                                                                |
| ---------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| Backend          | Node.js, TypeScript, NestJS                           | API, authorization, use case và worker bootstrap                       |
| Persistence      | MongoDB Atlas, Mongoose, MongoDB driver               | Business data, migration và feature MongoDB đặc thù                    |
| Cache/jobs       | Redis, BullMQ                                         | OTP, quota, presence, delayed/retry jobs; worker dùng trực tiếp BullMQ |
| Realtime         | Socket.IO, Redis Adapter, WebRTC, TURN                | Chat, notification, queue và call signaling/media                      |
| AI               | Google GenAI SDK, Atlas Vector Search                 | AI advisory, summary và RAG                                            |
| Files/push/email | Cloudinary, FCM, Nodemailer                           | Attachment, push notification và email                                 |
| Payment          | VNPAY Sandbox                                         | Payment, query/reconciliation và full-refund P1                        |
| Frontend         | React, Vite, TanStack Query, Zustand, Tailwind/Shadcn | Web Client và Web Admin                                                |
| Mobile           | React Native, Expo                                    | Patient/doctor critical flows                                          |
| Quality          | Jest, Supertest, k6, GitHub Actions                   | Unit, integration, E2E, load test và CI/CD                             |

## 10. Hiện trạng và chuyển đổi

| Baseline DA1 trước RF-0                            | Đích DA2                                                                                                                                                       |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session API cũ đã bị xóa ở RF-10B                  | `/consultations` với requestStatus và sessionStatus tách biệt                                                                                                  |
| Patient gửi thời gian tùy ý                        | Scheduled booking chỉ từ AvailabilitySlot                                                                                                                      |
| Chưa có check-in/queue atomic                      | `queuePriorityAt`, call-next và no-show policy                                                                                                                 |
| Chat compatibility theo `sessionId` đã bị xóa      | Message/room theo `consultationId`, event canonical                                                                                                            |
| User/Doctor/Admin models còn trùng                 | Một Users model với embedded role profiles                                                                                                                     |
| AI models/endpoints trùng                          | Một AI Conversation/Message model và capability services                                                                                                       |
| Presence trong process                             | Redis TTL/heartbeat và Socket.IO Redis Adapter                                                                                                                 |
| Notification side effect trực tiếp                 | Notification + transactional outbox + worker                                                                                                                   |
| Billing DA1 chưa có implementation                 | DA2 hiện đã có Plan lifecycle, AI quota, VNPAY Sandbox payment/IPN, cancel unpaid order, Subscription grant và reconciliation; refund vẫn P1                   |
| Health Metrics mới dừng ở ghi nhận/cảnh báo đơn lẻ | Care Program, monitoring adherence, rule evaluation, Care Alert và Doctor Priority Inbox                                                                       |
| Frontend/backend cùng monorepo                     | Backend monorepo chỉ giữ API/contract; frontend Patient/Doctor/Admin và Payment Return UI nằm ở repository riêng, ghép API sau bằng OpenAPI/realtime canonical |

Các API/page hiện tại và API/page đích được phân biệt rõ trong `docs/integration-contract.md`. Consumer chỉ dùng contract canonical; backend không còn Session compatibility endpoint/event.

## 11. Phạm vi theo deadline

### P0 phải hoàn thành

- Build/test/CI xanh.
- Identity/session security và doctor verification; OAuth là P1 feature-gated.
- AvailabilitySlot, scheduled/on-demand Consultation, check-in, queue và chat.
- Notification/outbox/worker.
- AI quota/RAG cốt lõi.
- Chronic Care cho tăng huyết áp và tiểu đường: Doctor-assigned enrollment/consent, monitoring tasks, rule engine, Care Alert, Priority Inbox, báo cáo 7/30 ngày và AI summary có fallback.
- Liên kết Care Alert với scheduled/on-demand consultation và follow-up.
- VNPAY Sandbox payment/subscription và cancel unpaid order.
- Patient xem Plan/Subscription/usage; báo cáo Care có export PDF/CSV được authorize.
- Web critical journeys và test race/idempotency.

### P1 có feature flag/cut-line

- Full refund có admin duyệt.
- Mobile patient/doctor critical flow, FCM.
- WebRTC foreground call.
- AI hỗ trợ moderation.
- Medication adherence sau khi hai chương trình P0 đạt gate.
- Người thân đồng hành với số liên kết theo `familyLinkLimit`, lời mời/xác nhận/thu hồi consent, nhắc bỏ lỡ nhiệm vụ và audit; không cần FamilyGroup trong DA2.
- Medical Facility Directory E3 core có thể chạy song song khi E2 còn chờ evidence vận hành/consumer; trước release phải review dependency E2. Google Maps/Places chỉ là external search chủ động, không tự động fallback. AI-assisted search triển khai sau E3.
- Product/operations metrics và dashboard KPI (`CC-OPS-001`) thực hiện hậu DA2; release regression, security/privacy, migration rehearsal và demo evidence vẫn thuộc P0 DA2.

### Ngoài phạm vi DA2

- Partial refund, chargeback và auto-refund.
- Admin mobile đầy đủ và CallKeep production-grade.
- AI chẩn đoán hoặc tự quyết định chế tài.
- AI tạo severity, kê/đổi thuốc hoặc thay thế phản ứng cấp cứu.
- IoT/Bluetooth medical device, chia sẻ dữ liệu sức khỏe chi tiết cho người thân và tích hợp nhà thuốc/bảo hiểm.
- Microservices, Kafka, Kubernetes và scale claim chưa được đo.

Full refund mặc định không thuộc committed scope. Chỉ nhận trước feature freeze khi payment/cancel/IPN/reconciliation P0 đã xanh và còn capacity đã xác nhận; nếu không, giữ `VNPAY_REFUND_ENABLED=false`.

## 12. Tiêu chí hoàn thành

- Business rule, API contract và migration không mâu thuẫn DB v8 đã duyệt; v7 chỉ còn là baseline đã triển khai trước migration, còn v8 là target canonical cho DA2.
- Backend build/typecheck/test xanh; Web Client/Web Admin chỉ được ghi xanh khi repository/owner và source consumer đã được xác nhận.
- Critical E2E cho auth, Care Program, monitoring, alert, Doctor Inbox, AI fallback, booking/queue/chat và feature P1 được bật.
- Race/idempotency tests pass cho slot, call-next và IPN; refund chỉ áp dụng nếu feature P1 được nhận.
- Database rỗng được tạo lại từ migration files và `database:verify` pass.
- Không log dữ liệu nhạy cảm; room/file/API đều authorize phía server.
- Demo không cần sửa tay database.
- README, OpenAPI, realtime events và `integration-contract.md` khớp release thực tế.
