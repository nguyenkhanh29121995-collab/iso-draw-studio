# Iso Draw Studio 1.32.0: ít lượt vẽ hơn, trang lớn mượt hơn, độ nét tự điều chỉnh

Không thay đổi dữ liệu và không cần di chuyển dữ liệu. Có thể triển khai riêng client.

## 1. Gộp lượt vẽ (draw call)

- **Chi tiết lặp lại của block** (người trong đám đông, khe server, vòng của hình trụ, mắt và má của hình người) được vẽ chung thành một mesh instanced cho mỗi màu. Màu sắc và các hiệu ứng (mờ dần, làm nổi bật, cảnh báo đỏ) vẫn như cũ.
- **Đường nối:**
  - Bỏ ống "vùng bấm" vô hình. Đường nối được chọn bằng phép tính trên màn hình nên ống này không được dùng, nhưng vẫn tốn một lượt vẽ.
  - Các chấm chạy của một đường nối được vẽ trong một lượt.
  - Các đoạn của cùng một đường nối được gộp chung.
- Số draw call mỗi khung hình:

  | Trường hợp | 1.31.0 | 1.32.0 |
  |---|---|---|
  | Mẫu Cache, bước 4 | 558 | 64 |
  | Mẫu Quá tải, bước 4 | 452 | 82 |
  | Mẫu Hash ring, bước 2 | 465 | 113 |
  | Trang 2000 block | 22.783 | 17.370 |

## 2. Độ nét tự điều chỉnh

- Khi có chuyển động và máy vẽ chậm hơn khoảng 40 khung/giây trong chừng 1 giây, độ phân giải giảm từng bước (mỗi bước ×0,8, thấp nhất 0,6 lần độ nét màn hình và không dưới 1).
- Đứng yên 1,5 giây thì độ nét trở lại đầy đủ. Ảnh chụp và file xuất luôn ở độ phân giải đầy đủ.
- Đo trên màn hình 2× với GL phần mềm: 183 ms còn 61 ms mỗi khung.
- Đồng hồ FPS (bật trong cài đặt) giờ hiện thêm **lượt vẽ GPU** và **độ nét** hiện tại.
- Muốn tắt hoặc bật cưỡng bức: đặt localStorage `isodraw.adaptiveResolution` = `0` hoặc `1`.

## 3. Chỉ vẽ khi cần

Khi đứng yên, canvas chỉ vẽ lại 1 lần mỗi 2 giây (trước đây 4 lần/giây). Ảnh trong block giờ tự báo khi tải xong.

## 4. Trang lớn: bỏ các phép tính bậc hai

- **Tra block theo id** có chỉ mục, nên kiểm tra hiển thị của cả trang không còn O(n²).
- **Xếp chồng block** (block nào đứng trên block nào) chỉ so với các block ở gần qua lưới không gian. Kết quả giống hệt cách cũ: đã kiểm tra trên bố cục ngẫu nhiên có xoay, có block rất lớn và block lỗi kích thước.
- **Điểm nối trên thân block** được nhớ lại. Chỉ tính lại khi block được dựng lại hoặc di chuyển.
- Đo trên trang 2000 block:
  - Phần JavaScript mỗi lần kéo: khoảng 300 ms còn khoảng 60 ms.
  - Mở trang: 5,7 giây còn 4,5 giây.
  - Mỗi lần kéo: 2,3 giây còn 2,0 giây. Phần còn lại là GL phần mềm của môi trường đo; trên GPU thật sẽ nhanh hơn nhiều.
- **Nhập draw.io** 5000 block: 736 ms còn 135 ms. **Xuất SVG** 5000 block: 601 ms còn 320 ms.

## 5. Vì sao không dùng Web Worker

Sau khi sửa thuật toán, file lớn nhất được thử chỉ mất 135 ms để nhập và 320 ms để xuất. Muốn chuyển sang Worker thì phải sao chép cả tài liệu (kèm ảnh) sang luồng khác, và chi phí đó gần bằng phần tiết kiệm được.

## Kiểm tra

- tsc và build đều qua.
- 409 unit test qua (13 test mới).
- Server: 156 test qua.
- E2E: 70 test qua, kể cả 8 ảnh mẫu.
- Cùng sửa trực tiếp: 2/2 qua.
- Ảnh các mẫu mô phỏng trước và sau trùng khớp.

**Chưa đo trên GPU thật hay điện thoại thật.** Hãy bật đồng hồ FPS trên máy thật để xem số lượt vẽ, độ nét và thời gian mỗi khung.

## Việc lớn còn lại cho trang rất lớn

Trang 2000 block vẫn còn khoảng 17.000 lượt vẽ, vì mỗi block có thân, viền và icon riêng. Muốn giảm tiếp thì phải gộp các block giống nhau giữa nhiều block khác nhau (batching tĩnh cho những block đang không thay đổi). Đây là thay đổi kiến trúc lớn, nên làm thành một bản riêng.
