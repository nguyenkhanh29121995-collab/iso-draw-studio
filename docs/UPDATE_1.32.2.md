# Iso Draw Studio 1.32.2: bảng mô phỏng và timeline

Chỉ thay đổi phía client. Không thay đổi dữ liệu.

## 1. Đổi bề rộng từ hai mép

- Bảng mô phỏng và timeline đều có dải kéo ở **mép trái** và **mép phải**. Di chuột vào mép để thấy vạch kéo.
- Kéo một mép thì mép bên kia đứng yên, trong giới hạn của canvas.
- Bấm vào dải kéo rồi dùng phím ← → để đổi bề rộng (giữ Shift để đổi nhiều hơn). Nhấp đúp hoặc Home để về bề rộng mặc định.
- Bề rộng được nhớ. Bề rộng timeline đã lưu ở bản cũ vẫn được giữ.
- Bề rộng tối thiểu: bảng mô phỏng 560 px, timeline 500 px.

## 2. Kéo thả timeline

Timeline kéo được giống bảng mô phỏng:

- Kéo tay nắm ⠿ hoặc vùng trống ở hàng đầu.
- Phím mũi tên để dịch. Nhấp đúp hoặc Home để đưa về chỗ cũ.
- Vị trí được nhớ.

## 3. Mở cả timeline và mô phỏng cùng lúc

- Trước đây mở cái này thì cái kia tự đóng. Giờ hai bảng mở độc lập (Alt+T và Alt+S).
- Khi mở cả hai, timeline nằm ngay trên bảng mô phỏng và tự giới hạn chiều cao để vừa chỗ. Nếu bảng mô phỏng đã được kéo đi chỗ khác, timeline ở lại đáy canvas.
- Có thể kéo hoặc đổi kích thước từng bảng để sắp xếp lại.

## 4. Tab bị nhảy khi bấm

- **Tab của bảng mô phỏng (Chữ / Thay đổi / Luồng):** bảng neo ở đáy và cao theo nội dung tab, nên chuyển tab làm bảng (và hàng tab) nhảy lên xuống tới 170 px. Giờ khi biểu mẫu bước mở, bảng giữ một chiều cao cố định và nội dung tab cuộn bên trong.
- **Nhãn "BƯỚC 1/2…"** có bề rộng cố định, nên hàng tab không xê dịch khi chuyển bước.
- **Timeline:** các nút "Add keyframe" và "Xoá track" luôn hiển thị (làm mờ khi chưa chọn track). Bấm chọn track không còn làm hàng nút xuống dòng và đẩy danh sách track bên dưới.

## Kiểm tra

- tsc và build đều qua.
- 413 unit test qua.
- Server: 156 test qua.
- E2E: toàn bộ qua, có thêm một test mới cho đổi bề rộng hai mép, kéo timeline, tab đứng yên và mở cả hai bảng.
