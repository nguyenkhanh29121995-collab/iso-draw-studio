# Iso Draw Studio 1.32.1: chỉnh mô phỏng theo góp ý

Chỉ thay đổi phía client. Không thay đổi dữ liệu.

## 1. Kéo thả bảng mô phỏng và thẻ hướng dẫn

- Kéo bằng tay nắm ⠿ hoặc vùng trống ở đầu thẻ. Các nút trong đầu thẻ vẫn bấm bình thường.
- Bấm vào tay nắm rồi dùng phím mũi tên để dịch (giữ Shift để dịch xa hơn). Nhấp đúp hoặc bấm Home để đưa về chỗ cũ.
- Vị trí được nhớ trên trình duyệt này. Thẻ hướng dẫn giữ nguyên chỗ khi chuyển bước.
- Thẻ luôn nằm trong khung canvas, không thể bị kéo mất. Nếu thẻ tạm cao lên (ví dụ khi mở biểu mẫu bước) rồi thu lại, nó trở về đúng chỗ đã đặt.
- Khi kéo bảng lên nửa trên, chức năng căn khung tự né bảng (để hình vẽ phía dưới).
- Trên điện thoại, các thẻ vẫn là tấm trượt ở đáy màn hình và không kéo được.

## 2. Phím tắt

| Phím | Việc |
|---|---|
| Alt+T | Hiện / ẩn timeline |
| Alt+S | Hiện / ẩn mô phỏng |
| Alt+Shift+S | Bắt đầu / dừng xem trước mô phỏng |

- Các phím có trong bảng phím tắt (`?`), trong menu cạnh nút Present và trên tooltip nút Xem trước.
- Có thể đổi phím như các lệnh khác.
- Mở timeline giờ sẽ đóng bảng mô phỏng, và ngược lại.

## 3. Lỗi thẻ hướng dẫn bị chồng chữ (ảnh 5)

- Nguyên nhân: khung "Mẹo" dùng class `tip`, trùng với tooltip toàn cục (`position: fixed`, chữ màu sáng). Vì vậy khung bị đẩy ra khỏi thẻ và đè lên phần đầu với chữ mờ. Đã đổi tên class.
- Khi thẻ thấp, nội dung cuộn thay vì co lại và đè lên nhau. Phần đầu thẻ (tay nắm, số bước, nút đóng) luôn hiện.

## 4. Viền focus xuất hiện từ từ (ảnh 2)

- Viền chạy quanh block trong 0,45 giây, bắt đầu từ góc gần người xem, các cạnh đứng mọc lên theo sau.
- Khi block hết được focus, viền mờ đi trong 0,3 giây.
- Block được focus liên tiếp qua nhiều bước không bị vẽ lại.
- Nếu máy bật chế độ giảm chuyển động thì không có hiệu ứng này.

## 5. Quầng đỏ gọn và đều (ảnh 3)

- Trước đây quầng là một đốm tròn bị kéo giãn ×2,1 theo kích thước block. Block dài thì thành hình elip toả rất xa hai đầu, và quầng không xoay theo block.
- Giờ quầng là một shader toả **đều 34 px quanh block theo mọi phía** và xoay theo block.
- Quầng focus (20 px) và quầng "đang khởi động" (26 px) dùng cùng cách.

## 6. Chú thích chấm chạy (ảnh 4)

Chú thích không còn lơ lửng phía trên bảng. Nó nằm ngay dưới các chip số liệu ở góc trên bên trái, dạng viên nhỏ cùng phong cách.

## Kiểm tra

- tsc và build đều qua.
- 412 unit test qua.
- Server: 156 test qua.
- E2E: toàn bộ qua, có thêm một test mới cho phím tắt, kéo thả, nhớ vị trí và khung Mẹo nằm đúng chỗ.
