# Iso Draw Studio 1.35.3

Chỉ sửa giao diện phía client. Không đổi dữ liệu.

## Thanh trình chiếu dài cố định

**Trước đây** thanh điều khiển ở chế độ Trình chiếu co giãn theo:
- độ dài tên trang,
- tên bước mô phỏng và điểm dừng tour,
- trang đó có mô phỏng hay không.

Vì thế khi bấm qua lại, các nút bị xê dịch dưới con trỏ.

**Bây giờ** trên màn hình rộng hơn 760 px:
- Thanh luôn dài 1080 px, hoặc bằng chiều rộng cửa sổ trừ 32 px nếu cửa sổ hẹp hơn.
- Tên trang và tên bước chia đều phần chỗ còn lại.
- Chữ dài thì cắt bằng "…"; rê chuột vào để xem đủ (tên trang giờ cũng có tooltip).
- Ô điểm dừng tour rộng cố định 200 px.
- Nhờ vậy các nút phía sau đứng yên khi chuyển bước hay chuyển trang.

**Đã kiểm tra** qua 4 bước và 3 trang, ở cửa sổ rộng 1440 px và 1100 px: thanh lần lượt luôn dài 1080 px và 1068 px.

Trên điện thoại, thanh vẫn cuộn ngang như cũ.
