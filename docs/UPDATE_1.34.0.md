# Iso Draw Studio 1.34.0

Có thay đổi phía server: một cờ tính năng mới (`presentation.simulation`) và migration `016_admin_search.sql`. Migration tự chạy khi server khởi động như các bản trước, không đổi dữ liệu có sẵn. **Nên triển khai server và client cùng lúc.**

## 1. Nhãn tên "Dưới chân" khối

- Thêm vị trí nhãn **Dưới chân**: ở 3D, tên nằm trên mặt đất ngay trước khối.
- Vị trí **Bên dưới** cũ vẫn giữ nguyên: nằm ở mép trước của mặt trên khối.
- Chọn trong Định dạng → Chữ, hoặc menu chuột phải. Mỗi lựa chọn có chú thích khi rê chuột.
- Xuất SVG và draw.io coi "Dưới chân" như "Bên dưới".

## 2. Mô phỏng: thấy rõ từng lệnh gọi API

Trong mỗi luồng (Flow) của một bước có thêm một hàng:

| Ô | Tác dụng | Ví dụ |
|---|---|---|
| Vật mang | Thứ chạy trên đường nối: Gói tin, **Người dùng**, Tài liệu, Thư | Người dùng |
| Lệnh gọi | Tên lệnh, chạy theo gói tin đi đầu | `POST /orders` |
| Kết quả khi tới | Chip hiện ra tại nơi lệnh gọi tới rồi mờ dần. Để trống thì lấy theo "Khi tới": 200 OK, Thất bại, Đã xếp hàng | `503 Busy`, `MISS` |
| Nhãn phản hồi | Chỉ hiện khi "Khi tới" là Trả lời; chạy theo gói phản hồi về | `200 · 18 ms` |

- Với vật mang **Người dùng**: hình người đứng, quay mặt theo hướng đi và nhún nhẹ khi bước (tắt khi bật giảm chuyển động).
- Chip kết quả có màu theo kết quả: xanh (thành công), đỏ (lỗi), vàng (xếp hàng), xám (khác).
- Bảng **Lệnh gọi** nằm dưới khối số liệu:
  - Hiện 6 lệnh gọi gần nhất: từ đâu → đến đâu, tên lệnh, kết quả.
  - Có bộ đếm ✓/✕ cộng dồn trong bước.
  - Tự làm mới khi tua hoặc sang bước khác. Bấm tiêu đề để thu gọn.
  - Ẩn trên điện thoại.
- Các nhãn tự xếp chồng lên nhau, không đè chữ.
- Mẫu "Quá tải và mở rộng" và "Cache và cơ sở dữ liệu" đã dùng sẵn: người dùng mang `GET /products` đi tới Postgres, `MISS` ở cache, `503 Busy` khi máy chủ quá tải.
- Các trường mới được lưu cùng project và đồng bộ khi nhiều người cùng sửa.

## 3. Dock layout

- Bảng **Mô phỏng** và **Timeline** có nút "Neo" (biểu tượng bố cục) với 4 chỗ:
  - **Dưới (kéo được)**: như trước.
  - **Trên**.
  - **Trái** hoặc **Phải**: cao hết khung vẽ. Mô phỏng rộng 420 px, timeline rộng 540 px, không quá nửa khung.
- Bảng **Shapes** và **Định dạng** có nút đổi bên (chỉ trên máy tính).
- Khối số liệu và thẻ hướng dẫn tự né sang ngang khi có bảng neo ở cạnh.

## 4. Sửa lỗi bảng Mô phỏng

- Các phần trong form bước không còn đè lên nhau hay cách nhau quá xa.
- Bấm **Thu gọn**: thanh trên cùng đứng yên, không bị trôi xuống.
- Bấm vào tay nắm ⠿ hoặc mép bảng rồi không thả ra được: giờ thả chuột ở bất cứ đâu đều nhả. **Esc** hoặc rời cửa sổ thì huỷ và đưa bảng về chỗ cũ.
- Mọi dropdown trong bảng mô phỏng, timeline và trang quản trị dùng chung một kiểu.
- Hộp thoại Mẫu, Phím tắt, Cài đặt, Project: giữ nguyên kích thước khi đổi tab.

