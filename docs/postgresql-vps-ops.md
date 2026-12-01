# PostgreSQL VPS — vận hành qua comment Issue #131
Ngày 01/12/2026. Theo yêu cầu Owner: bổ sung deploy và đọc DB qua comment để xử lý lỗi sau cutover.

**Trạng thái: draft — đã có mã workflow rehearsal và Worker riêng, chưa được merge/kích hoạt, chưa chạy SQL, chưa deploy.**
Issue điều khiển: https://github.com/meyecarpenter23842/fbmn/issues/131 .
CEO tiếp tục Issue #72; giữ nguyên các lệnh deploy PR hiện có. Không sử dụng branch/PR #130 Turso.

## Hạ tầng đã xác minh
- VPS PostgreSQL 18.7, database thử nghiệm fbmn_rehearsal. Backup/restore 84 bảng; lệch Audit và hai bảng mail CEO do production phát sinh sau snapshot.
- Tunnel fbmn-oracle-postgresql healthy; Workers VPC fbmn-postgresql-rehearsal; Hyperdrive Admin thử nghiệm 424c1a1470184416821817fc74d742f7, cache off, soft limit 5. Không dùng role Admin này cho diagnostic.
- PostgreSQL localhost, SSL on. VPC cert verification tạm disabled; phải hoàn thiện trust chain trước production.
- Neon Auth giữ nguyên. 4 function cần tách phụ thuộc neon_auth.user: fbmn_admin.user01_list_staff, fbmn_admin.user01_save_staff, futurebook.activate_staging_customer_request, futurebook.approve_staging_customer_request.

## Hợp đồng lệnh
Chính xác một dòng, không nhận SQL/shell tự do. `/db rehearsal health`, `/db rehearsal schema`, `/db rehearsal counts`, `/db rehearsal activity`, `/db rehearsal session` chỉ đọc bản rehearsal. Lệnh `/db health` (tương tự schema/counts/activity/session) dành riêng production sau cutover, tuyệt đối không tự fallback sang rehearsal hoặc Neon.
- Health: role/database đúng, version và thời gian đáp ứng.
- Schema: số bảng/view/sequence; bổ sung kiểm tra FK và diff ACL trước nghiệm thu.
- Counts: aggregate số dòng theo 5 schema, không lấy bản ghi.
- Activity: tổng kết nối/khóa chờ/transaction/deadlock, không in pg_stat_activity.query.
- Session: tổng audit allowed/denied, thời điểm thành công cuối, không in JWT/email/subject.
- Deploy: `/deploy website production` giữ stage-only hiện hành, `/deploy admin production`, `/deploy admin worker staging`, `/deploy public worker staging`. Hai Worker tên staging thực tế đang phục vụ production; mọi lệnh này phải áp dụng cổng release production.
- Theo yêu cầu Owner 01/12/2026: không khóa lệnh vào username/ID tài khoản cố định. Mọi tài khoản GitHub đang có quyền Write, Maintain hoặc Admin trên repo phát triển đều được dùng lệnh đọc DB và deploy của Issue #131; kiểm tra quyền hiệu lực trực tiếp qua GitHub API, đối chiếu identity của comment, từ chối nếu mất quyền hoặc API lỗi. Không cấp thêm quyền repo tự động. CEO Issue #72 và workflow cũ chưa thay đổi.

## Implementation gates
1. scripts/authorize-ops-comment.mjs: parser allowlist, repo, issue và kiểm tra quyền hiệu lực của actor qua REST collaborators/permission (admin/write; maintain ánh xạ write); không hardcode actor ID, không tin author_association. Không phải gate release đầy đủ.
2. backend/admin-api/ops-db-probe.mjs và backend/postgresql/rehearsal-ops-readonly.sql: fixed query, read-only transaction, exact role/DB; SQL chỉ rehearsal, chưa chạy. Kiểm tra effective grants, PUBLIC grants và SECURITY DEFINER trước khi bật LOGIN. Không cấp SELECT bảng nghiệp vụ hay pg_read_all_stats. Dùng Hyperdrive riêng, giới hạn nhỏ, TLS xác minh.
3. Tạo probe Worker riêng có auth service token, endpoint cố định, rate limit, response/schema whitelist và timeout; không log secrets/raw query. GitHub Actions trên trusted main gọi endpoint qua environment riêng và secret, không truyền SQL. Chỉ trả tổng hợp đã lọc ở Actions summary và comment link. Production probe chỉ sau migration được Owner duyệt.
4. Nối Issue #131 vào các deploy workflow hiện có. Tách authorization actor theo quyền repo khỏi các kiểm tra release hiện hành, không giả mạo requester thành Owner hay lách gate cũ; kiểm tra lại quyền trước khi dùng release secrets. Xác minh actor, exact main SHA, latest reviewed merged PR, PR CI/main CI phù hợp, Codex sạch, tree của hai repo main trùng live trước deploy; nếu upstream không đọc được phải dừng hoặc dùng cơ chế bằng chứng đồng bộ đã được Owner duyệt. Không thay deploy PR cũ, không deploy từ comment PR source chưa review, không dùng tên staging để lách production approval. Không tự chạy migration.
5. CI/unit test negative cases, review Codex, smoke test comment thật rehearsal, kiểm thử quyền và khôi phục. Sau sync local/upstream mới cho phép deployment. Backup R2 mã hóa + restore test, final write freeze/delta verification và rollback trước cutover.

