# Iso Draw Studio 1.39.2 — File cũ còn sót không còn làm hỏng build

**Lỗi:** giải nén bản mới đè lên thư mục cũ chỉ thay các file trùng tên. File chỉ có ở bản cũ vẫn nằm lại, ví dụ `src/state/aiBridge.ts` và `src/ui/AiAssistants.tsx` từ một bản khác. Bước kiểm tra kiểu đọc mọi file trong `src/`, nên `npm run build` và `docker compose build` dừng vì lỗi TypeScript ở những file không ai dùng.

**Sửa, tích hợp sẵn vào build (không cần chạy lệnh tay):**

1. **Chỉ kiểm tra file thật sự được dùng.**
   - App: kiểm tra từ điểm vào (`src/main.tsx` và layout worker) theo chuỗi import, giống cách Vite đóng gói. Khi không có file thừa, vẫn là đúng 223 file như trước.
   - Server: biên dịch từ `src/main.ts` và `src/migrate.ts` (file mới `server/tsconfig.build.json`), vẫn đúng 53 file như trước.
   - File thừa không ai import thì bỏ qua, không còn làm hỏng build.
2. **Tự cảnh báo trước mỗi lần build**, kể cả trong Docker.
   - Mỗi bản phát hành có `release-files.txt` liệt kê các file của bản đó.
   - `scripts/check-stale.mjs` tự chạy trước `npm run build` và in danh sách file trong `src/`, `server/src/`, `server/migrations/`, `mcp/` không thuộc bản này.
   - Migration lạ được nhắc riêng, vì server **sẽ chạy** chúng khi khởi động.
   - Bước này không bao giờ làm build thất bại, cũng không tự xoá hay dời file.
3. **Dọn khi muốn:**
   ```
   node scripts/check-stale.mjs --move
   ```
   Lệnh này dời (không xoá) các file thừa sang `../<tên-thư-mục>-leftovers/<ngày-giờ>/`, giữ nguyên đường dẫn, để lấy lại được nếu đó là file bạn còn cần.

`npm run typecheck` và trình soạn thảo vẫn kiểm tra toàn bộ file như trước.
