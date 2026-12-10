# Iso Draw Studio 1.34.1

Chỉ sửa giao diện phía client. Không đổi dữ liệu, không có migration.

## Nút neo của timeline đè lên "Lặp"

- **Nguyên nhân:** phần đầu timeline lẽ ra chừa 76 px bên phải cho nút neo và nút đóng. Nhưng một quy tắc CSS khác mạnh hơn chỉ chừa 44 px, nên khi hàng điều khiển đủ dài thì ô "Lặp" chạy vào dưới nút neo.
- **Cách sửa:**
  - Khoảng chừa giờ là 84 px, đặt bằng quy tắc mạnh hơn.
  - Nút neo nằm ở góc trên phải, ngay cạnh nút đóng.
  - Hàng điều khiển tự xuống dòng trước khi chạm tới hai nút này.
- **Đã kiểm tra** ở độ rộng 1440 px và 1180 px, khi timeline neo dưới và neo phải.
- Chữ "Loop" trong timeline đã được dịch thành "Lặp".
