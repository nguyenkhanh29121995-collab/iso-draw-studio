# Iso Draw Studio 1.39.1 — Thanh công cụ không còn nhảy ra góc

**Lỗi:** click vào một khối nằm gần mép trên khung nhìn thì thanh công cụ nhỏ màu đen (Nhân bản, Sửa chữ, Xoá, …) nhảy ra góc trên bên trái hoặc bên phải vùng vẽ, xa khối vừa chọn.

**Nguyên nhân:** khi phía trên khối không đủ chỗ, code cố ý đẩy thanh ra góc vùng vẽ.

**Sửa:**
- Còn chỗ phía trên: đặt thanh phía trên khối như trước.
- Không còn chỗ phía trên: đặt ngay **bên dưới** khối.
- Chỉ khi vùng chọn cao hơn cả khung nhìn: bám mép trên, nhưng vẫn canh giữa theo khối.

Không có thay đổi ở server hay MCP.
