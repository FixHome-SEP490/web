# Cập nhật CI xanh 20/12/2026 23:45 (UTC+7)

Mục này thay các dòng "TEST NOT RUN" bên dưới. Kết quả Web chạy local trên nhánh hoang_sm_ux (base dev fbee7dd, gồm dc7bfba), không bật Docker:
- npm run lint: PASS (0 warning). npm run typecheck: PASS. npm run build: PASS.
- npm test: 290/290 file, 3081 pass / 0 fail / 0 skip, 0 unhandled error.

Nguyên nhân CI đỏ (PR #348) và cách sửa:
- BookingDetailPage.vue:23 đọc route.query.supportCaseId khi test mock route không có query → đọc an toàn route?.query?.supportCaseId.
- Hai test giữ hợp đồng cũ, đã cập nhật theo FINAL 19/12: technician_replacement nay mở được từ đơn (BE hoang_sm_r2); nhãn hàng đợi "Tạm giữ bước hoàn tất" (FINAL §03).
- Hai mock api/client thiếu getHttpStatus (OrderComplaintPanel dùng trong catch) gây 8 unhandled rejection → mock dạng importOriginal.
Không skip, không xóa, không nới test.

Rà F01/F03/F05–F08 (mục 07): không phát hiện P0/P1 mới ở Web. Nút CLOSE_FOR_REBOOK cũ chỉ hiện khi server cho phép; "Xem đơn mới" chỉ hiện khi server trả rebookServiceOrderId; chat khóa theo case+kênh, bỏ response trễ, đánh dấu đã đọc theo từng kênh; tiếp nối theo canFollowUp; nextAction lạ đọc thành "Chỉ xem"; refresh ca có fallback reconnect/focus/online/visibility khi thiếu event realtime.
Tương thích: Web cần BE hoang_sm_r2. Trên BE dev hiện tại, mở ca technician_replacement từ đơn sẽ bị 400 và nút CLOSE_FOR_REBOOK có thể còn hiện trước consent (do server cũ cho phép). Các trường unreadMessageCount/canCloseAfterAdmin là tùy chọn. UAT ba vai, 390px, keyboard: NOT VERIFIED.

# Cập nhật quyền và static checks 20/12/2026

Thông tin dưới đây thay thế trạng thái quyền/kiểm tra của lượt code-only trước. User đã cho phép static checks, commit/push và PR vào dev qua gate. Typecheck/lint/git diff --check: PASS ở cả hai repo (Backend 11 warnings/0 errors; Web 0 warnings). Đã sửa TS2554 tại support-cases-envelope.spec.ts bằng actor hợp lệ, không nới signature. Runtime tests chưa chạy local. Fetch mới: Backend origin/dev đi trước HEAD 4 commit, Web không lệch. Merge/release BLOCKED: migration 1798600000000 chưa có PG evidence và integration release được kiểm chứng trước preflight từ chối pending migration; merge dev sẽ tự deploy. Không sửa hoặc bỏ gate. Chuẩn bị commit/push và draft PR để review; trạng thái remote xem kết quả phiên làm việc.

# FixHome SM — Web code-only handoff

Nhánh hoang_sm_ux, base fbee7dd76b4e7e91a22da359bd541baef8102fb9, bản bàn giao là working-tree diff. Backend đồng bộ trên hoang_sm_r2. Không merge vào dev, không deploy, không commit/push.

Báo cáo đầy đủ theo F01–F08 và phạm vi ghi đè của người dùng: [HANDOFF Backend](../backend/HANDOFF.md). Bằng chứng từng yêu cầu: [evidence.jsonl](../backend/evidence.jsonl). Hợp đồng và rủi ro: [CONTEXT](docs/CONTEXT.md).

Đã sửa consent/closure UI, intake đổi kỹ thuật viên, Admin public closure, unread queue, chat lifecycle, event refresh và exact-case booking notification; follow-up không bị chặn bởi readOnly của đơn. Tái dùng component/card/chat/socket hiện có, không sửa Mobile hay chat booking. Migration tín hiệu Backend 1798600000000 chưa chạy.

TEST NOT RUN. Lint/typecheck/build/component/UAT/390px/keyboard/reconnect/native: NOT VERIFIED. Chỉ rà source và git diff --check (exit 0); vài diagnostics editor trống không chứng minh build. Test nguồn notifications/order-complaint/rebook-proposal-panel đã cập nhật, người dùng tự chạy. Chưa có SHA CI hoặc deployment cho diff này.
