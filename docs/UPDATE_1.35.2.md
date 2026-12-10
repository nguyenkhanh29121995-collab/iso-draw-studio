# Iso Draw Studio 1.35.2

Chỉ sửa giao diện phía client. Không đổi dữ liệu.

## Bấm chuyển tab Mô phỏng / Timeline không còn bị nhảy

**Nguyên nhân**
- Hai tab có chiều cao khác nhau: Mô phỏng cao 460 px, Timeline cao 270 px.
- Bảng neo ở đáy màn hình, nên mỗi lần đổi tab thì mép trên (chỗ có thanh tab) nhảy lên xuống 190 px.

**Cách sửa**
- Hai tab giờ dùng **chung một chiều cao**, mặc định 360 px. Form các bước mô phỏng cuộn bên trong bảng.
- Tab Mô phỏng có thêm thanh kéo chiều cao ở mép trên, giống tab Timeline.
  - Kéo ở tab nào thì cả hai tab cùng đổi.
  - Bấm vào thanh kéo rồi dùng phím ↑ ↓ cũng đổi được chiều cao.
- Thanh tab nằm đúng một chỗ ở cả hai tab, với cả 4 kiểu neo: dưới, trên, trái, phải. Trước đây lệch nhau tới 5 px.
- Khi thu gọn, bảng Mô phỏng vẫn chỉ còn một thanh như trước. Khi neo trái hoặc phải, bảng vẫn cao hết khung vẽ.

## Sửa thêm khi neo trái hoặc phải

- Tab Timeline khi neo **phải** lại hiện ở bên **trái**: đã sửa.
- Tab Timeline rộng hơn tab Mô phỏng ở cùng một bên: giờ hai tab rộng bằng nhau.
