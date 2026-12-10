# Iso Draw Studio 1.37.2

## Đã sửa

**Lỗi:** từ bản 1.37.0, các chấm chạy trên connector (hoạt ảnh luồng) chỉ di chuyển khi rê chuột liên tục trên canvas.

**Nguyên nhân:**
- Bản 1.37.0 giới hạn hoạt ảnh luồng ở 30 khung hình/giây trên trang lớn.
- Điều kiện của giới hạn này được xét sau bước cập nhật vị trí các chấm.
- Vì vậy, khung hình nào không có hoạt ảnh khác thì bỏ qua các chấm.
- Chuột chỉ "đánh thức" được chúng nhờ hiệu ứng nhấc khối khi rê qua.

**Cách sửa:** xét điều kiện trước khi cập nhật vị trí chấm.

## Kiểm tra

Bài test mới `e2e/flow-idle.spec.ts`: không động vào chuột, các chấm vẫn phải tự chạy.
- Chạy trên trang 12 khối và trang 400 khối.
- Trên bản 1.37.1, cả 2 bài đều lỗi; trên bản này, cả 2 đều đạt.

Kết quả chung:
- Unit: 437 đạt.
- End-to-end: 74 đạt.
