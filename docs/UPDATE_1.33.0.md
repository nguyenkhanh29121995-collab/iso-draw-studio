# Iso Draw Studio 1.33.0

Chỉ thay đổi phía client và CI. Không thay đổi dữ liệu, không cần di chuyển dữ liệu.

## 1. Sơ đồ rất lớn: gộp lượt vẽ (mục 2)

- Trên trang 3D có hơn 200 block, các block và đường nối **đang đứng yên** được gộp theo từng ô của canvas và theo vật liệu. Mỗi (ô × vật liệu) chỉ còn một lượt vẽ.
- Block đang di chuyển (nhấc khi di chuột, hoạt ảnh, bị khối chứa kéo theo) được tách khỏi mesh gộp ngay lập tức và vẽ riêng, không cần dựng lại.
- Block vừa sửa: ô của nó được gộp lại sau một nhịp nghỉ ngắn, mỗi khung tối đa một ô.
- Khi đang chạy timeline hoặc mô phỏng, cơ chế gộp tạm ngưng. Ở chế độ 2D và trên trang nhỏ, cơ chế gộp tắt.
- Toàn bộ chấm chạy trên đường nối của cả trang được vẽ trong một lượt.
- Số lượt vẽ mỗi khung (Chromium, GL phần mềm):

  | Trang | Trước | Sau |
  |---|---|---|
  | 2000 block | 16.621 (1.31.0: 22.783) | 686 |
  | 600 block nhiều loại | 1.253 | 282 |

- Đã so từng điểm ảnh giữa bật và tắt gộp, khi đứng yên, sau khi sửa và khi đang nhấc block: chỉ khác do khử răng cưa.
- **Chưa đo trên GPU thật.** Trong môi trường đo, mỗi lần kéo trên trang 2000 block vẫn mất khoảng 1,6 giây, phần lớn do GL phần mềm (phần JavaScript khoảng 0,4 giây).
- Muốn tắt để so sánh: đặt localStorage `isodraw.staticBatch` = `0`.

## 2. Màn hình thấp, mở cả timeline và mô phỏng (mục 3)

Hai bảng chia nhau chiều cao để canvas còn khoảng 40%:

- 1366×768: canvas từ 33 px lên 253 px.
- 1280×720: canvas từ 10 px lên 233 px.

## 3. Các thẻ tự né nhau (mục 4)

- Khối số liệu, chú thích và thẻ hướng dẫn tự dời xuống dưới bảng nếu bảng bị kéo đè lên góc của chúng.
- Thẻ hướng dẫn tự giới hạn chiều cao để không lấn xuống timeline hoặc bảng bên dưới.
- Thẻ hướng dẫn mà bạn đã tự kéo đi chỗ khác thì giữ nguyên chỗ.

## 4. Test tour chập chờn (mục 5)

- Nguyên nhân thật: lệnh "Thêm điểm dừng tour" **lặng lẽ không làm gì** nếu canvas chưa sẵn sàng (ngay sau khi tải trang, lúc máy bận).
- Giờ lệnh chờ canvas. Nếu canvas vẫn không có thì báo cho người dùng.
- Test cũng chờ từng điểm dừng xuất hiện trước khi làm bước tiếp.

## 5. Điện thoại (mục 6)

- Timeline và mô phỏng thay phiên nhau: mở bảng này thì bảng kia đóng. Màn hình rộng vẫn mở được cả hai.
- Trên màn hình cảm ứng, nút, tab và tay kéo cao tối thiểu 40 px. Trước đây phần lớn chỉ 28 px, tay kéo chiều cao timeline chỉ 9 px.
- "Add keyframe" đã được dịch.

## 6. Mở app nhanh hơn (mục 7)

- 500 icon "fa-" (khoảng 400 KB) được tải riêng, song song với app. Icon, thư viện hình và block 3D tự vẽ lại khi icon tới. Xuất file sẽ chờ icon tải xong.
- Các hộp thoại chỉ tải khi mở lần đầu, hoặc khi trình duyệt rảnh.
- Gói chính: 1.363 KB → 891 KB.
- Thời gian tới khi canvas sẵn sàng (CPU giả lập chậm 4 lần): 2,17 s → 2,05 s.

## 7. CI (mục 8)

- E2E chạy trên **bản build production**, cho cả desktop, tablet và điện thoại.
- Thêm hai test cùng sửa trực tiếp (chạy với API).
- Test lỗi được chạy lại một lần; nếu lần sau qua thì được báo là "flaky" thay vì làm đỏ cả lượt chạy.
- Unit test có thêm kiểm tra bản dịch (`npm run i18n:check`): mọi chuỗi đều có tiếng Việt, và không chuỗi nào bị dịch hai kiểu.
  - Kiểm tra này đã tìm ra một lỗi cũ: bộ lọc ngày trong nhật ký quản trị hiện "Gửi tới" thay vì "Đến". Đã sửa.
- Mình không chạy được GitHub Actions thật ở đây; đã kiểm tra cú pháp YAML và chạy thử với `CI=1`.

## Kiểm tra

- tsc và build đều qua.
- 425 unit test qua (17 test mới).
- Server: 156 test qua.
- E2E: 72 test qua (desktop, tablet, điện thoại).
- Cùng sửa trực tiếp: 2/2 qua.
