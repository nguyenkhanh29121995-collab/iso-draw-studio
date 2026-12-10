# Iso Draw Studio 1.24.1 — bản sửa lỗi

## Phạm vi
- Hover 3D của dòng bảng sử dụng phép biến đổi tọa độ DOM đã có trong renderer.
- Thông báo nổi cho Live Rooms, sửa bố cục tiêu đề và checkbox quản trị.
- Thêm KPI hệ thống từ API hiện có và số liệu CPU lấy mẫu từ tiến trình Node.js, không phải CPU toàn máy chủ/container quota. 100% là một lõi. CPU có thể trống trước khi lấy được mẫu đầu tiên.
- Ctrl/Cmd+S chặn Save As mặc định của trình duyệt trong editor; giữ phím tắt nhập liệu khác. Không thay đổi quyền lưu.
- DBML: bảng sao chép tự nhận tên duy nhất (hậu tố _2, _3…), khóa riêng; hai khai báo cùng tên và schema được báo lỗi đỏ. Khi có duplicate trong code, các chỉnh sửa canvas tác động tới DBML được chặn để bảo toàn sơ đồ gần nhất; sửa khai báo trong code trước. Hai schema khác nhau được phép trùng tên.
- Không thêm migration DB; không đổi cấu hình Docker hay volume dữ liệu.

## Kiểm thử tại môi trường chỉnh sửa
- Đã chạy sáu tình huống hồi quy logic DBML trực tiếp trên source TypeScript bằng Node và TypeScript transpile hook: sao chép, xóa sao chép, xóa legacy duplicate, đánh dấu lỗi khai báo trùng, rename xung đột, sửa code để khôi phục.
- Đã kiểm tra cú pháp TypeScript 15 file thay đổi/thêm: không có lỗi parser. Đây không phải full typecheck hoặc build.
- Thêm `tests/core/dbml-duplicates-v1241.test.ts` cho Vitest.
- Chưa chạy full build, Vitest/Playwright hoặc kiểm tra GUI trên Chrome thật vì dependency npm cần thiết chưa có sẵn trong môi trường, npm ci offline báo ENOTCACHED. Cần xác nhận lại trên môi trường triển khai có dependency.

## Triển khai
Sao lưu DB/project trước khi nâng cấp. Giữ nguyên `.env`, tên Compose project và volume hiện tại. Tại thư mục source đã cập nhật:

```bash
docker compose up -d --build
```

Không dùng `docker compose down -v`.

## Checklist UAT
1. Orbit 3D nhiều góc, di chuột từng dòng bảng, kiểm tra đúng cột/connector được highlight.
2. Admin → System → Live Rooms → Save now: thông báo không thay đổi tọa độ bảng. Thử trường hợp lỗi và dark mode.
3. Đối chiếu CPU/RSS/heap với tiến trình Node, kiểm tra các KPI cập nhật; đối chiếu bảng storage, lưu ý row count PostgreSQL là ước tính.
4. Kiểm tra icon/label, checkbox ở desktop và mobile.
5. Ctrl+S / Cmd+S khi focus canvas, DBML, inspector, form; browser không mở Save As; kiểm tra cloud/local save và quyền read-only.
6. Copy một bảng DBML, kiểm tra hậu tố và key khác nhau; xóa bản sao, giữ bảng gốc và relationship. Nhập hai khai báo cùng tên để thấy lỗi đỏ; sửa một tên để cập nhật sơ đồ. Kiểm tra project cũ có duplicate key.
