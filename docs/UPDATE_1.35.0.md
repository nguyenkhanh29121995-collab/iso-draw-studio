# Iso Draw Studio 1.35.0

Chỉ thay đổi phía client. Không đổi dữ liệu, không có migration.

## 1. Mô phỏng và Timeline gộp thành một bảng, hai tab

- Đầu bảng có thanh tab **Mô phỏng | Timeline**. Bấm để chuyển qua lại.
- Mỗi lúc chỉ mở **một** tab, dù mở bằng menu, phím tắt (Alt+S / Alt+T) hay bấm tab. Không còn cảnh hai bảng chồng lên nhau.
- Hai tab dùng chung:
  - Vị trí: kéo bảng đi đâu thì đổi tab vẫn ở đúng chỗ đó.
  - Độ rộng.
  - Chỗ neo: dưới, trên, trái, phải. Neo trái hoặc phải thì cả hai đều rộng 460 px.
- Nếu quản trị viên chỉ cho dùng một trong hai tính năng thì không hiện thanh tab.
- Độ rộng riêng của timeline từ bản cũ không còn dùng nữa. Chiều cao và cột tên track của timeline vẫn giữ như trước.

## 2. Thu gọn không còn nhảy

- **Trước:** khi bấm thu gọn, thanh trên được giữ dưới con trỏ, đến khi rời chuột mới rơi xuống. Có lúc bảng bị kẹt lơ lửng giữa canvas rồi mới nhảy xuống.
- **Giờ:** bảng trượt mượt xuống đáy trong khoảng 0,2 giây và đứng yên ở đó. Nếu bật giảm chuyển động thì bảng chuyển ngay, không trượt.
- **Đã kiểm tra:** mép dưới của bảng không đổi, cả ngay sau khi thu gọn lẫn sau khi rời chuột.
