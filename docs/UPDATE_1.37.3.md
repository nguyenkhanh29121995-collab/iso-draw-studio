# Iso Draw Studio 1.37.3 — Chuyển 3D ⇄ 2D không còn khựng và nhảy label

## Lỗi được báo

Phép đo của bạn dùng rAF recorder, MutationObserver và PerformanceObserver:
- Ngay sau khi bấm chuyển 3D → 2D, trang bị treo 260–290ms (hai long task 79ms và 179ms).
- Sau đó tween camera dồn cả quãng thời gian bị treo vào một bước.
- Kết quả: label nhảy 135px, rồi 180px, rồi trượt về đúng chỗ trong 500–700ms.
- Chiều 2D → 3D bị y hệt.

## Nguyên nhân 1: lần chuyển nào cũng biên dịch lại toàn bộ shader (5–8 cái)

Phần JavaScript của lần chuyển chỉ khoảng 55ms. Phần còn lại là GPU biên dịch shader. Có hai lý do:

1. **Bóng đổ bật/tắt theo chế độ.** Việc nguồn sáng có đổ bóng hay không nằm trong shader của mọi vật liệu, nên đổi nó là phải biên dịch lại tất cả.
   - **Cách sửa:** giữ bóng đổ ở cả hai chế độ.
   - 2D vẫn không có bóng, vì hình phẳng không đổ bóng.
   - Ở 2D, bản đồ bóng chỉ vẽ một lần (rỗng), không vẽ lại mỗi khung hình.
2. **Shader của chế độ vừa rời bị xoá** cùng các khối của nó, nên khi quay lại phải biên dịch lại.
   - **Cách sửa:** giữ lại một vật liệu đại diện cho mỗi shader (vài chục cái, giải phóng khi đóng canvas).

**Kết quả:**
- Số shader biên dịch mỗi lần chuyển: từ 5–8 xuống 0.
- Khung hình đầu sau khi bấm: từ 96–102ms xuống 43–64ms (đo trên GPU phần mềm của máy test).

## Nguyên nhân 2: tween camera bù cả thời gian bị treo

**Trước đây:** bước tween tính theo thời gian từ khung hình trước (tối đa 50ms). Vì vậy khung đầu sau lần treo đi 45% quãng, trong khi bước bình thường chỉ khoảng 15%.

**Bây giờ:** mỗi bước tối đa bằng 1,25 lần thời lượng khung hình trung bình gần đây. Máy chậm đều thì trung bình cũng lớn theo, nên tween không bị chậm đi.

## Đã kiểm chứng thêm

- Mỗi label được vẽ đúng chỗ camera của chính khung hình đó chiếu ra (lệch 0px). Vậy cú nhảy là do bước camera, không phải do label vẽ trễ một nhịp.
- 55 label vẫn được tạo lại khi chuyển chế độ, vì giới hạn kích thước label ở 3D và 2D khác nhau. Việc này chỉ tốn vài ms.

## Kiểm tra

Bài test mới `e2e/mode-switch.spec.ts` có hai bài, cả hai đều lỗi trên 1.37.2:
- Sau khi đã ghé mỗi chế độ một lần, chuyển chế độ không biên dịch shader nào.
- Sau một lần treo 280ms, bước camera đầu tiên không lớn hơn một bước bình thường.

Kết quả chung:
- Unit: 437 đạt.
- End-to-end: 76 đạt.
- Ảnh so sánh 3D và 2D: không đổi.
