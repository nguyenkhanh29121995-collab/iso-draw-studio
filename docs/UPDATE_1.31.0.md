# Iso Draw Studio 1.31.0 — Sửa mô phỏng: hoàn tác, thời điểm, tuyến, khối mới, ngôn ngữ, cùng sửa

## Nâng cấp
Không có migration, không thêm biến môi trường. Tài liệu 1.29/1.30 mở nguyên vẹn.

- **Máy chủ cộng tác:** `server/src/ymodel.ts` (bản sao của `src/collab/ymodel.ts`) thêm `steps`, `changes`, `flows`, `metrics`, `callouts`, `annotations` vào danh sách collection. Nên triển khai máy chủ và giao diện cùng lúc. Nếu một người còn mở bản 1.30 trong lúc người khác dùng 1.31, mô phỏng vẫn đồng bộ được, nhưng lượt sửa của người dùng 1.30 sẽ ghi đè cả danh sách bước (như trước đây).
- **Danh mục khối của máy chủ** (`server/src/shapeCatalog.ts`) đã được sinh lại: thêm 4 khối của nhóm *Simulation*. Công tắc khối trong Admin → Khối áp dụng được cho cả 4 khối này.

## Người dùng thấy gì
- **Gõ chữ = một bước hoàn tác.** Gõ tiêu đề, giải thích, số liệu, ghi chú… thì Ctrl+Z hoàn tác cả lượt gõ, không còn từng chữ một. Ô tiêu đề, phụ đề, tooltip và nhãn đường nối trong Inspector cũng vậy.
- **Panel không còn vẽ lại 60 lần/giây** khi đang phát. Chỉ đồng hồ thời gian tự cập nhật, 10 lần/giây. Ô đang gõ không bị giật hay mất chữ.
- **Tuyến của luồng:** chọn đường nối theo thứ tự nào cũng được, ứng dụng tự xếp thành một tuyến theo chiều mũi tên. Hoặc bấm **Vẽ tuyến** rồi bấm lần lượt từng đường nối trên canvas:
  - Enter để giữ tuyến, Backspace bỏ đường nối cuối, Esc hủy.
  - Phím Delete không xóa nhầm đường nối đang chọn.
  - Tuyến hỏng có cảnh báo đỏ, kèm nút **Sắp lại thứ tự** hoặc **Vẽ lại**.
- **Viền nhấn ôm theo hình khối:** khối trụ có viền elip, khối lục giác có viền 6 cạnh. Viền bị khối phía trước che như vật thật.
- **Khối đang khởi động** nhạt màu, có vòng vàng xoay quanh chân và nhãn “Đang khởi động…”.
- **Nhãn ghim tránh badge % / DOWN và nhãn tên.** Nhãn ưu tiên đặt phía trên khối; nếu chỗ đó bị chiếm thì đặt bên cạnh, rồi mới đến phía dưới.
- **Thời điểm trong bước:** mỗi thay đổi có ô *Xảy ra lúc*, mỗi luồng có ô *Từ* và *Đến*. Ô số giữ nguyên chữ bạn đang gõ (không còn tự nhảy thành “1.0” giữa chừng) và nhận phím ↑ ↓.
- **Dải bước:**
  - Kéo mép phải một bước để đổi thời lượng, hoặc focus vào mép rồi bấm ←/→.
  - Kéo các vạch dưới bước để dời thời điểm của thay đổi và luồng.
  - Kéo bước để đổi thứ tự: chuột kéo luôn, cảm ứng thì chạm giữ rồi kéo. Bàn phím dùng Alt + ←/→, hoặc nút ‹ › trong khung chỉnh.
  - Mỗi lần kéo là một bước hoàn tác; Esc khi đang kéo sẽ trả lại như cũ.
- **Nhóm khối mới “Mô phỏng”** trong thư viện:
  - **Vòng**: vòng băm, đường chạy.
  - **Khối chờ**: khung nét đứt cho khối sắp xuất hiện.
  - **Bệ đỡ**: bệ cho các khối đứng lên.
  - **Bảng số liệu**: đổi phụ đề theo từng bước để số liệu thay đổi.
