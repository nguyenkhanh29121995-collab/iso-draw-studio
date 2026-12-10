# Iso Draw Studio 1.36.1

Chỉ sửa giao diện phía client. Không đổi dữ liệu.

## 1. Tay nắm của khối không còn đè lên bảng

**Lỗi:** khi chọn một khối nằm dưới bảng mô phỏng, các tay nắm của khối hiện đè lên bảng. Tay nắm gồm:
- tay kéo giãn và tay xoay,
- mũi tên xanh để nối nhanh,
- nút thu gọn và nút xoá của bảng database.

**Nguyên nhân:** lớp tay nắm và bảng mô phỏng nằm cùng một mức lớp hiển thị.

**Cách sửa:**
- Lớp tay nắm giờ nằm dưới mọi thứ nổi trên canvas: thước kẻ, minimap, các nhãn và số liệu của mô phỏng, bảng mô phỏng, timeline.
- Tay nắm vẫn nằm trên khối và nhãn, nên vẫn kéo, xoay, nối như cũ.

**Đã kiểm tra:** chọn tất cả khối nằm dưới bảng, trên cả sơ đồ thường lẫn trang database. Không còn tay nắm nào đè lên bảng.

## 2. Nút neo và nút đóng ở cả hai tab

**Lỗi:** bấm chuyển tab thì nút neo và nút × lúc có lúc không.
- Tab Mô phỏng không có nút đóng.
- Nút neo của tab Mô phỏng chỉ hiện khi trang đã có mô phỏng.

**Cách sửa:**
- Cả hai tab giờ có chung một cụm ở góc trên phải: nút neo và nút ×, luôn nằm đúng một chỗ.
- Nút × ở tab Mô phỏng đóng bảng, giống ở tab Timeline.

## 3. Tab Mô phỏng khi trang chưa có mô phỏng

- Tab trống ("Trang này chưa có mô phỏng") giờ có hàng đầu giống các tab khác: tay kéo, thanh tab, nút neo, nút ×.
- Tab trống cũng có cùng chiều cao và thanh kéo chiều cao, nên chuyển sang tab này không làm bảng nhảy.
- **Đã đo** khi neo dưới, trên và phải: thanh tab và cụm góc phải nằm cùng một chỗ ở cả 3 trạng thái (Mô phỏng có bước, Mô phỏng trống, Timeline).
