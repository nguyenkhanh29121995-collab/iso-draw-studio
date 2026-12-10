# Iso Draw Studio 1.37.1

Chỉ thay đổi phía client. Không đổi dữ liệu, không đổi server.

Các số đo dưới đây lấy trên một trang 1.000 khối, dùng renderer thật.

| Việc | Trước | Sau |
|---|---|---|
| Số tam giác được vẽ | 849.000 | 488.000 (-43 %) |
| Thời gian dựng trang | 2,5 s | 1,4 s |
| JavaScript khi zoom 2D | 2,4 s | 1,3 s (-45 %) |
| Số lệnh vẽ khi kéo 50 khối | 2.104 | 156 |

## 1. Khối nhẹ hơn mà nhìn vẫn như cũ

**Trước đây:** góc bo luôn dùng 12 điểm cho mỗi đường cong, dù góc to hay nhỏ.

**Bây giờ:** số điểm tính theo độ dài đường cong.
- Góc bo của khối thường dùng 4 điểm.
- Đám mây và viên thuốc lớn vẫn giữ 12 điểm.
- Khối kiểu phác thảo (sketch) cũng giữ 12 điểm, vì nét bút chì của nó cần nhiều cạnh ngắn để trông run tay.

Ngoài ra:
- Hình trụ giảm từ 40 xuống 32 mặt.
- Vòng trên hình trụ giảm từ 6×48 xuống 4×32.

**Đã kiểm tra:**
- So ảnh ở zoom 220 %: giống bản cũ.
- Các bài test hình ảnh vẫn đạt.

## 2. Dựng trang nhanh hơn 40–45 %

**Nguyên nhân chậm:** bước tính đường viền của khối tốn thời gian nhất, vì nó băm từng đỉnh thành chuỗi chữ.

**Cách sửa:**
- Đường viền được nhớ lại theo nội dung hình. Các khối cùng hình, cùng cỡ chỉ phải tính một lần.
- Bản dựng chính thức không còn đọc log biên dịch shader. Việc đọc log bắt trình duyệt phải chờ driver GPU.

## 3. Zoom 2D mượt hơn

**Thước kẻ:**
- Trước đây, mỗi lần vẽ số lên thước, trình duyệt phải tính lại style của cả trang. Khi 1.000 nhãn đang di chuyển, việc này tốn khoảng 10 ms mỗi khung hình.
- Giờ thước được vẽ ở canvas ẩn rồi chép vào, nên không còn phải chờ.

**Trang lớn (trên 200 khối):**
- Việc xếp chỗ tiêu đề và tự co chữ đợi đến khi ngừng zoom 140 ms mới chạy.
- Trong lúc zoom, nhãn vẫn đi theo bình thường.

## 4. Kéo khối trên trang lớn nhẹ hơn

**Trước đây:** một khối thay đổi làm cả ô gộp (tile) chứa nó bị tách ra. Mọi khối trong ô đó phải vẽ riêng lẻ, nên lúc kéo có tới khoảng 2.100 lệnh vẽ.

**Bây giờ:**
- Chỉ những khối thay đổi mới tách khỏi lưới gộp.
- Phần còn lại vẫn được gộp.
- Ô được gộp lại khi đã yên.

**Kết quả:** bài kéo 50 khối giảm từ 64 s xuống 42 s.

## Kiểm tra

- Unit: 437 đạt.
- End-to-end: 72 đạt.
- Ảnh so sánh (visual): 8/8 đạt.