## Không được đánh dấu xong trước khi
- Worker/Hyperdrive read thực tế từ GitHub Actions, SQL injection/authorization negative tests, kiểm tra live permission với nhiều tài khoản write-level và một tài khoản chỉ đọc, kết quả không rò rỉ dữ liệu.
- Gate release qua CI, review, sync, thử đúng mục tiêu, SHA/deployment ID. Production approval riêng.

## Cấu hình Actions rehearsal (sau khi provision)
- GitHub Environment `fbmn-db-rehearsal` tại repo phụ: secret `FBMN_DB_OPS_TOKEN` (32 bytes ngẫu nhiên dạng 64 ký tự hex; giá trị giống Worker secret, không paste chat/issue) và variable `FBMN_DB_OPS_URL` (origin HTTPS chính xác của Worker `fbmn-db-ops-rehearsal.<account-subdomain>.workers.dev`). Chưa tạo URL hoặc token thật.
- Worker config hiện compile-only, workers.dev và preview URL tắt, chưa có binding DB. Phải provision dedicated read-only role, Hyperdrive riêng có cache off và TLS xác minh, sau đó cấu hình binding OPS_HYPERDRIVE, Worker secret và bật endpoint khi có approval riêng. Không dùng Admin Hyperdrive.
- Workflow chỉ nhận năm lệnh rehearsal, repo phụ Issue #131, kiểm tra live collaborator permission và trusted main SHA trước đọc. Không chạy lệnh production hoặc deploy trong workflow này. Chỉ link Actions summary, báo PASS/FAIL; report giới hạn trường aggregate, không raw rows.
- CI build riêng bằng dry-run; chưa xác minh thực tế GitHub token permission endpoint, Worker, DB hoặc nhận comment. Nếu API trả 403/404, dừng; không tự fallback sang author_association.

## Deploy qua Issue #131 — code, chưa kích hoạt
- Workflow `.github/workflows/ops-deploy-comment.yml` dùng các target, dự án, phiên bản CLI và chuỗi build/deploy hiện hữu; workflow PR cũ và CEO #72 không đổi. Website chỉ stage production, Admin stage rồi promote; hai Worker dùng target đang chạy hiện tại. Không chạy migration và không tự đổi DB binding.
- Mỗi release bắt buộc có comment chưa chỉnh sửa của collaborator write-level, exact dev/main SHA, PR merge cùng repo, CI PR/main xanh, Codex sạch đúng SHA, live upstream tree trùng; kiểm tra lại trước mỗi deploy/promote. Không giả mạo Owner. Các release dùng production Environment và cùng concurrency group với workflow cũ.
- Mặc định từ chối release cho đến khi Owner chấp nhận kết quả migration và đặt repository variable `FBMN_OPS_RELEASE_ENABLED=true`. Nếu GitHub token mặc định không đọc được repo chính, cần secret `FBMN_UPSTREAM_READ_TOKEN` có quyền Contents: Read duy nhất trên repo chính; nếu không xác minh live được thì dừng. Chỉ cấu hình sau khi review và nghiệm thu, không gửi token vào chat.
- CI unit tests kiểm tra gate; chưa thử event/deploy thật, chưa xác minh quyền secret và API upstream từ Actions.