## 5. Trang quản trị

### Tìm kiếm trong từng mục

- Mọi mục chưa có ô tìm riêng giờ đều có: Tổng quan, Hệ thống, Tính năng, Giới hạn, AI, Bảo mật, Đăng nhập, Giao diện, Bảo trì, Tích hợp, Sao lưu, Gửi thông báo, Thư viện tổ chức.
- Gõ không dấu vẫn tìm được, ví dụ "mo phong" tìm ra "Mô phỏng".
- Nhóm khớp tên thì giữ nguyên cả nhóm. Nhóm không còn gì khớp thì ẩn đi. Nhóm tính năng đang thu gọn tự mở ra khi tìm.
- Có số kết quả bên cạnh ô tìm. Esc xoá ô tìm.

### Bật/tắt Mô phỏng riêng với Timeline

- Trong **Tính năng → Trình chiếu & hoạt ảnh** có thêm **Mô phỏng từng bước (Simulation)**, tách khỏi **Timeline hoạt ảnh**.
- Bật/tắt được ở 3 cấp như mọi tính năng khác:
  - Toàn hệ thống: Tính năng.
  - Nhóm: Nhóm → chọn nhóm → Tính năng.
  - Từng người: Người dùng → Quản lý → Tính năng.
- Khi tắt thì mất hết: mục menu, bảng mô phỏng, phím tắt, phần mô phỏng trong Trình chiếu. Mô phỏng đang chạy sẽ dừng.
- Cài đặt cũ chưa có cờ này được coi là **bật**.

### Khoảng cách, loading, tốc độ

- **Khoảng cách**:
  - Ô trong bảng rộng hơn.
  - Thanh công cụ Shapes không còn dính vào lưới nhóm, và hai phần thẳng mép phải.
  - Tiêu đề bảng Người dùng xuống dòng thay vì bị cắt.
- **Loading**: mọi màn dùng chung một spinner cùng màu chủ đạo. Danh sách thì có thêm các hàng xám giữ chỗ. Lần đầu mở trang quản trị hoặc một hộp thoại cũng có spinner.
- **Tốc độ**:
  - Số liệu tổng quan cộng dung lượng của mọi project và mọi phiên bản. Trước đây tính lại mỗi 3 giây khi mở Tổng quan, giờ dùng chung kết quả trong 10 giây.
  - Migration 016 thêm index trigram cho ô tìm "chứa…" (người dùng, email, tên project). Nếu database không cho tạo extension `pg_trgm` thì bước này tự bỏ qua, ô tìm vẫn chạy như cũ.
  - Đo trên PostgreSQL 16 với 50.000 người dùng: tìm theo tên mất khoảng 32 ms. Ở cỡ này planner vẫn chọn quét tuần tự; index phát huy khi bảng lớn hơn.
  - Phía giao diện, mở một mục quản trị mất khoảng 70–150 ms (đo bằng Chromium headless).

## 6. Lịch sử phiên bản: tải dần khi cuộn

- Khi mở, danh sách hiện các hàng giữ chỗ.
- Mỗi lần tải 30 phiên bản. Cuộn gần cuối thì tải tiếp, có spinner "Đang tải các phiên bản cũ hơn…".
- Hàng chỉ được dựng khi nằm trên màn hình.
- Đã thử với 76 phiên bản: 30 → 60 → 76 theo ba lần cuộn.

## 7. Kiểm thử

| Nhóm | Kết quả |
|---|---|
| Unit (client) | 430 qua, có test mới cho tìm kiếm admin, các trường luồng mới, thẻ né ngang |
| Server | 156 qua (161 khi chạy với PostgreSQL 16) |
| E2E trên bản production | 68 qua |
| Spec hiệu năng và visual | Qua khi chạy riêng; chạy 3 luồng song song trong máy này thì vượt ngưỡng thời gian và điểm ảnh |
| Admin, scale, sharing với API | 11 qua. 3 lỗi y hệt bản 1.33.0 trong máy này: cần Redis và quyền superuser của DB như trên CI |
| Cộng tác trực tiếp | 2 qua |
