# Iso Draw Studio 1.29.0 — Mô phỏng theo bước (giai đoạn 1/5)

## Nâng cấp
Không có migration cơ sở dữ liệu, không thêm biến môi trường. Build lại dịch vụ `app`. Tài liệu cũ mở bình thường: trường `simulation` của trang là tuỳ chọn, trang nào không có thì không đổi gì.

## Người dùng thấy gì
- Mở **⋯ → Trình chiếu → Mô phỏng…** (hoặc nút ▾ cạnh Trình chiếu). Panel hiện dưới canvas.
- Một mô phỏng là danh sách bước. Mỗi bước có tiêu đề, thời lượng, nhãn, phần giải thích, và khai báo bước đó **đổi gì** trên sơ đồ, **gói tin chạy ở đâu**, **nhấn vào khối nào**, **nhìn từ góc nào**.
- Mỗi bước kế thừa thay đổi của các bước trước, nên chỉ cần khai báo cái gì đổi.
- Xem trước / Chạy / Tạm dừng / Tua đều đọc **một đồng hồ duy nhất**. Xem trước **không sửa tài liệu**: dừng xem là sơ đồ trở về đúng như đã lưu, và không có gì vào lịch sử undo.
- Thêm / xoá / đổi thứ tự bước và luồng đều undo/redo được.
- Xoá một khối hay đường nối chỉ gỡ đúng phần mô phỏng trỏ tới nó; chữ của bước và các phần khác giữ nguyên.
- Mẫu **"Mô phỏng · Quá tải và mở rộng"** (trong Mẫu có sẵn) là ví dụ 6 bước, sửa được như mọi trang khác.
- Nút **Vừa khung** giờ tránh các panel: sơ đồ được căn vào phần canvas còn nhìn thấy, không bị đẩy ra sau panel.

## Kiểm thử thủ công
1. Mẫu có sẵn → "Mô phỏng · Quá tải và mở rộng". Mở panel Mô phỏng, bấm Xem trước rồi Chạy: đếm số user tăng, Web 1 chuyển đỏ ở bước 3, Web 2 xuất hiện ở bước 4, Web 1 hỏng ở bước 6.
2. Trong lúc chạy, mở Inspector của Web 1: `meter` trong tài liệu vẫn là 35, `status` vẫn là ok — những gì bạn thấy chỉ là lớp hiển thị.
3. Bấm "Về chế độ sửa": sơ đồ trở về trạng thái gốc.
4. Kéo thả một chip bước sang vị trí khác, rồi Ctrl+Z: thứ tự quay lại.
5. Xoá một khối mà một bước có nhắc tới, mở lại tab "Thay đổi": mục của khối đó biến mất, các mục khác còn nguyên. Ctrl+Z khôi phục cả hai.
6. Lưu, tải lại trang: mô phỏng còn đó, đồng hồ về 0 và canvas hiện sơ đồ gốc.

## Giới hạn của bản này (giai đoạn 2–5 chưa làm)
- Gói tin vẫn dùng cơ chế flow sẵn có của từng đường nối: chúng chạy lặp trên từng đường chứ **chưa** đi trọn một route nhiều chặng như các gói rời rạc, chưa có FX khi tới nơi, chưa bị chặn bởi node hỏng hay link đứt.
- **Chưa có** guide panel, dải HUD, chú giải loại gói, và **Trình chiếu chưa điều khiển theo bước** (vẫn là trang + tour như trước).
- Chưa có preset khối mới (ring, hàng đợi có token, ghost, pad, panel chỉ số); `hot` / `starting` hiện mượn hiệu ứng alert/pulse sẵn có.
- Timeline keyframe vẫn chạy đồng hồ riêng khi không có mô phỏng nào đang xem trước.
- Mới có 1 trong 3 template dự kiến (thiếu cache/CSDL và hash ring/hàng đợi).
- `prefers-reduced-motion` mới được tôn trọng trong CSS của panel.

## Kiểm thử đã chạy
Typecheck và build sạch. 356 unit test qua (22 test mới). 2 test trình duyệt mới cho luồng tạo → chạy → tạm dừng → tua → tải lại và thêm/đổi tên/undo. Bộ desktop: 61 qua / 2 lỗi / 27 bỏ qua — hai lỗi giống hệt bản 1.28.0 trong container này.

Đo trên 200 khối, 300 đường nối, 50 đường có gói chạy (WebGL phần mềm): canvas giữ nhịp màn hình (trung vị 16,7 ms mỗi khung) cả khi đứng yên lẫn khi chạy, p95 33,3 ms, heap 19–20 MB. Chưa đo trên phần cứng GPU thật, chưa đo Safari/iOS.