## Auth bridge candidate — preserve existing SQL authorization checks
Live Neon inventory 01/12/2026 confirmed 4 dependent functions and exact metadata types (id uuid, name/email text, emailVerified bool). The two staff functions are SECURITY DEFINER owned by neondb_owner; the two customer request functions are invoker-owned and executable only by that role. Source owner has grant option on all four required columns; no PUBLIC table-data grants or PUBLIC routine execute in the six inspected schemas. The dedicated reader role did not exist at inspection.
- New design candidate: PostgreSQL postgres_fdw from VPS to Neon direct host using TLS verify-full. No authentication/account/session/password data copied. A narrow Neon role reads only four identity columns live; VPS foreign table matches the existing qualified name, so existing permission/role/approval functions stay unchanged. This is a proposed compatibility bridge and must be approved and tested before changing live Auth connectivity.
- Draft files: backend/postgresql/neon-auth-reader.prepare.sql (NOLOGIN, source production approval separately); rehearsal-neon-auth-bridge.sql (local FDW/schema/server only); verify-rehearsal-neon-auth.sql (aggregate-only check after private mapping). No password in Git. Provision LOGIN and user mapping separately after ACL checks; only neondb_owner mapping, not PUBLIC. PostgreSQL docs https://www.postgresql.org/docs/18/postgres-fdw.html .
- Verify direct reader can read precisely four columns and cannot read other columns/tables or execute application routines; no SQL change to Neon Auth tables. Rehearsal: inspect actual permission grants, test list staff with Owner, rejection for no permission, staff create/update rollback with known test identity and revision, both staging customer approval paths, unavailable Neon fail-closed, and latency within Admin Worker timeout. No SQL migration executed in this PR.
- CEO still has direct pg pool in apps/ceo/gateway/lib/ceo-push-db.ts (hostname .neon.tech guard), so rebinding Admin/Public Hyperdrive alone is NOT a complete cutover. Need fixed server-side CEO operations over Worker/Hyperdrive and transaction-preserving implementation, or a separately reviewed private transport; no public PostgreSQL port or generic raw-SQL API. Inventory routes and add tests before cutover.

## Encrypted R2 rehearsal backup
Draft local backup script/systemd unit/timer and restoration checklist under backend/postgresql/backup/ . Encrypt directly with age public recipient, upload only ciphertext, verify by read-back SHA256. No credentials or age private key committed. Installation, one live rehearsal upload, restore and daily scheduling still pending. See backend/postgresql/backup/README.md.

## Codex P2 fixes — 01/12/2026
- DB reads and releases re-fetch the open Issue and original comment ID from live GitHub before using protected credentials, verify identity/body/issue and exact original timestamps; edited/deleted comments fail closed. Release also repeats this check after CI/upstream verification.
- Both OPS workflows and their authorization scripts reject all GitHub reruns (GITHUB_RUN_ATTEMPT must be 1); retry by posting a fresh command, not rerunning a completed or failed job. This also applies to rechecks in the same first attempt.
- Auth reader preflight checks ALL non-system schemas, including public and future schemas, for relation/column grants, sequences, callable routines and persistent CREATE privileges. Read-only catalog scan on source Neon on 01/12/2026 found no PUBLIC data/sequence grants, PUBLIC schema CREATE, or PUBLIC callable routines across all currently visible non-system schemas. The actual role creation/ACL checks are still pending approved SQL execution; future grants must be independently audited. No source privilege was changed.

## CEO database transport — rehearsal vertical slice (code only)
- Audited ten existing CEO Gateway SQL call sites. Added 49 fixed named operations (Ads/OAuth, Search Console, mail index/webhook, read receipts, alerts and Push); Worker never receives SQL text. Source SQL remains in existing routes; only the server adapter selects the named operation. The two Ads connection SELECT * statements are narrowed to existing decoded columns in Worker output. Legacy direct Neon remains the default; no automatic fallback.
- `FBMN_CEO_DB_TRANSPORT=hyperdrive-rehearsal` requires separate preview/development Gateway, isolated Admin rehearsal origin, `FBMN_CEO_DB_OPS_URL` and dedicated `FBMN_CEO_DB_OPS_TOKEN`. Refuse production Vercel environment and known live push, webhook and OAuth mutation credentials. Never configure this mode on production or call external providers during DB rehearsal. The compile-only Worker checks exact database fbmn_rehearsal and role fbmn_ceo_push_login before each fixed query, keeps each statement in a bounded transaction, projects only expected columns, denies unreviewed SQL/transaction control and returns no driver errors. Separate Hyperdrive with reviewed ACL and TLS still required.
- Existing `withAdsApprovalLock` is not called by the current approval route; the live one-use approval claim is the atomic INSERT. Arbitrary cross-RPC transactions and advisory locks are intentionally unsupported; any new caller must introduce a named atomic operation. Source audit and tests reject new unaccounted query call sites. No production cutover switch implemented; test real transport and concurrency/latency before adding one.
- Live source role inventory: 13 table-level grants (12 private CEO tables and fbmn_admin.principal_permissions) plus SELECT-only columns on principals, chat_conversations, chat_turns, contact_requests and outsourcing_requests. Preserve exact grants; do not grant full business schema access. The VPS role is still NOLOGIN until separate verified ACL/password provisioning. No source SQL writes or Worker deployment performed.
