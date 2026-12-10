# Iso Draw Studio 1.36.0

Có thay đổi phía server: thêm migration `017_admin_search_combined.sql` và `018_admin_totals.sql`. Hai migration này tự chạy khi server khởi động, như các bản trước. **Cần triển khai server và client cùng lúc.**

## 1. Video mô phỏng có đủ nhãn

- Video xuất ra giờ có:
  - tên lệnh gọi (`GET /products`) chạy theo gói tin,
  - nhãn phản hồi viền đứt (`200 · 18 ms`),
  - chip kết quả có màu (200 OK, 503, MISS…), nổi lên rồi mờ dần.
- Trên màn hình, các nhãn này là HTML đè lên khung 3D, nên trình ghi video không thấy chúng. Giờ mỗi khung hình video vẽ lại chúng bằng canvas, cùng kiểu dáng.
- Cách xếp chồng nhãn và chuyển động của chip dùng chung một đoạn code cho cả màn hình và video, nên hai bên luôn giống nhau.
- Đã kiểm tra bằng cách xuất video 2 bước trong Chromium rồi lấy khung hình ra xem.

## 2. Ô tìm trong trang quản trị nhanh hơn trên PostgreSQL

- Ô tìm người dùng (tên hoặc email) và nhật ký (ai hoặc cái gì) giờ so trên một biểu thức gộp hai trường, có index trigram riêng.
- Ô tìm project tìm danh sách id khớp trước (theo tên project, tên hoặc email chủ sở hữu, hoặc đúng id), mỗi bước đều dùng index, rồi mới đọc trang kết quả.
- Đo trên PostgreSQL 16 với 50.000 người dùng, 50.000 project và 200.000 dòng nhật ký:

| Ô tìm | Trước | Sau |
|---|---|---|
| Người dùng | 35 ms | 0,2 ms |
| Project | 75 ms | 0,8 ms |
| Nhật ký | 69 ms | 0,35 ms |

- Sửa thêm: ô tìm project và nhật ký trước đây coi `_` là "một ký tự bất kỳ" và `%` là "chuỗi bất kỳ". Giờ hai ký tự này được hiểu đúng nghĩa đen, giống ô tìm người dùng.
- Nếu database không có `pg_trgm` thì bước tạo index tự bỏ qua, ô tìm vẫn chạy như cũ.

## 3. Số liệu Tổng quan lưu sẵn

**Cách làm**
- Trigger trong PostgreSQL ghi lại phần tăng/giảm mỗi khi thêm, sửa hay xoá người dùng, project, phiên bản, file hoặc phiên đăng nhập.
- Trigger chỉ thêm dòng mới, không sửa một dòng tổng chung. Nhờ vậy các lần lưu chạy song song không phải chờ nhau.
- Khi đọc, hệ thống cộng các dòng đó lại. Bảng có quá 500 dòng thì gộp lại thành mỗi loại một dòng.
- Cứ 6 giờ, hệ thống đếm lại toàn bộ một lần để tự sửa nếu có lệch. Lần đếm này không làm mất các thay đổi đang ghi song song.

**Kết quả đo** (cùng bộ dữ liệu trên)

| Phép đo | Trước | Sau |
|---|---|---|
| Đọc số liệu Tổng quan | 55 ms | 0,4 ms |
| Mỗi lần lưu project | | chậm thêm khoảng 0,05 ms |

- Lưu project 1,2 MB không bị chậm thêm, vì trigger không đọc phần JSON.
- Màn Tổng quan giờ dùng lại kết quả trong 2 giây (trước là 10 giây), nên số liệu mới hơn.

## 4. Mở app nhanh hơn

- File JS chính giảm từ 912 KB xuống 769 KB (bản nén: 295 KB → 244 KB, giảm 17%).
- Các phần sau giờ chỉ tải khi dùng tới:
  - nội dung các mẫu, showcase và bộ nhập văn bản (lúc mở app chỉ cần danh sách tên mẫu nhỏ gọn),
  - bộ xuất SVG (khi xuất file hoặc khi hiện ảnh xem trước trang con),
  - lớp vẽ mô phỏng và các nhãn, số liệu trên canvas,
  - ghim bình luận (khi trang có bình luận), tab Bình luận, tab Dữ liệu, tab Kiểm tra lỗi.

## 5. Dọn CSS

- File `13-simulation.css` (530 dòng) được tách thành 4 file, giữ nguyên thứ tự áp dụng:
  - mô phỏng: `13-simulation.css`,
  - bảng và các kiểu neo: `14-panel-dock.css`,
  - trang quản trị: `15-admin-v134.css`,
  - phần dùng chung: `16-shared-ui.css`.
- Đã xoá:
  - CSS cho kiểu "hai bảng mở cùng lúc" (không còn từ 1.35.0),
  - một chú thích rỗng,
  - một quy tắc độ rộng bị ghi đè ngay sau đó,
  - cài đặt `timelineDock` không còn dùng.
- Đã đo lại vị trí bảng và thanh trình chiếu với cả 4 kiểu neo: không thay đổi.

## 6. Lỗi phát hiện khi kiểm tra (đã sửa)

- Ở chế độ phát triển (`npm run dev`), app không khởi động được sau khi tách tab Dữ liệu và Kiểm tra lỗi.
- Bản build production không bị ảnh hưởng.
- Đã thêm unit test để chặn lỗi này tái diễn.

## 7. Kiểm thử

| Nhóm | Kết quả |
|---|---|
| Unit | 435 qua |
| Server | 160 qua trong bộ nhớ; 167 qua với PostgreSQL 16 |
| E2E trên bản production | 72 qua |
| E2E với API | 11 qua. 3 lỗi giống hệt bản 1.33.0 trong máy kiểm thử |
| Cộng tác trực tiếp | 2 qua |
