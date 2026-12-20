# Cập nhật quyền và static checks 20/12/2026

Thông tin dưới đây thay thế trạng thái quyền/kiểm tra của lượt code-only trước. User đã cho phép static checks, commit/push và PR vào dev qua gate. Typecheck/lint/git diff --check: PASS ở cả hai repo (Backend 11 warnings/0 errors; Web 0 warnings). Đã sửa TS2554 tại support-cases-envelope.spec.ts bằng actor hợp lệ, không nới signature. Runtime tests chưa chạy local. Fetch mới: Backend origin/dev đi trước HEAD 4 commit, Web không lệch. Merge/release BLOCKED: migration 1798600000000 chưa có PG evidence và integration release được kiểm chứng trước preflight từ chối pending migration; merge dev sẽ tự deploy. Không sửa hoặc bỏ gate. Chuẩn bị commit/push và draft PR để review; trạng thái remote xem kết quả phiên làm việc.

# FixHome SM — Web code-only handoff

Nhánh hoang_sm_ux, base fbee7dd76b4e7e91a22da359bd541baef8102fb9, bản bàn giao là working-tree diff. Backend đồng bộ trên hoang_sm_r2. Không merge vào dev, không deploy, không commit/push.

Báo cáo đầy đủ theo F01–F08 và phạm vi ghi đè của người dùng: [HANDOFF Backend](../backend/HANDOFF.md). Bằng chứng từng yêu cầu: [evidence.jsonl](../backend/evidence.jsonl). Hợp đồng và rủi ro: [CONTEXT](docs/CONTEXT.md).

Đã sửa consent/closure UI, intake đổi kỹ thuật viên, Admin public closure, unread queue, chat lifecycle, event refresh và exact-case booking notification; follow-up không bị chặn bởi readOnly của đơn. Tái dùng component/card/chat/socket hiện có, không sửa Mobile hay chat booking. Migration tín hiệu Backend 1798600000000 chưa chạy.

TEST NOT RUN. Lint/typecheck/build/component/UAT/390px/keyboard/reconnect/native: NOT VERIFIED. Chỉ rà source và git diff --check (exit 0); vài diagnostics editor trống không chứng minh build. Test nguồn notifications/order-complaint/rebook-proposal-panel đã cập nhật, người dùng tự chạy. Chưa có SHA CI hoặc deployment cho diff này.
