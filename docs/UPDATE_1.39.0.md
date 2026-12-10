# Iso Draw Studio 1.39.0 — Đổi ngôn ngữ không tải lại, MCP gọn hơn, sửa lỗi giao diện

Không có migration. Có thay đổi ở client và ở thư mục `mcp/`. Máy nào chạy Claude Desktop cần chép đè thư mục `mcp/` mới (danh sách công cụ đã đổi), rồi khởi động lại Claude Desktop.

## 1. Đổi ngôn ngữ không cần tải lại trang

- Cài đặt → Ngôn ngữ: giao diện đổi ngay tại chỗ.
- Giữ nguyên sơ đồ, camera, vùng chọn, các panel và hộp thoại đang mở.
- Lần đầu mất khoảng 1 giây (tải bộ chữ tiếng Việt). Những lần sau đổi tức thì.
- Đổi ngôn ngữ từ thiết bị khác (đồng bộ tài khoản) cũng áp dụng tại chỗ.

**Sửa thêm:** tên hình trong thư viện bên trái trước đây luôn hiện tiếng Anh ("Cloud", "Server"…). Giờ tên hình theo ngôn ngữ đang chọn ("Đám mây", "Máy chủ"…). Ô tìm kiếm vẫn nhận cả hai thứ tiếng.

## 2. MCP (Claude Desktop) gọn và nhanh hơn

Đã đo trên server: mỗi lệnh ghi trên trang 1.000 khối mất khoảng 6 ms. Chỗ chậm mà bạn cảm nhận là số lượt Claude gọi qua lại và lượng dữ liệu Claude phải đọc. Bản này giảm cả hai.

**Công cụ mới `edit_diagram`:** gộp các thao tác sau vào **một** lệnh:
- thêm khối (đặt `ref`);
- nối khối (dùng `ref` hoặc id);
- sửa, di chuyển khối;
- sửa, xoá đường nối và xoá khối;
- tự sắp xếp bố cục.

Kết quả:
- Claude dựng cả sơ đồ trong 1 lượt gọi thay vì 3–5 lượt.
- Bảng Hoạt động AI hiện **1 dòng**, ví dụ "Sửa sơ đồ: thêm 6 khối, nối 5 cặp khối, sắp xếp".
- Bấm **Hoàn tác** một lần là gỡ toàn bộ thao tác đó.
- Hoặc làm hết, hoặc không làm gì: có một phần lỗi thì sơ đồ không bị đổi.
- Xoá hơn 5 mục vẫn phải chờ bạn cho phép. Khối người khác đang chọn vẫn được giữ nguyên.

**`get_page` gọn hơn:**
- Trả dạng bảng: tên cột một lần, mỗi khối một dòng.
- Mỗi lần tối đa 300 khối, có `next` để đọc tiếp.
- Trang 1.000 khối trước đây trả 165 KB trong một lần (khoảng 45.000 token trong ngữ cảnh của Claude). Giờ lần đầu chỉ 41 KB, mỗi khối nhỏ hơn khoảng 35%.
- Kết quả không còn là JSON thụt lề.

**Hướng dẫn cho Claude** (gửi kèm MCP server):
- nên dùng `edit_diagram`;
- khi bị Dừng hoặc bị Từ chối thì phải dừng lại hỏi bạn.

## 3. Sửa lỗi giao diện

Tôi viết một bộ quét tự động, chạy trên:
- 4 cỡ màn hình: desktop, laptop, tablet, điện thoại;
- 2 ngôn ngữ và 2 giao diện sáng/tối;
- khoảng 30 bề mặt: các hộp thoại, mọi tab Inspector, Layer, mô phỏng, timeline, bảng lệnh.

Bộ quét tìm chữ bị cắt, nút nằm ngoài màn hình và nút bị đè lên nhau. Các lỗi tìm được đã sửa:

| Lỗi | Ở đâu | Sửa |
|---|---|---|
| Tab "Comments" bị nút dock che mất một nửa | Thư viện bên trái, tiếng Anh, desktop | Thu gọn khoảng đệm tab và tiêu đề; vừa ở mọi bề rộng |
| Trục thời gian chỉ rộng ~18px, nhãn 0s/2s/4s/6s chồng lên nhau | Timeline trên tablet, điện thoại | Cột tên track và cột "tổng" co lại nhường chỗ cho trục |
| Mở Timeline hoặc Mô phỏng khi đang mở Khối/Layer/Định dạng thì bị che, tưởng như không mở | Điện thoại | Mở Timeline hoặc Mô phỏng sẽ tự đóng sheet đang mở |

## 4. Khởi động nhanh hơn

- **Bộ 500 icon đặc** (411 KB) tải ngay sau khi trang hiện lên, không tải cùng lúc với trang nữa.
  - Icon trong sơ đồ hiện ngay khi tải xong.
  - Xuất file và bảng chọn icon vẫn chờ đủ icon như trước.
- **Bỏ 2 lần đọc bố cục** trong lần vẽ đầu tiên, vì mỗi lần như vậy bắt trình duyệt dàn trang cả trang giữa chừng:
  - khôi phục vị trí cuộn của thư viện khi không có gì để khôi phục;
  - đo các tab Inspector (ResizeObserver đã đo sau khi dàn trang).
- **Kết quả:**
  - JS phải tải trước lần vẽ đầu: 2,25 MB → 1,84 MB.
  - Khi giả lập CPU chậm 4 lần, nhãn đầu tiên hiện sau khoảng 2,35 giây, trước là khoảng 2,5 giây.

## 5. Kiểm thử

- `server/test/mcp-edit.test.ts` (mới):
  - `edit_diagram` với ref;
  - hoàn tác/làm lại toàn bộ một lần;
  - xoá kèm đường nối;
  - có lỗi thì không đổi gì;
  - bảng và phân trang của `get_page`.
- `e2e/mcp-live.spec.ts`: thêm `edit_diagram` qua client MCP thật (1 dòng, 1 lần Hoàn tác) và `get_page` dạng bảng.
- `e2e/i18n.spec.ts`: đổi Anh ⇄ Việt không tải lại trang, giữ trạng thái, tên hình trong thư viện đổi theo.
