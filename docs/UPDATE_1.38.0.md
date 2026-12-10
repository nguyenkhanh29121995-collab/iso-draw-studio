# Iso Draw Studio 1.38.0 — Xem Claude Desktop vẽ sơ đồ theo thời gian thực (MCP)

Có thay đổi ở server:
- Migration `020_mcp.sql` (tự chạy khi server khởi động).
- Công tắc tính năng mới **Claude Desktop (MCP)** (`ai.mcp`), bật sẵn.
- Cập nhật server và client cùng lúc.

Thư mục mới `mcp/` là MCP server mà Claude Desktop chạy trên máy người dùng. Hướng dẫn chi tiết: `mcp/README.md`.

## 1. Kết nối Claude Desktop

1. Cài thư viện một lần:
   ```sh
   cd iso-draw-studio/mcp
   npm install --omit=dev
   ```
2. Trong Iso Draw Studio: bấm chip **AI** trên thanh trên cùng → **Kết nối Claude Desktop…** → **Token mới**. Sao chép token `imcp_…` ngay, vì token chỉ hiện một lần.
3. Trong Claude Desktop: **Settings → Developer → Edit config**, dán đoạn cấu hình mà bảng đã điền sẵn địa chỉ server và token:
   ```json
   {
     "mcpServers": {
       "isodraw": {
         "command": "node",
         "args": ["/đường/dẫn/đầy/đủ/iso-draw-studio/mcp/index.mjs"],
         "env": { "ISODRAW_URL": "https://draw.example.com", "ISODRAW_TOKEN": "imcp_…" }
       }
     }
   }
   ```
4. Khởi động lại Claude Desktop. Mở dự án trên trình duyệt (để bảng Hoạt động AI mở), rồi nhờ Claude, ví dụ: *"Trong Iso Draw, vẽ kiến trúc web shop cho dự án Cửa hàng online: người dùng, CDN, web app, API, Postgres, Redis, nối với nhau rồi sắp xếp trái → phải."*

Cần Node.js 20.3 trở lên trên máy chạy Claude Desktop.

**Token:**
- Token hoạt động với đúng quyền của bạn.
- Dự án chỉ xem, trang bị khoá, hoặc hình bị admin chặn thì Claude không sửa được.
- Thu hồi token ở cùng chỗ tạo.

**15 công cụ:**
- Đọc: list_projects, get_project, get_page, find_blocks, list_shape_types, get_activity.
- Ghi: add_page, add_blocks, update_blocks, move_blocks, delete_blocks, add_connectors, update_connectors, delete_connectors, auto_layout.
- Khối Claude tạo có mặc định giống hệt khối tạo trong editor (test đã kiểm cả 1.051 hình).

## 2. Thấy ngay trên canvas

- Claude sửa thẳng vào tài liệu cộng tác đang mở, nên mọi người đang xem sơ đồ thấy khối và mũi tên hiện ra ngay, không cần tải lại.
- Con trỏ "Claude Desktop" kèm việc đang làm, vòng sáng quanh khối đang xử lý, hiệu ứng nhấp nháy nhẹ chỗ vừa đổi.
- **Theo dõi AI:** tự chuyển khung nhìn và trang tới chỗ Claude đang làm.
- **Hiệu ứng:** tắt được con trỏ và hiệu ứng nếu thấy rối mắt.

## 3. Bảng Hoạt động AI

- Trạng thái kết nối: "Đã kết nối" khi Claude Desktop đang chạy MCP server.
- Phiên làm việc và thời gian bắt đầu.
- Lệnh đang chạy.
- Dòng thời gian mọi lệnh, với trạng thái: đang chạy, chờ bạn, xong, cảnh báo, lỗi, đã dừng, bị từ chối. Mỗi dòng có thời gian chạy.
- Bấm vào một dòng để xem đầu vào và kết quả.
- Giá trị bí mật (token, password, secret, cookie…) được che, giá trị dài bị cắt.
- Lịch sử giữ 30 ngày.

