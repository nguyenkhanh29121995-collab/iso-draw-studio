# Iso Draw Studio 1.37.4

## 1. Label không còn nhảy khi zoom

**Nguyên nhân** (đúng như bạn nhận định: kích thước label đổi đột ngột):
- Khi zoom xa hơn 45%, chữ phụ và badge thường bị xoá hẳn khỏi bố cục (`display: none`).
- Label thẻ co lại khoảng 20px chỉ trong một khung hình.
- Label căn theo tâm điểm neo, nên tiêu đề nhảy theo.
- Ở 2D, tiêu đề còn có thể đổi bên. Ví dụ tiêu đề "Relational DB" nhảy 60px.

**Cách sửa:** chữ phụ và badge giờ mờ dần nhưng vẫn giữ chỗ, nên kích thước label không đổi.

**Kết quả** (đo khi zoom vào/ra liên tục trên mẫu Architecture):
- Số lần label đổi kích thước: từ 25 xuống 0.
- Số lần label đổi chỗ: từ 2 xuống 0.

## 2. Ctrl/⌘+click để chọn, Alt/⌥+click để mở sơ đồ con

**Trước đây** Ctrl/⌘+click làm hai việc khác nhau:
- Trên khối có liên kết (sơ đồ con, web, mail): mở liên kết.
- Trên các khối khác: chọn hoặc bỏ chọn khối.

Vì vậy không thể chọn nhiều khi trong vùng chọn có khối có sơ đồ con.

**Bây giờ:**
- **Ctrl/⌘ + click:** luôn chọn hoặc bỏ chọn, với mọi khối.
- **Alt/⌥ + click:** mở liên kết hoặc sơ đồ con.
- Liên kết chỉ mở khi thả chuột mà không kéo. Vì vậy Alt+kéo ở 3D vẫn xoay camera, kể cả khi nhấn trúng chấm nối của khối. Trước đây, nhấn trúng chấm nối là mở liên kết ngay.
- Vẫn mở được bằng nút "Mở liên kết" (menu chuột phải, Inspector, thẻ xem trước sơ đồ con).
- Ở chế độ Trình chiếu và bản HTML, chỉ cần click như trước.

Tooltip, menu chuột phải, thẻ xem trước, bảng Dữ liệu và các khối sơ đồ con mới đều ghi Alt/⌥+click.

**Lưu ý:**
- Khối sơ đồ con tạo trước bản này vẫn giữ tooltip cũ "Ctrl/⌘+click", vì tooltip được lưu trong dữ liệu sơ đồ.
- Trên Firefox/Windows, nhả phím Alt một mình có thể làm hiện thanh menu của trình duyệt. Alt+click thì không bị.

## 3. Còn lại khi chuyển 3D ⇄ 2D

Đã đo:
- Khi chuyển chế độ, trang được dựng lại theo chế độ mới ngay trong một khung hình.
- Trong khi đó camera xoay dần trong khoảng 0,5 giây.
- Kích thước label 3D và 2D khác nhau, nên label đổi cỡ ngay lập tức.

Muốn mượt hẳn cần hiệu ứng chuyển cảnh (cross-fade) giữa hai chế độ. Bản này chưa làm phần đó.

## Kiểm tra

Bài test mới `e2e/link-modifiers.spec.ts`, chạy ở cả 2D và 3D:
- Ctrl+click chọn rồi bỏ chọn khối có sơ đồ con mà vẫn ở lại trang.
- Alt+kéo xoay camera mà không mở sơ đồ con.
- Alt+click mở sơ đồ con.
- Chạy lặp 16 lần: đạt cả 16.

Kết quả chung:
- Unit: 437 đạt.
- End-to-end: 78 đạt.
