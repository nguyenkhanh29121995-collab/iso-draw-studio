# Iso Draw Studio 1.30.0 — Mô phỏng theo bước, giai đoạn 2–5

## Nâng cấp
Không có migration, không thêm biến môi trường. Tài liệu 1.29 mở nguyên vẹn; các trường mới (`appear`, `focusColor` của mô phỏng, `fx` của thay đổi hiện/ẩn) đều tuỳ chọn.

## Người dùng thấy gì
- **Gói tin rời rạc** đi trọn một tuyến nhiều đường nối, đúng chiều mũi tên; bị chặn ở đường đứt / khối hỏng (vòng đỏ), xếp hàng trước khối quá tải, có vòng xanh khi tới nơi, hoặc gửi phản hồi quay về.
- **Viền phát sáng** quanh khối được nhấn (xanh lá mặc định, chọn được 5 màu) và **quầng đỏ** dưới khối quá tải.
- **Kiểu xuất hiện của khối**: rơi xuống nhẹ, bật lên, hiện dần, **đường nối chạy tới rồi khối mới hiện**, hoặc hiện ngay. Đặt chung cho mô phỏng, và chọn riêng cho từng khối ở tab *Thay đổi → Hiện / ẩn → Kiểu*.
- **Guide** bên phải (dưới đáy trên điện thoại), **dải số liệu** đầu canvas, **chú giải** loại gói đang chạy, **nhãn ghim** trên khối.
- **Trình chiếu theo bước**: ← / → chuyển bước, Space phát/tạm dừng, Home phát lại, F căn lại khung hình, Esc thoát (và trả canvas về đúng tài liệu).
- **Xuất video** mô phỏng (MP4/WebM) kèm chú thích từng bước.
- 3 mẫu: *Quá tải và mở rộng*, *Cache và cơ sở dữ liệu*, *Hash ring và hàng đợi*.

## Kiểm thử thủ công
1. Mẫu có sẵn → *Mô phỏng · Quá tải và mở rộng* → Trình chiếu. Bước 3: gói xếp hàng trước Web 1 (quầng đỏ). Bước 4: hai đường nối vẽ dần tới chỗ Web 2, rồi Web 2 mới rơi xuống. Bước 6: Web 1 hỏng, gói nhịp sống dừng giữa đường với vòng đỏ.
2. Mở panel Mô phỏng → ⚙ → đổi *Khối xuất hiện* và *Viền nhấn*, xem lại bước 4.
3. Chọn một khối → tab *Thay đổi* → *Xuất hiện ở bước này* → *Kiểu: Đường nối chạy tới rồi mới hiện*.
4. Trình chiếu: ←/→, Space, Home, F; Esc thoát; mở Inspector kiểm tra tài liệu không đổi.
5. Panel Mô phỏng → *Video*: file tải về có chú thích từng bước.
6. Bật *Giảm chuyển động* trong hệ điều hành: gói nhảy từng nấc thay vì trượt, khối hiện ngay, vòng không lan rộng.

## Giới hạn
- Chưa có preset khối mới riêng (ring, ghost, pad, panel chỉ số); các mẫu dựng bằng khối có sẵn (server, queue, cache, crowd…) và trạng thái/hiệu ứng mô phỏng.
- Guide và HUD là HTML nên không nằm trong video; video vẽ chú thích bước thay thế.
- Trong container kiểm thử (WebGL phần mềm), mọi hoạt ảnh liên tục — kể cả flow có sẵn của ứng dụng — chạy khoảng 8 fps ở 1440×900; mô phỏng không cộng thêm chi phí đo được so với flow có sẵn. Chưa đo trên GPU thật, Safari/iOS, tablet thật.
