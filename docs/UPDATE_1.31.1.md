# Iso Draw Studio 1.31.1: ổn định và tốc độ vẽ

## Cần biết khi nâng cấp

- **Triển khai server và client cùng lúc.**
  - Client mới gửi `cv=2` khi kết nối presence.
  - Server mới chỉ cho phép cùng sửa trực tiếp với client đã gửi `cv=2`.
  - Tab cũ (1.30 hoặc 1.31.0) vẫn thấy người khác đang xem, nhưng không được cùng sửa. Tab đó nhận thông báo "Iso Draw Studio vừa được cập nhật. Hãy tải lại trang để tiếp tục cùng sửa trực tiếp."
- Lý do: từ 1.31, các bước mô phỏng được lưu thành từng mục riêng. Một tab 1.30 ghi đè cả danh sách có thể xoá mất phần người khác vừa sửa.
- Không cần di chuyển dữ liệu.

## Thay đổi

1. **Chặn client cũ khỏi chế độ cùng sửa.**
   - Hằng số `COLLAB_MODEL = 2` có ở cả `src/collab/ymodel.ts` và `server/src/ymodel.ts`.
   - Một test kiểm tra rằng client và server luôn khớp nhau.
2. **Viền mô phỏng được vẽ theo lô (instancing).**
   - Viền focus, vòng "đang khởi động" và đường nối được vẽ dần trước đây dùng mỗi đoạn một mesh.
   - Giờ mỗi màu chỉ dùng một mesh.
   - Số draw call mỗi khung hình (Chromium, GL phần mềm), so với 1.31.0:

     | Mẫu | 1.31.0 | 1.31.1 |
     |---|---|---|
     | Cache, bước 4 | 558 | 104 |
     | Quá tải, bước 4 | 452 | 300 |
     | Hash ring, bước 2 | 465 | 363 |

   - Ảnh chụp trước và sau giống nhau.
3. **Không cache khung hình.** Tính một khung chỉ mất 2–3 µs, nên cache không đem lại lợi ích thấy được mà lại thêm rủi ro.
4. **Sửa 3 test vốn đã lỗi từ trước:**
   - zoom canvas,
   - ảnh mẫu subprocess-peek,
   - lịch bảo trì phía server.

## Kiểm tra

- tsc và build đều qua.
- 397 unit test qua.
- Server: 156 test qua, 7 bỏ qua, 0 lỗi.
- E2E offline: 70 qua, 0 lỗi.
- Cùng sửa trực tiếp giữa 2 trình duyệt qua API: 2/2 qua.

**Chưa đo được:** thời gian khung hình trên GPU thật và trên điện thoại thật. Container này chỉ có GL phần mềm (khoảng 51–63 ms mỗi khung ở 1.31.1, 59–68 ms ở 1.31.0). Giảm draw call thường có tác dụng rõ nhất trên điện thoại và máy dùng GPU tích hợp. Nên đo lại bằng Chrome DevTools > Performance trên thiết bị thật.