Bảng chỉ hiện những gì đi qua MCP. Quá trình suy luận của Claude không đi qua MCP nên không hiển thị. Không có dữ liệu giả.

## 4. Bạn vẫn là người quyết định

- **Xin phép:** xoá hơn 5 khối hoặc mũi tên một lần thì Claude phải chờ bạn bấm **Cho phép** hoặc **Từ chối**. Quá 2 phút không trả lời thì coi như từ chối.
- **Dừng / Tiếp tục:** sau khi Dừng, mọi lệnh đều bị từ chối và Claude được dặn hỏi bạn trước khi làm tiếp.
- **Hoàn tác / Làm lại** từng lệnh. Chỗ nào người khác đã sửa sau đó thì giữ nguyên, và dòng đó báo rõ.
- **Thử lại** lệnh lỗi, **Phát lại** lệnh đã xong. Mỗi lần chạy lại là một dòng mới.
- **Quay về trước phiên:** đưa dự án về đúng như trước khi phiên này sửa lần đầu.
  - Bản phiên bản được lưu ngay trước lần sửa đầu tiên.
  - Trạng thái hiện tại cũng được lưu trước khi quay về, nên vẫn khôi phục được từ lịch sử phiên bản.
- **Xung đột:** khối mà người khác đang chọn thì Claude không sửa và được báo chờ hoặc hỏi lại.

## 5. Kiến trúc sự kiện

- Không polling.
- Mỗi lệnh có mã phiên, mã hành động và số thứ tự tăng dần.
- Lúc bắt đầu và kết thúc được đẩy qua WebSocket presence sẵn có:
  - gom mỗi 40 ms cho từng kết nối;
  - chuyển giữa các server qua bus sẵn có.
- Khi mất kết nối rồi nối lại, bảng chỉ tải những lệnh sau số thứ tự cuối cùng nó đã có.

## 6. Hiệu năng (đo bằng client MCP thật)

| Chỉ số | Kết quả |
|---|---|
| 300 lệnh liên tiếp tới trình duyệt | khoảng 1 giây (3 ms mỗi lệnh), nhận đủ 300 |
| Số dòng bảng vẽ ra | 80 (bấm để xem thêm; giữ 600 lệnh gần nhất) |
| Long task dài nhất khi mở bảng / đóng bảng | như nhau, 130–180 ms |

Phần 130–180 ms là do vẽ khối di chuyển bằng WebGL phần mềm của máy test, không phải do bảng.

## 7. Sửa thêm

- Nút "Hiển thị" trong thẻ xin phép từng nằm ở góc trên bên trái trang. Lý do: nó dùng tên class trùng với bóng kéo thả. Đã sửa.
- "Thử lại" một lệnh vẫn lỗi giờ trả kết quả bình thường. Lỗi hiện ở dòng mới, không còn báo lỗi HTTP.
- "Quay về trước phiên" không còn gắn nhãn "đã hoàn tác" cho các lệnh đã bị từ chối hoặc huỷ.

## 8. Kiểm thử

- Server (`server/test/mcp.test.ts`, trên bộ nhớ và PostgreSQL):
  - sửa trực tiếp mà tab khác thấy ngay;
  - đúng thứ tự;
  - hoàn tác có mục đã bị người khác sửa;
  - xin phép, dừng, thử lại và phát lại;
  - tải bù theo số thứ tự;
  - che bí mật, phân quyền, quay về trước phiên, token bị thu hồi.
- `tests/core/mcp-node-factory.test.ts`: mặc định của 1.051 hình.
- `e2e/mcp-live.spec.ts`: client MCP thật chạy qua stdio với editor.
  - Khối và mũi tên hiện trực tiếp.
  - Từ chối xoá, hoàn tác, dừng rồi tiếp tục.
  - 300 lệnh liên tiếp, rồi quay về trước phiên.
  - Chạy khi có `ISODRAW_COLLAB_E2E=1` và backend ở cổng 8787.
