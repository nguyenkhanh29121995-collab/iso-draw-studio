# Iso Draw Studio 1.37.0

Có thay đổi ở server: migration `019_admin_project_order.sql` (tự chạy khi server khởi động). Cập nhật server và client cùng lúc.

## 1. Canvas mượt hơn (FPS)

Đo trên một trang 1.000 khối bằng renderer thật. Không tính thời gian GPU, vì trình duyệt test vẽ bằng phần mềm.

| Việc | Trước | Sau |
|---|---|---|
| Đọc vị trí canvas khi xoay góc nhìn | 29,4 s | 76 ms |
| Số đối tượng vẽ ở 3D | 894 | 154 |
| Số lệnh vẽ ở 2D | 6.703 | 139 |
| Xếp chỗ tiêu đề ở 2D | 1.392 ms | 183 ms |
| Tự co chữ tiêu đề | 1.216 ms | 551 ms |

**Đã sửa:**
- Vị trí canvas chỉ đọc một lần mỗi khung hình, thay vì đọc lại ở mỗi lần dò chuột, dò connector, đặt nhãn.
- Gộp khối (batching):
  - gộp được cả các khối khác màu, vì màu được giữ theo từng đỉnh;
  - gộp được cả hình phẳng trong suốt;
  - nay bật cả ở chế độ 2D.
- Xếp chỗ tiêu đề 2D chỉ xét các tiêu đề, khối và đoạn connector ở gần, thông qua một lưới. Kết quả giống hệt cách cũ, đã kiểm tra ở 3 mức zoom.
- Nhãn được đo một lượt sau khi ghi xong. Việc tự co chữ chạy một lần bố cục cho tất cả nhãn mỗi vòng.
- Các thay đổi nhỏ khác:
  - gói tin của luồng dùng hình ít chi tiết hơn khi thu nhỏ;
  - rê chuột mà không bấm không bắt vẽ lại;
  - trang trên 200 khối giới hạn hoạt ảnh luồng ở 30 fps;
  - thước kẻ chỉ vẽ lại khi thật sự có thay đổi.

## 2. Danh sách admin nhanh hơn (PostgreSQL)

Đo trên dữ liệu 50.000 người dùng, 97.500 project, 20.000 link chia sẻ.

| Việc | Trước | Sau |
|---|---|---|
| Xuất CSV người dùng | 13,3 s | 0,7 s |
| Danh sách người dùng | 153 ms | 36 ms |
| Thẻ tóm tắt một người | 29 ms | 3 ms |
| Danh sách project (mọi kiểu sắp xếp) | 83 ms | 6–8 ms |
| Tìm link chia sẻ | 124 ms | 35 ms |

**Cách sửa:**
- **Xuất CSV:** đọc theo trang 10.000 người thay vì 500. Trước đây mỗi trang lại đếm lại các chip trạng thái và đi qua một OFFSET ngày càng sâu.
- **Đếm trạng thái người dùng:** so địa chỉ khách dưới dạng text. Kiểu citext làm LIKE phải chuyển chữ thường ở từng dòng.
- **Nhóm của người dùng:** chỉ đọc nhóm của những người trên trang đang xem, không đọc của cả tổ chức.
- **Danh sách project:**
  - thêm index theo đúng thứ tự sắp xếp (lần sửa cuối, dung lượng, tên);
  - phép đếm không còn join bảng người dùng.
- **Tìm link chia sẻ:** tên project, email chủ và email người tạo đều tra qua index riêng.
  - Kết quả vẫn như cũ: không tìm theo tên người.
  - Ký tự % và _ nay được hiểu đúng là chữ, không phải ký tự đại diện.

## 3. Các bảng không còn che nhau

Tìm ra nhờ một bài kiểm tra tự động mới. Bài kiểm tra quét nút bị che, nút nằm ngoài màn hình và chữ bị cắt. Phạm vi quét:
- trình soạn thảo, mọi hộp thoại và mọi mục admin;
- trên desktop, tablet và điện thoại.

**Đã sửa:**
- **Tablet:**
  - bảng mô phỏng/timeline không còn chui xuống dưới bảng Định dạng; trước đây nút neo và nút đóng bị che mất;
  - thẻ "Trang này còn trống" cũng không còn chui xuống dưới bảng Định dạng.
- **Bản đồ nhỏ (minimap):**
  - lên góc trên khi bảng neo dưới hoặc thả nổi;
  - sang trái khi bảng neo phải.
- **Ô chọn góc camera:** chuyển sang góc trống khi bảng neo trên hoặc neo phải.
- **Thẻ trang trống:** tạm ẩn khi bảng neo trên hoặc neo hai bên.
- **Điện thoại:** trong Thùng rác, tên project dài không dấu cách không còn đẩy nút Khôi phục và nút Xoá ra ngoài hộp thoại.

## 4. Tiếng Việt

Các chỗ trước đây hiện tiếng Anh nay đã có tiếng Việt:
- dòng trong Thùng rác ("đã xoá … · n trang") và câu hỏi xác nhận xoá vĩnh viễn;
- khoảng 20 thông báo ghép từ nhiều phần, như:
  - nhập file, đã sao chép khối, đã tạo trang;
  - lỗi ảnh;
  - đã đăng nhập;
  - đã thay n chỗ.

## Kiểm tra

- Unit: 436 đạt.
- Server: 163 đạt (bộ nhớ) và 170 đạt (PostgreSQL 16).
- End-to-end trên bản build: 71 đạt.
  - 1 bài kéo thả nhạy thời gian lỗi một lần khi máy tải nặng.
  - Chạy riêng bài đó thì đạt 3/3.
- Cộng tác trực tiếp: 2 đạt.