- **Ba mẫu mô phỏng hiện chữ theo ngôn ngữ của ứng dụng** (tiếng Việt khi giao diện là tiếng Việt). Mẫu vòng băm có Vòng làm nền; mẫu quá tải có Khối chờ ở chỗ Web 2 sẽ xuất hiện.
- **Hai người cùng sửa một mô phỏng:** sửa hai bước khác nhau, hoặc hai phần khác nhau của cùng một bước, thì cả hai đều giữ được phần của mình.
- **Sơ đồ nhúng** (`&embed=1`) có nút *Phát mô phỏng* (bấm ←/→/Space để điều khiển). Thêm `&play=1` để mô phỏng tự phát.
- **Bố cục:**
  - Panel mô phỏng nằm trên thanh trang, không còn bị che.
  - Khi xem trước, khung chỉnh bước tự thu gọn để canvas rộng hơn (bấm ˄ để mở lại).
  - Camera tự chọn khung hình rộng nhất quanh thẻ guide.
  - Trên tablet, panel, guide và dải số liệu không còn nằm dưới panel Định dạng.
  - Trên điện thoại, thẻ guide nằm phía trên panel đang mở, không còn bị panel che.

## Kiểm thử thủ công
1. Mẫu *Mô phỏng · Quá tải và mở rộng* → Mô phỏng… → gõ vài chữ vào Tiêu đề → bấm ra ngoài → Ctrl+Z một lần: cả lượt gõ biến mất.
2. Kéo mép phải của bước 1 sang phải: thời lượng tăng. Ctrl+Z một lần để trả lại. Kéo lại rồi bấm Esc giữa chừng: không đổi gì.
3. Kéo bước 1 ra sau bước 3; focus vào bước đó rồi bấm Alt+← hai lần để nó về chỗ cũ. Trên iPad/điện thoại thì chạm giữ rồi kéo.
4. Tab *Luồng* → *Vẽ tuyến* → bấm *Bộ cân bằng tải → Web 1*, rồi *Người dùng → Bộ cân bằng tải* → thanh trên canvas ghi “Người dùng → Bộ cân bằng tải → Web 1” → Enter.
5. Tab *Thay đổi* → đổi *Xảy ra lúc* của một thay đổi → vạch dưới bước dời theo; kéo vạch đó → ô số cập nhật.
6. Xem trước bước 4: Web 2 nhạt màu, có vòng vàng xoay và nhãn “Đang khởi động…”; viền xanh ôm hình hộp, còn ở mẫu Bộ đệm thì viền ôm hình trụ.
7. Đổi ngôn ngữ sang tiếng Việt → tạo lại mẫu → tên khối, bước, giải thích đều là tiếng Việt.
8. Hai trình duyệt cùng mở một sơ đồ chia sẻ quyền sửa: một người sửa bước 1, người kia đổi thời lượng bước 3 cùng lúc → cả hai đều thấy đủ hai thay đổi.

## Giới hạn
- **Hiệu năng trên GPU thật chưa đo được** trong môi trường này: WebGL ở đây chạy bằng phần mềm (SwiftShader), nên hình ảnh mất khoảng 55–70 ms/khung ở cả 1.30 và 1.31. Chỉ số đo được là số lần React vẽ lại khi phát mô phỏng: 1,01 lần/khung ở 1.30, còn 0,53 lần/khung ở 1.31 (chỉ còn đồng hồ thời gian).
- **Safari** được kiểm tra bằng WebKit của Playwright, giả lập iPad (cảm ứng phát bằng sự kiện pointer), không phải Safari thật trên iPhone/iPad. Đã chạy được: sửa, chạm giữ để kéo đổi thứ tự, xem trước, gói tin trên WebGL. Lỗi bố cục trên tablet tìm thấy trong lúc kiểm tra đã được sửa.
- Bảng số liệu là thẻ có chữ; con số thay đổi theo bước bằng cách đổi phụ đề. Chưa có bảng số tự vẽ biểu đồ.
- Chạy cùng lúc 1.30 và 1.31: xem mục Nâng cấp.
