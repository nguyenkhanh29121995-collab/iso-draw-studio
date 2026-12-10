# Iso Draw Studio — Hướng dẫn sử dụng (tóm tắt)

Bản đầy đủ nằm trong tài liệu đi kèm. Trong tool, mở bản này tại **⋯ → Hướng dẫn sử dụng** hoặc biểu tượng quyển sách trên tool rail. Giao diện và guide có cả English — đổi trong Settings → Language.

## Giới thiệu — Làm quen giao diện

1. Top bar: tên dự án, Undo/Redo, bố cục tự động, Group, Tìm kiếm, 2D/3D, xoay góc nhìn, Present, Share, menu ⋯.
2. Tool rail bên trái: chọn, chữ nhật, hình thoi, chữ, đường nối, container, ảnh, ghi chú.
3. Thư viện Shapes: hơn 200 khối trong 14 nhóm (Cloud, Data, Security, Basic, Arrows, Flowchart, BPMN, UML, Network, Mockup/UI…), có ô tìm kiếm và Scratchpad.
4. Bảng bên trái có ba tab Shapes / Layers / Comments (nút Layers trên tool rail hoặc Alt+L mở thẳng tab Layers). Bên phải là bảng Định dạng (Inspector: Style / Text / Arrange / Data…); tab không đủ chỗ nằm trong nút ⋯ cuối hàng tab. Màn hình hẹp hơn 1440 px chỉ mở một bảng bên mỗi lần — tắt trong Settings nếu muốn mở cả hai.
5. Dưới canvas: các tab trang, zoom, vừa khung, lưới (khi thiếu chỗ, các nút phụ gom vào nút ⋯ cạnh zoom); minimap thu gọn thành nút Bản đồ ở góc phải.

## Bước 1 — Cài đặt và mở tool

1. Cần Node.js 20+. Giải nén dự án, mở terminal trong thư mục iso-draw-studio.
2. Chạy npm install (một lần), rồi npm run dev và mở http://localhost:5173.
3. Lần đầu có sẵn dự án mẫu 3 trang để làm quen; mọi thay đổi tự lưu vào trình duyệt (Ctrl+S để lưu ngay).

## Bước 2 — Tạo trang

1. Bấm + trên thanh trang để thêm trang trắng, hoặc From template để chọn mẫu.
2. Bấm lần nữa vào tab trang đang mở để đổi tên, nhân bản, di chuyển, xóa.
3. Bấm tên dự án trên top bar để tạo, mở, đổi tên hoặc nhân bản dự án. Mọi thay đổi tự lưu.

## Bước 3 — Thêm khối

1. Kéo khối từ thư viện thả vào canvas (thả vào container thì khối thuộc container đó).
2. Hoặc bấm khối trong thư viện để thêm vào giữa màn hình.
3. Hoặc chọn công cụ R / D / T / F rồi kéo trên canvas để vẽ đúng kích thước.
4. Double-click chỗ trống để hiện bảng 16 khối hay dùng.
5. Double-click (hoặc F2) để gõ tên; Shift+Enter để thêm phụ đề.

## Bước 4 — Chọn, di chuyển, sắp xếp

1. Bấm để chọn, Shift+bấm để chọn thêm, kéo trên chỗ trống để quét chọn.
2. Kéo để di chuyển; khối tự bắt vào lưới, vào mép khối khác và vào đường gióng.
3. Kéo 8 nút vuông để đổi kích thước, chấm tròn phía trên để xoay. PageUp/PageDown nâng/hạ 3D.
4. Ctrl+G group, Ctrl+Shift+G ungroup, Ctrl+L khóa. Tab Arrange để căn lề và chia đều.
5. Q/E hoặc giữ chuột phải kéo để xoay góc nhìn; phím 3 chuyển 2D/3D.

## Bước 5 — Nối các khối

1. Rê chuột lên khối → kéo một mũi tên xanh sang khối khác.
2. Bấm mũi tên xanh để chọn loại khối cần tạo và nối.
3. Chọn đường: kéo 2 đầu để nối lại, kéo chấm giữa đoạn để uốn, double-click để gõ nhãn.
4. Chuột phải vào đường để đổi kiểu (vuông góc/thẳng/cong), mũi tên, nét, hiệu ứng chạy.

## Bước 6 — Định dạng

1. Inspector tab Style: màu, viền, bóng, độ dày 3D, độ nâng, glow, trạng thái, icon.
2. Tab Text: tiêu đề, phụ đề, cỡ chữ, vị trí nhãn. Tab Data: tooltip, tag, link, thuộc tính.
3. Chuột phải vào khối: hàng màu đổi nhanh, menu con Format / Arrange / Select / Change shape…
4. Ctrl+Shift+C / Ctrl+Shift+V copy và dán kiểu. Ctrl+Alt+E sửa style dạng JSON.

## Bước 7 — Container, swimlane, bảng, layer

1. Chọn vài khối → chuột phải → Wrap in container (Ctrl+Alt+G).
2. Swimlane: tab Lanes để đổi tên, chiều cao, thêm/xóa lane.
3. Table: tab Columns; hoặc dán CREATE TABLE vào hộp Import để vẽ ERD tự động.
4. Layers: + thêm layer, bấm tên để vẽ trên layer đó, con mắt ẩn/hiện, ổ khóa chống sửa.

## Bước 8 — Ghi chú, thước đo, đường gióng

1. Phím K (công cụ Comment) rồi bấm vào khối hoặc chỗ trống; gõ nội dung, Ctrl+Enter để đăng.
2. Bấm ghim vàng để trả lời, Resolve, sửa hoặc xóa. Tab Comments liệt kê mọi luồng.
3. Ở 2D có thước đo (Alt+R). Kéo từ thước trên xuống / thước trái sang để tạo đường gióng.
4. Kéo đường gióng để dời; kéo về thước hoặc double-click để xóa. Khối tự bắt vào đường gióng.

## Bước 9 — Bố cục, tìm kiếm, lịch sử

1. Ctrl+Shift+L bố cục phân tầng; chuột phải → Auto layout cho Tree, Radial, Circle, Grid, Organic.
2. Ctrl+F tìm theo tên, #tag, ID, thuộc tính; có thể tìm trên mọi trang.
3. Ctrl+Alt+H mở History: bấm một bước để quay lại đúng thời điểm đó.

## Bước 10 — Nhập / xuất

1. Ctrl+O: nhập draw.io, Mermaid, CSV, SQL, JSON hoặc ảnh — luôn thành trang mới.
2. Ctrl+E: xuất PNG, SVG, PDF, HTML viewer, draw.io, JSON.
3. Chỉ cần một phần? Chọn khối → chuột phải → Export selection hoặc Copy as image.

## Bước 11 — Trình chiếu

1. Tab Data → Interactions: cài hành động khi click/hover (highlight, focus, go to page…).
2. Bấm Present (Ctrl+Enter). Dùng ← → chuyển trang, nút ▶ chạy hiệu ứng, nút mục tiêu để tour tự động.
3. Esc để thoát; sơ đồ không bị sửa trong lúc trình chiếu.

## Bước 12 — Tài khoản, đồng bộ, chia sẻ

1. Chạy kèm server (docker compose up, rồi mở http://localhost:8787). Không có server thì tool vẫn chạy, lưu trong trình duyệt.
2. Bấm Sign in trên top bar → Create one để tạo tài khoản. Từ đó dự án tự đồng bộ lên server (chip Synced).
3. Share → Chia sẻ…: thêm người hoặc cả nhóm (Chỉ xem / Được sửa / Được quản lý), và tạo link Can view (mở không cần đăng nhập) hoặc Can edit (người nhận đăng nhập là sửa được), có hạn dùng, thu hồi được. Xem thêm Bước 21.
4. Share → Version history…: đặt tên phiên bản, xem các bản tự lưu mỗi 10 phút, Restore để quay lại.
5. Nhiều người cùng sửa (v1.13, Yjs): thay đổi của mọi người tự gộp — người này đổi tên khối, người kia đổi màu hay kéo chính khối đó thì cả hai đều giữ. Hai người gõ cùng lúc vào cùng một ô chữ (tên khối, phụ đề, nhãn, tooltip, bình luận, giá trị Data) thì giữ chữ của cả hai, con trỏ của bạn không bị nhảy. Với thuộc tính không phải chữ (màu, vị trí…), ai đổi sau thì giữ giá trị đó — không có hộp thoại hỏi. Mất mạng vẫn sửa được: chip trên cùng hiện *Local*, thay đổi giữ trên máy và tự gộp khi có mạng lại. Hộp *Load their version / Keep mine* chỉ còn xuất hiện trong trường hợp hiếm: máy này có thay đổi cũ chưa gửi từ trước bản 1.13 và trong lúc đó người khác đã sửa. Từ v1.15: khi một người đang kéo khối, người khác thấy khối di chuyển theo ngay nhưng chỉ vị trí lúc thả mới được lưu; ảnh chèn vào được lưu một lần trên máy chủ và tự hiện ở máy người khác (có thể trễ một chút với ảnh vừa thêm).
6. Đăng nhập nhanh bằng Google / Facebook / GitHub nếu server đã cấu hình (nút hiện trong hộp thoại Sign in). Đang là Guest mà đăng nhập thì toàn bộ project Guest chuyển theo.
7. Bấm vào chip "N online" góc trên-trái canvas để mở bảng hoạt động: ai vừa vào/ra, ai vừa sửa gì (kèm giờ). Con trỏ và vùng chọn của người khác hiện trực tiếp trên canvas.
8. Nhãn tên và badge (load %, DOWN): chọn khối rồi kéo nhãn/badge để đặt lại vị trí (2D lẫn 3D, lưu vào sơ đồ, undo được); kéo ô vuông nhỏ màu teal ở góc để chỉnh cỡ. Nhấp đúp nhãn để sửa chữ.
9. Sign out sẽ xoá dữ liệu tạm trên trình duyệt này và tải lại trang — project vẫn an toàn trên server theo tài khoản.
10. Quên mật khẩu: bấm Forgot password? trong hộp Sign in — link đặt lại gửi qua email (hoặc nằm trong docker compose logs app nếu server chưa cấu hình SMTP_URL). Đổi mật khẩu trong hộp Account.
11. Ctrl+K mở command palette: gõ để chạy lệnh, nhảy tới trang, chọn khối theo tên, hoặc chèn bất kỳ shape nào trong thư viện.
12. Cùng sửa trực tiếp: thao tác của người khác hiện lên màn hình bạn sau ~0.1 giây qua WebSocket, kèm con trỏ và bảng hoạt động. Đang kéo khối mà người khác sửa thứ khác thì Ctrl+Z chỉ hoàn tác thao tác của bạn.
13. Import hạ tầng: dán docker-compose.yml hoặc manifest Kubernetes vào hộp Import (Ctrl+O) — tự dựng sơ đồ có nhóm namespace, mũi tên depends_on / Ingress→Service→Deployment.
14. **Mô phỏng theo bước** (v1.29–1.31): ⋯ → Trình chiếu → Mô phỏng… mở panel dưới canvas. Mỗi bước có tiêu đề, thời lượng, nhãn, giải thích; tab *Thay đổi* đặt trạng thái / % tải / nhãn cho khối và kiểu đường cho connector đang chọn; tab *Luồng* gửi gói tin chạy dọc các đường nối đã chọn; *Lưu góc nhìn* ghi camera cho bước. Xem trước và tua **không sửa sơ đồ**; mọi thao tác sửa bước đều undo/redo được. Gói tin đi trọn tuyến, bị chặn ở đường đứt/khối hỏng, xếp hàng trước khối quá tải; khối được nhấn có viền phát sáng; khối xuất hiện theo kiểu chọn được (rơi xuống, bật lên, hiện dần, **đường nối chạy tới rồi mới hiện**). Trình chiếu: ←/→ chuyển bước, Space phát/tạm dừng. Nút *Video* quay cả mô phỏng. Ba mẫu: *Quá tải và mở rộng*, *Cache và cơ sở dữ liệu*, *Hash ring và hàng đợi*.
    - *Từ v1.31:* gõ chữ trong một ô là **một bước hoàn tác** cho cả lượt gõ. Dải bước: **kéo mép phải** một bước để đổi thời lượng (hoặc focus mép rồi ←/→), **kéo vạch** dưới bước để dời thời điểm của thay đổi / luồng, **kéo bước** để đổi thứ tự (cảm ứng: chạm giữ rồi kéo; bàn phím: Alt + ←/→, hoặc nút ‹ › ở đầu khung chỉnh). Mỗi thay đổi có ô *Xảy ra lúc*, mỗi luồng có *Từ*/*Đến*. Tab *Luồng*: chọn đường nối theo thứ tự nào cũng được (tự xếp thành tuyến theo chiều mũi tên) hoặc bấm *Vẽ tuyến* rồi bấm lần lượt trên canvas (Enter giữ · Backspace bỏ cái cuối · Esc hủy); tuyến hỏng có cảnh báo đỏ với *Sắp lại thứ tự* / *Vẽ lại*. Viền nhấn ôm theo hình khối (trụ, lục giác…) và bị khối phía trước che; khối *đang khởi động* có vòng xoay vàng và nhãn “Đang khởi động…”; nhãn ghim tránh badge % / DOWN. Nhóm khối **Mô phỏng** trong thư viện: Vòng, Khối chờ (nét đứt), Bệ đỡ, Bảng số liệu. Ba mẫu mô phỏng hiện chữ theo ngôn ngữ ứng dụng. Hai người cùng sửa một mô phỏng (bước khác nhau, hoặc phần khác nhau của một bước) đều giữ được phần của mình. Sơ đồ nhúng (`&embed=1`) có nút *Phát mô phỏng*; thêm `&play=1` để tự phát.
15. Thuyết trình fly-through: căn khung hình rồi mở mũi tên ▾ cạnh nút Present → Thêm điểm dừng tour để lưu một điểm dừng camera; Tour… trong cùng menu để sửa/sắp xếp và bấm Play — mũi tên/Space chuyển cảnh, nút đồng hồ tự chạy 4 giây/cảnh.
16. Dữ liệu sống: Inspector → Data → Live refresh — nhập URL JSON + chu kỳ; badge %, trạng thái DOWN/UP, màu, tiêu đề tự cập nhật theo từng lần poll.
17. Trang >300 khối tự chuyển chế độ nhẹ (bỏ viền mực, vệt sáng, mặt nhân vật) để giữ mượt; dưới ngưỡng thì trở lại đầy đủ.
18. Cài như ứng dụng (PWA): mở bản chạy production rồi dùng Install của trình duyệt — vào được cả khi offline. Trên tablet/điện thoại: chụm để zoom, hai ngón để kéo, chạm-giữ để mở menu.
19. Xác minh email: tài khoản email/mật khẩu nhận link xác minh (nếu server có SMTP); chưa xác minh thì chưa tạo được link chia sẻ. Bấm Resend trong hộp Account nếu cần.
20. Admin: đặt ADMIN_EMAILS trên server để hiện nút Admin panel trong hộp Account — xem thống kê, danh sách user, bật/tắt tài khoản.
21. Shape riêng: nút Add SVG shapes… cuối panel thư viện — file SVG/PNG thành shape trong mục My shapes, kéo ra canvas như shape thường.
22. Template: hộp From template giờ có ảnh xem trước thật từng mẫu, thêm mẫu Kubernetes Deployment và CI/CD Pipeline.
23. Xuất video tour: hộp Tour → Export video (đang ở 3D) — tool tự bay qua các điểm dừng và lưu file WebM để gửi đi.
24. Mời cộng tác: hộp Share → nhập email → Send invite; người nhận được mail kèm link mở thẳng sơ đồ (hạn 30 ngày).
25. Hộp Projects có ô tìm kiếm và nút ghim ★ để project hay dùng luôn nổi lên đầu.
26. AI vẽ sơ đồ: Ctrl+K → "Generate diagram with AI" (hoặc nút trong hộp Import) — mô tả bằng lời, AI dựng thành trang mới. Server cần AI_API_KEY trong .env; key không bao giờ xuống trình duyệt.
27. Project menu → All projects: Của tôi / Nhóm / Được chia sẻ / Trình duyệt này; xóa vào Trash, khôi phục trong 30 ngày.

## Bước 13 — Tính năng nâng cao

1. Editable PNG: xuất PNG có kèm dữ liệu sơ đồ; mở lại file đó (Ctrl+O hoặc kéo thả) là sửa tiếp được, diagrams.net cũng mở được.
2. Placeholder: gõ %ten_thuoc_tinh% trong nhãn để hiện giá trị thuộc tính (tab Data), cùng %page%, %date%, %project%.
3. Container thu gọn: nút −/+ ở góc container hoặc Alt+Shift+C; đường nối tự gắn vào container khi thu gọn.
4. Ctrl+H: tìm & thay thế chữ trong nhãn (khớp hoa thường, nguyên từ, cả thuộc tính) — một bước undo.
5. Giữ Shift khi kéo góc để giữ tỉ lệ (hoặc bật Lock aspect ratio), giữ Alt để co giãn từ tâm.
6. Thư viện riêng: Import library… nhận file .isolib.json hoặc thư viện draw.io (.xml); nút tải xuống ở mỗi thư viện để xuất (Shift+click: định dạng draw.io).

## Bước 14 — Lưu thao tác & kiểu Anime

1. Mọi thao tác được lưu tự động: nhấn F5 hoặc đóng tab rồi mở lại — sơ đồ, trang đang mở, vùng chọn, camera và TOÀN BỘ lịch sử Undo/Redo trở lại như cũ.
2. Lịch sử đầy đủ nằm trong IndexedDB của trình duyệt (nén dạng delta), nên Ctrl+Z lùi được qua cả các phiên làm việc trước.
3. Khối 3D mặc định vẽ theo phong cách isometric anime: đổ bóng cel 4 bậc, viền mực quanh khối, vệt sáng ở góc mặt trên, nhân vật có mắt và má hồng.
4. Muốn kiểu cũ: Settings → 3D shape style → Paper (soft).
5. Thư viện có 513 khối / 33 nhóm, thêm: E-commerce & Logistics, Transport, Buildings & City, Nature & Weather, Energy & IoT, Charts & Infographic, Education & Science, Symbols & Badges, Kubernetes, DevOps, AI & Agents, ERD, Mind map, Sticky notes, Floor plan…

## Bước 15 — Làm việc nhóm & tổ chức (v1.12)

- **@nhắc tên trong bình luận**: gõ `@` trong ô bình luận để chọn người cùng dự án (↑/↓, Enter).
  Người được nhắc thấy số đỏ trên **chuông** ở thanh trên cùng ngay lập tức (và nhận email nếu máy chủ
  có SMTP). Bấm vào thông báo để mở đúng dự án, đúng trang và đúng bình luận.
- **Mẫu & thư viện của tổ chức**: admin phát hành ở *Trang quản trị → Khối & mẫu → Mẫu & thư viện tổ chức*.
  Mẫu xuất hiện đầu tiên trong *Trang mới từ mẫu* (mục “Của tổ chức”); thư viện hiện thành mục có nhãn
  **Tổ chức** trong thư viện khối. Có thể giới hạn theo nhóm người dùng.
- **Nhúng sơ đồ vào trang khác** (Confluence, trang nội bộ…): *Chia sẻ → Link chỉ xem → `</> Nhúng`*
  sao chép mã `<iframe>`. Bản nhúng chỉ xem, không đụng tới dữ liệu của trình duyệt người xem.
  Admin bật/tắt và giới hạn trang được nhúng ở *Bảo mật → Nhúng vào trang khác*.
- **Xem trước sub-process**: rê chuột lên block có liên kết sang trang khác; trên điện thoại/máy tính bảng
  thì **chạm một lần** — thẻ xem trước có nút **Mở trang**.
- **Trang kiểm tra hiệu năng**: Ctrl+K → “Trang kiểm tra hiệu năng (1.000 khối)”, bật đồng hồ FPS trong Cài đặt
  để đo. Trang trên 600 khối tự chuyển sang chế độ nhẹ (bỏ bóng đổ, độ phân giải vừa phải).

## Bước 16 — Sơ đồ cơ sở dữ liệu (DBML, v1.16)

1. Tạo: *Trang mới từ mẫu → Sơ đồ cơ sở dữ liệu (DBML)*, hoặc **Ctrl+Shift+D** (trên trang cơ sở dữ liệu thì ẩn / hiện ô mã). Bên trái canvas là ô mã DBML (cú pháp của dbdiagram.io); sơ đồ tự vẽ sau mỗi lần gõ.
2. Viết `Table`, cột `[pk, not null, unique, increment, default: …, note: …]`, `indexes`, `Enum`, `TableGroup`, `Note` và `Ref` (`>` nhiều-một, `<` một-nhiều, `-` một-một, `<>` nhiều-nhiều). Lỗi cú pháp hiện ở cuối ô mã và đánh dấu đỏ ở số dòng; sơ đồ giữ nguyên bản đúng gần nhất.
3. Đường nối gắn đúng vào dòng của cột, đầu mút kiểu chân gà. Rê chuột lên một cột: các quan hệ của nó sáng lên và hiện tooltip (kiểu, PK/FK, not null…).
4. Sửa trên canvas cũng ghi vào mã: đổi tên bảng, sửa cột trong tab **Cột** (PK / NN / U), đổi màu đầu bảng, kéo bảng vào/ra nhóm, xoá bảng hay quan hệ, nối dây từ một cột sang bảng khác, đổi đầu mút / màu / nét đứt của quan hệ. Kéo bảng đi chỗ khác thì mã không đổi. Một lần sửa = một bước Undo.
5. Xuất (menu **Xuất** trong ô mã hoặc Ctrl+E): file `.dbml`, sao chép DBML, hoặc SQL cho PostgreSQL / MySQL / SQL Server. Nhập: mở hoặc kéo thả file `.dbml` / `.sql` (SQL được đổi sang DBML).
6. Trang ERD vẽ tay: chọn một bảng → tab **Cột** → *Sửa bảng bằng mã (DBML)* để chuyển cả trang sang dạng mã.

## Bước 17 — CSDL nâng cao: view, lineage, migration (v1.17)

1. **Gõ mã có gợi ý**: tên bảng, cột sau `bảng.`, kiểu dữ liệu, thiết lập trong `[ ]`, toán tử của `Ref` / `Dep` (Ctrl+Space để mở). **Ctrl+click** hoặc **F12** tới chỗ định nghĩa; **F2** đổi tên bảng / cột / enum / nhóm ở mọi nơi (Ref, index, view, lineage, Metadata, records); **Shift+Alt+F** định dạng mã; **Ctrl+/** bật tắt chú thích.
2. **View**: khai báo `DiagramView tên { Tables { … } TableGroups { … } Schemas { … } Notes { * } }` rồi chọn ở ô *Tất cả bảng* phía trên mã — chỉ các bảng đó hiện ra. *+ View mới từ các bảng đang chọn* tự viết khối `DiagramView`.
3. **Cách hiện bảng**: *Đủ cột* / *Chỉ cột khoá* / *Chỉ tên bảng*. Thu gọn từng bảng bằng nút **−** ở góc bảng (hoặc menu chuột phải, Alt+Shift+C); quan hệ của cột bị ẩn gắn vào dòng tiêu đề.
4. **Lineage (luồng dữ liệu)**: `Dep: nguồn -> đích`, khối `Dep tên { a.x -> b.y  note: … }`, hoặc `[dep: <- bảng.cột]` ngay trên cột / bảng. Vẽ bằng nét đứt màu tím có chấm chạy; rê chuột lên một cột để thấy cả chuỗi phía trước và phía sau.
5. **Ghi chú của Ref** hiện thành nhãn trên đường nối (sửa nhãn là sửa `note`). **Thuộc tính tuỳ ý** (`[owner: "data-team"]`, khối `Metadata`) nằm ở tab *Dữ liệu* — sửa ở đó là sửa mã. `records { … }` hiện thành *Dữ liệu mẫu* trong tab *Cột*; ``check: `…` `` hiện dấu **CK**.
6. **Migration**: *Xuất → Script migration…* so mã hiện tại với *Mốc đã lưu*, một trang CSDL khác, hoặc schema dán vào (DBML, SQL, mongosh, CQL, DynamoDB, mapping); ra danh sách thay đổi và script cho PostgreSQL / MySQL / SQL Server / Oracle hoặc MongoDB / Cassandra / DynamoDB / Elasticsearch (xem Bước 18). Bấm *Lưu mốc từ mã hiện tại* sau mỗi lần phát hành.
7. **Tài liệu**: *Xuất → Tài liệu CSDL (HTML hoặc Markdown)* kiểu dbdocs — tìm kiếm, bảng, cột, quan hệ, lineage, dữ liệu mẫu và cả sơ đồ. **Nhập** thêm được `schema.prisma` (Prisma) và `schema.rb` (Rails).

## Bước 18 — Oracle và CSDL NoSQL (v1.18)

1. **Oracle**: *Xuất → SQL — Oracle* ra `NUMBER` / `VARCHAR2` / `CLOB`, `GENERATED BY DEFAULT AS IDENTITY`, ràng buộc có tên (`users_pkey`…), enum và boolean thành `CHECK`. Nhập file `.sql` của Oracle đổi ngược lại thành DBML; migration cho Oracle dùng `ADD ( … )`, `MODIFY`, `DROP TABLE … CASCADE CONSTRAINTS`.
2. **Tạo trang NoSQL**: *Trang mới từ mẫu → Sơ đồ CSDL NoSQL* → chọn **MongoDB**, **Cassandra**, **DynamoDB** hoặc **Elasticsearch**. Loại CSDL nằm ở `database_type` trong khối `Project`; gợi ý kiểu và thiết lập khi gõ đổi theo loại đó.
3. **Document lồng nhau**: viết trường con bằng dấu chấm — `address object`, `address.city string`; mảng document `items object[]` rồi `items[].sku string`; mảng giá trị `tags string[]`. Trên sơ đồ, trường con thụt vào dưới trường cha (có dấu └).
4. **Khoá & index**:
   - Cassandra / ScyllaDB: `[partition key]`, `[clustering key: desc]`, `[static]`; kiểu `list<text>`, `set<uuid>`, `map<text, int>`, `frozen<udt>`.
   - DynamoDB: `[partition key]`, `[sort key]`; index phụ `(a, b) [name: 'GSI1', type: gsi, projection: 'KEYS_ONLY']` hoặc `type: lsi`.
   - MongoDB: `[type: text | 2dsphere | hashed]`, `expireAfterSeconds`, `sparse`… trong `indexes`.
   - Elasticsearch: tham số mapping viết như thiết lập cột (`analyzer`, `format`, `index: false`…); `nested` cho mảng object.
   - Trên bảng: **P** = partition, **S** = sort, **C↓ / C↑** = clustering, **ST** = static.
5. **Xuất**: menu *Xuất* trong ô mã (hoặc Ctrl+E → **NoSQL**): MongoDB mongosh (collection + validator `$jsonSchema` + index), Mongoose, JSON Schema, CQL, DynamoDB CloudFormation / AWS CLI, mapping Elasticsearch.
6. **Nhập**: Ctrl+O rồi dán hoặc mở file — document MongoDB (JSON, Extended JSON, NDJSON: tự suy ra kiểu, trường bắt buộc, document lồng nhau, tham chiếu `x_id`), script mongosh / `$jsonSchema`, Mongoose, CQL, bảng DynamoDB, mapping Elasticsearch. Nút ví dụ *MongoDB* và *CQL* có sẵn trong hộp thoại.
7. **Migration NoSQL**: *Xuất → Script migration…* → ô *Cơ sở dữ liệu* chọn loại NoSQL. MongoDB: `collMod` với validator mới, `$rename`, `$unset`, `$set` điền giá trị mặc định cho trường bắt buộc mới, `$convert` khi đổi kiểu, tạo / xoá index. CQL: `ALTER TABLE ADD / DROP`, `ALTER TYPE ADD`; đổi khoá chính hay kiểu cột thì ghi kế hoạch tạo bảng mới. DynamoDB: `update-table` tạo / xoá GSI. Elasticsearch: `PUT _mapping` cho trường mới, còn lại là kế hoạch index mới + `_reindex`.

## Bước 19 — CSDL: công cụ cho dự án thật (v1.19)

1. **Kiểm tra schema**: nút **⚠** ở chân ô mã (hoặc *Công cụ → Kiểm tra schema*). Danh sách gồm: bảng thiếu khoá chính, khoá ngoại thiếu index (với Oracle còn gây khoá cả bảng khi xoá dòng cha), kiểu khoá ngoại lệch kiểu khoá được trỏ, quan hệ trỏ tới cột không unique, tiền lưu bằng `float` / `double`, `varchar` thiếu độ dài trên MySQL, tên trùng từ khoá SQL hoặc quá dài (Oracle trước 12.2: 30 ký tự), tên viết khác kiểu đa số, index trùng, enum không dùng, bảng không có quan hệ. Bấm một dòng để tới đúng chỗ trong mã; nút bên phải sửa luôn (thêm index, đổi kiểu, đổi tên ở mọi nơi…), mỗi lần sửa là một bước Undo.
2. **Tìm bảng & bảng liên quan**: ô *Tìm bảng hoặc cột…* dưới thanh view — Enter chọn bảng và đưa vào giữa màn hình. Chọn một bảng rồi bấm **Liên quan** (bấm nữa để mở rộng thêm một bước), hoặc chuột phải → *Bảng liên quan → Cách 1/2/3 bước*: chỉ bảng đó và các bảng xung quanh hiện ra. *Tất cả bảng* để quay lại.
3. **So sánh trên sơ đồ**: *Công cụ → So sánh và tô màu thay đổi…* (hộp thoại Migration) → chọn mốc / trang / schema dán vào → **Tô màu trên sơ đồ**. Bảng và cột mới viền **xanh lá**, thay đổi **vàng**, đổi tên **xanh dương**; bảng / cột bị xoá ghi ở thanh phía trên mã. *Tắt so sánh* để bỏ màu.
4. **Đọc database đang chạy** (*Công cụ → Đọc database đang chạy*, hoặc *Nhập → Từ database đang chạy*): chọn PostgreSQL / MySQL / SQL Server / Oracle 12c+ / Oracle 11g, **Copy query**, chạy trong DBeaver / SQL Developer / psql / SSMS, copy toàn bộ kết quả **kèm tên cột** (SQL Developer: Ctrl+A rồi Ctrl+Shift+C; SSMS: Copy with Headers) và dán vào. Ra bảng, cột, khoá chính, unique, index, khoá ngoại (kèm on delete), comment và enum. Có thể đưa vào trang mới hoặc thay mã của trang hiện tại (giữ bố cục). Không cần nhập mật khẩu database.
5. **Code ứng dụng**: *Xuất → Code* (hoặc Ctrl+E → **Mã**):
   - **Entity JPA** (Spring Boot 3 / Hibernate 6, `jakarta.persistence`): mỗi bảng một class, `@ManyToOne` / `@OneToMany` / `@ManyToMany`, enum Java, khoá ghép `@IdClass`, `@CreationTimestamp`; chọn package và Lombok. Tải về file .zip.
   - **Migration Laravel** (tạo cả schema, khoá ngoại `foreignId()->constrained()`), **model Eloquent** (`$fillable`, `$casts`, `belongsTo` / `hasMany` / `belongsToMany` / `morphTo`), **changelog Liquibase**.
   - **Nhập ngược**: Ctrl+O rồi dán / mở file entity `.java` (kể cả `@MappedSuperclass`) hoặc migration Laravel `.php`.
6. **Định dạng migration**: hộp thoại Migration có ô *Định dạng*: **Script SQL**, **Flyway** (tên file `V202612031405__ten.sql`), **Liquibase changelog (YAML)** — mỗi thay đổi một changeSet, **Laravel migration** (có cả `down()`).
7. **Oracle mở rộng**: Xuất / Migration có thêm **Oracle 11g** — cột tự tăng thành `SEQUENCE` + `TRIGGER`, JSON thành CLOB. Thiết lập bảng `[tablespace: 'LOANS_DATA', partition_by: 'RANGE (created_at) INTERVAL (…) (…)', synonym: 'public']` ra `TABLESPACE`, `PARTITION BY`, `CREATE PUBLIC SYNONYM` (chỉ khi `database_type` là Oracle). Nhập DDL Oracle đọc được sequence + trigger, `DEFAULT seq.NEXTVAL`, tablespace, partition và synonym.
8. **Cú pháp thêm**: kiểu nhiều từ `int unsigned`, `double precision`, `character varying(255)`, `timestamp with time zone`; **quan hệ đa hình** `Ref: comments.commentable_id > posts.id [polymorphic: 'Post']` (cột loại suy từ tên: `commentable_type`, hoặc `[polymorphic: 'kind = post']`) — vẽ nét chấm có nhãn, không tạo khoá ngoại khi xuất SQL, Eloquent ra `morphTo` / `morphMany`.
9. **Câu SELECT** (*Công cụ → Câu SELECT cho các bảng*): tích các bảng (bảng đầu là FROM); bảng không nối trực tiếp được JOIN qua bảng trung gian; chọn hệ CSDL và số dòng tối đa.
10. **Dữ liệu mẫu** (*Công cụ → Dữ liệu mẫu*): viết khối `records` cho mọi bảng hoặc bảng đang chọn — họ tên, email, số điện thoại, ngày, số tiền, enum, khoá ngoại trỏ đúng dòng của bảng cha. Xuất SQL biến chúng thành INSERT.
11. **Trợ lý AI** (*Công cụ → Trợ lý AI*, cần cấu hình AI trên server): mô tả thay đổi ("thêm bảng audit_log…"), xem danh sách thay đổi rồi mới **Áp dụng vào mã** (Ctrl+Z để hoàn tác).
12. **Đồng bộ Git** (*Công cụ → Đồng bộ Git*): dán URL file trên GitHub / GitLab (kể cả GitLab tự cài), nhập access token, **Kéo về** / **Đẩy lên**. Nếu file trên repository đã đổi từ lần kéo gần nhất thì không cho đẩy đè — kéo về trước. Token chỉ nằm trong trình duyệt (tuỳ chọn nhớ lâu), không lưu trong sơ đồ.
13. **Schema lớn**: ô mã chỉ tô màu và vẽ số dòng cho phần đang nhìn thấy, mã được phân tích khi ngừng gõ — schema vài trăm bảng gõ vẫn mượt.

## Bước 20 — Kiểm tra sơ đồ & sửa bảng ngay trên canvas (v1.19.1)

1. **Kiểm tra sơ đồ** (Inspector → tab **Vấn đề**): danh sách tự cập nhật khi bạn sửa, chia ba mức:
   - **Lỗi**: tham chiếu hỏng (đường nối mất đầu, layer / khung chứa / trang liên kết không còn, ID trùng).
   - **Cảnh báo**: hai hình đè lên nhau (hình xếp chồng trong 3D thì không tính), hình lòi ra ngoài khung chứa, hai đường nối giống hệt nhau, ô quyết định chỉ có một nhánh, liên kết dữ liệu sai đường dẫn, timeline hỏng.
   - **Gợi ý**: khối chưa có đường nối nào, bước đã nối nhưng chưa có tên, nhánh của ô quyết định chưa có nhãn.
   - Trang CSDL hiện thêm kết quả **Kiểm tra schema** (như nút ⚠ ở khung mã), có nút sửa một chạm.
2. Bấm **Kiểm tra sơ đồ** để kiểm tra thêm **chữ đang hiển thị**: chữ bị tràn khỏi hình, nhãn đè lên nhau (theo đúng hình dạng nhãn trong 3D). Sau đó phần này tự kiểm tra lại mỗi lần bạn sửa; dòng trạng thái ghi giờ kiểm tra.
3. Mỗi mục có **Xem** (chọn và đưa tới hình), nút sửa nhanh khi có (**Xoá đường thừa**, **Đưa vào trong khung**…), và **Ẩn** cho những gì bạn cố ý giữ — mục đã ẩn lưu trong sơ đồ, *Hiện N mục đã ẩn* để xem lại. *Trang này / Tất cả trang* đổi phạm vi.
4. **Sửa bảng trên canvas**: nhấp đúp vào **tiêu đề** bảng để đổi tên bảng; nhấp đúp vào **một dòng** để sửa cột đó, gõ `tên kiểu` (vd. `email varchar(120)`; chỉ gõ tên thì giữ kiểu cũ; tên có dấu cách đặt trong ngoặc kép). Ô nhập nằm đúng trên dòng, cả 2D lẫn 3D.
   - **Enter** lưu, **Esc** huỷ, **Tab / Shift+Tab** sang dòng sau / trước; **Tab ở dòng cuối thêm một cột mới**.
   - Trường lồng nhau (MongoDB `address.city`): chỉ sửa phần cuối; đổi tên `address` thì các trường con đổi theo.
   - Trên trang CSDL thay đổi ghi ngược vào mã DBML (đổi tên cột cập nhật luôn quan hệ, index, records…). Mỗi lần lưu là một bước Undo.

5. **Kéo shape từ thư viện** (v1.19.2): khi rê lên canvas, hình thật hiện ngay chỗ sẽ thả (2D và 3D), khung chứa bên dưới sáng lên. Kéo ra ngoài hoặc Esc để huỷ; giữ Alt để không bám lưới.

6. **Layer của trang CSDL** (v1.19.3): bấm mũi tên cạnh tên bảng để xem các cột (kiểu, PK/FK/NN). Rê chuột lên cột để thấy quan hệ trên canvas, nhấp đúp để sửa cột; gõ tên cột vào ô lọc để tìm.

7. **Dán code vào khung DBML** (v1.19.4): dán cả schema thì sơ đồ tự xếp lại và hiện trọn trên màn hình; dán SQL `CREATE TABLE` thì được đổi sang DBML ngay.

8. **Quản lý mẫu** (v1.19.5, quản trị viên): *Trang quản trị → Khối & mẫu → Mẫu có sẵn* bật / tắt toàn bộ, theo loại hoặc từng mẫu; *Người dùng → Quản lý* và *Nhóm* có mục "Mẫu cho người dùng / nhóm này" để bật / tắt riêng (Kế thừa / Bật / Tắt).

9. **Trang quản trị cho vận hành** (v1.20, quản trị viên):
   - *Project & chia sẻ*: tìm mọi project, **Chuyển…** để đổi chủ (chủ cũ còn quyền sửa / xem / không), đưa vào thùng rác, khôi phục, xoá vĩnh viễn. Tab *Link chia sẻ*: sao chép, thu hồi, dọn link hết hạn.
   - *Người dùng*: **Thêm người** / **Nhập CSV** (cột `email, name, group` hoặc `email, họ tên, nhóm`); tích chọn nhiều người để khoá, đăng xuất, xếp nhóm. *Quản lý* một người: thiết bị đang đăng nhập, **Xem họ được gì**, xoá kèm chuyển project.
   - *Bảo mật & đăng nhập → Đăng nhập công ty (SSO)*: bấm **Entra ID** hoặc **Keycloak** để điền sẵn, dán Issuer URL, Client ID, Client secret; đăng ký **Redirect URI** hiển thị bên dưới ở nhà cung cấp; **Kiểm tra nhà cung cấp**; thêm ánh xạ nhóm; bật “Hiện nút Đăng nhập bằng …”, **Lưu thay đổi**. Người dùng thấy nút đó trong hộp thoại đăng nhập.
   - *AI*: đặt lượt / giờ, lượt / tháng, model; xem ai dùng bao nhiêu.
   - *Bảo trì & email*: bật chế độ bảo trì, đặt giờ bắt đầu / kết thúc → mọi người thấy đếm ngược rồi app chỉ cho xem trong khung giờ đó. **Gửi email thử** để kiểm tra SMTP.
   - *Nhật ký*: lọc theo ngày, **Tải CSV**; tab *Lịch sử cấu hình* để xem đã đổi gì và **khôi phục** cấu hình cũ.

10. **Sắp xếp sơ đồ CSDL theo kiểu** (v1.20.1): bấm *Sắp xếp* ở đáy canvas (hoặc nút Tự sắp xếp trên khung DBML, hoặc chuột phải → *Sắp xếp bảng*) rồi chọn **1** Trái-phải, **2** Pipeline (TableGroup thành từng chặng theo `Dep`), **3** Snowflake (bảng trung tâm ở giữa), **4** Gọn gàng. Trang nhớ lựa chọn; màn hình giữ nguyên mức zoom; Ctrl+Z để quay lại.

11. **Thước đo**: chuột phải canvas → *Ẩn thước đo*, hoặc bấm **×** ở góc thước; bật lại bằng nút thước ở thanh dưới hay **Alt+R**.

12. **Lịch sử phiên bản** (v1.20.2) tải 30 bản mỗi lần; cuộn xuống cuối danh sách để xem bản cũ hơn.

13. **Bảo trì nhanh** (v1.20.2, quản trị viên): bấm nút *Bảo trì* trên đầu Trang quản trị → nhập nội dung, chọn thời lượng → **Bật bảo trì ngay**. Bấm lại để tắt hoặc thêm 30 phút. Muốn hẹn giờ thì dùng mục *Bảo trì & email*. Thông báo chung (banner) mà mọi người phải luôn thấy: bỏ tích *Người dùng được đóng thông báo* ở *Giao diện & thông báo*.

14. **Đăng nhập & kết nối** (v1.20.3, quản trị viên): *Trang quản trị → Thiết lập bảo mật → Đăng nhập & kết nối*. Chọn đầu nối (Keycloak, Google, GitHub, Facebook, LDAP), điền thông tin, **Lưu thay đổi** — hộp thoại đăng nhập hiện nút / tab mới ngay. Với LDAP: bấm *Active Directory* hoặc *OpenLDAP* để điền sẵn, nhập địa chỉ server, tài khoản dịch vụ, Base DN, rồi **Kiểm tra kết nối** (có thể nhập thử tên đăng nhập + mật khẩu của một người) trước khi lưu. Người dùng chọn tab **{tên LDAP}** trong hộp thoại đăng nhập và dùng tài khoản công ty.

16. **Khi hệ thống bảo trì** (v1.20.5, cập nhật v1.21): thanh vàng trên cùng báo thời gian; trong lúc đó mọi nút, menu, phím tắt và ô nhập trên màn hình bị khoá — kể cả nút *Đăng nhập* — chỉ còn kéo để xem và lăn chuột để zoom bản vẽ. Quản trị viên mở địa chỉ app kèm `/?signin` (ví dụ `https://draw.example.com/?signin`) để đăng nhập rồi tắt bảo trì. Hết bảo trì, mọi thứ tự mở lại, không cần tải lại trang.
17. **Thay đổi của quản trị viên có hiệu lực ngay** (v1.20.5): khi tài khoản bị khoá hoặc bị đăng xuất, tab đang mở tự đăng xuất và báo lý do; khi project bị chuyển chủ hoặc bỏ vào thùng rác, project đang mở chuyển sang chỉ xem và có thông báo.
18. **Xuất trang đang xem** (v1.21): *Xuất* → với PDF, HTML, draw.io, JSON chọn **Trang này** (mặc định) hoặc **Tất cả trang**. PNG / SVG luôn là trang đang mở.
19. **Dùng thử không cần tài khoản rồi đăng nhập** (v1.21): mở app lần đầu là một project trống. Vẽ xong, bấm *Đăng nhập* — các project đã vẽ được chuyển vào tài khoản trên server. Đăng xuất thì dữ liệu trên trình duyệt được xoá (đã nằm trên server); đăng nhập ở máy khác mở project gần nhất của bạn.
20. **Đăng nhập SAML** (v1.21, quản trị viên): *Đăng nhập & kết nối → SAML*. Dán *URL đăng nhập của IdP* và *Chứng chỉ ký của IdP*, đặt tên thuộc tính e-mail / tên / nhóm, **Lưu thay đổi**; rồi sao chép *Entity ID*, *Reply URL / ACS* (hoặc đường dẫn *Metadata*) vào IdP (ADFS, Entra ID, Okta…). Hộp thoại đăng nhập có nút *Đăng nhập bằng {tên}*.
21. **Bảo mật thêm** (v1.21, quản trị viên, mục *Bảo mật*): chính sách mật khẩu (độ dài, chữ hoa/thường, số, ký tự đặc biệt), tự đăng xuất sau N phút không thao tác, danh sách IP được vào Trang quản trị. Ở LDAP, mục *Người đã rời khỏi thư mục* → *Tự động khoá* để tài khoản nghỉ việc bị khoá; bấm *Xem trước (không thay đổi gì)* để xem danh sách trước.
22. **Sao lưu tự động và cảnh báo** (v1.21, quản trị viên): *Sao lưu* → *Sao lưu tự động*: chọn thư mục hoặc S3, mỗi bao nhiêu giờ, giữ bao nhiêu bản; *Sao lưu ngay* để thử. *Bảo trì & email* → *Cảnh báo*: e-mail nhận và / hoặc webhook Teams / Slack, ngưỡng CSDL chậm và số lỗi; *Gửi cảnh báo thử* để kiểm tra.

23. **Trang quản trị bản 1.22** (quản trị viên):
    - Menu chia nhóm; gõ vào ô **Tìm cài đặt** (không dấu cũng được, vd. "mat khau") để nhảy tới mục cần.
    - **Người dùng**: tìm theo tên / e-mail, lọc theo nhóm và trạng thái (đã khoá, không hoạt động, chưa từng đăng nhập, chưa bật
      2 lớp…), sắp xếp theo lần hoạt động cuối hoặc dung lượng, **Xuất CSV**. Khi thêm người hoặc đặt lại mật khẩu, tick
      **Mật khẩu tạm** để họ phải tự đặt mật khẩu ở lần đăng nhập tới.
    - **Vai trò**: *Kiểm toán viên* chỉ xem được Trang quản trị; *Hỗ trợ* khoá / mở khoá, đặt mật khẩu, xem project giúp người dùng.
    - **Project & chia sẻ** → nút **Xem**: mở project của người khác ở chế độ chỉ xem (thanh xanh trên cùng, *Quay về project của
      tôi*). Không lưu gì, lần xem được ghi nhật ký.
    - **Trạng thái hệ thống**: danh sách máy chủ, phòng đang sửa chung (*Lưu ngay*, *Đóng phòng*), dung lượng từng bảng CSDL.
    - **Gửi thông báo**: soạn tiêu đề + nội dung, chọn người nhận (mọi người, một nhóm, người hoạt động gần đây), gửi vào chuông
      và / hoặc e-mail.
    - **Giao diện & thông báo → Tổ chức của bạn**: logo, biểu tượng tab, màu nút chính, ghi chú và link điều khoản trên hộp thoại
      đăng nhập.
    - **Tích hợp**: API token cho script / Grafana / Power BI, webhook, SIEM, SCIM (Entra ID, Okta…) — xem `docs/DEPLOY.md`.
24. **Dành cho mọi người dùng** (v1.22): *Tài khoản → Tải dữ liệu của tôi* tải toàn bộ dữ liệu của bạn (một file JSON). Khi dùng gần
    hết dung lượng (mặc định 80%), chuông báo để bạn dọn bớt ảnh, project hoặc lịch sử phiên bản. Nếu quản trị viên cấp mật khẩu tạm,
    lần đăng nhập đầu sẽ yêu cầu đặt mật khẩu riêng — bản vẽ trong lúc đó vẫn được giữ.

25. **Sao lưu & phiên bản** (v1.23, quản trị viên): *Sao lưu → Tải bản sao lưu* lưu một file `.json.gz` (trình duyệt
    lưu dần, dữ liệu lớn đến đâu cũng được). *Khôi phục từ bản sao lưu*: chọn file `.json` hoặc `.json.gz` — trang hiện
    ngày tạo và số tài khoản / project trước khi bạn bấm **Khôi phục ngay**; có thanh tiến độ, và nếu file lỗi thì không
    có gì thay đổi. *Giới hạn → Thưa dần phiên bản tự động cũ* giữ lịch sử gọn: mọi bản trong 24 giờ, mỗi ngày một bản
    trong 30 ngày, rồi mỗi tuần một bản; phiên bản bạn đặt tên luôn được giữ.

## Bước 21 — Project nhóm, quyền xem / sửa / quản lý, người sửa từng trang (v1.24)

1. **Thêm người hoặc cả nhóm**: *Chia sẻ → Chia sẻ…*, gõ tên / email / tên nhóm, chọn quyền rồi chọn trong danh sách
   (hoặc gõ đủ email rồi **Thêm**). Thêm cả nhóm thì ai vào nhóm sau cũng có quyền, ai rời nhóm thì mất quyền.
2. **Ba mức quyền**: *Chỉ xem*; *Được sửa*; *Được quản lý* — sửa, thêm/gỡ người và nhóm, tạo link, chọn người sửa từng
   trang (không xoá được project). Chủ sở hữu làm được mọi việc.
3. **Project nhóm**: *Project → Nhóm → Tạo project nhóm* (đặt tên, chọn nhóm, thành viên được sửa hay chỉ xem). Project
   thuộc về nhóm: trưởng nhóm làm chủ, thành viên tự có quyền, và project vẫn còn khi người tạo rời công ty. Project có
   sẵn: *Chia sẻ → Thuộc về → Nhóm: …*; chọn *Chỉ mình tôi* để đưa về project cá nhân.
4. **Ai được sửa trang này**: bấm tab trang (hoặc chuột phải) → *Ai được sửa trang này…* → *Chỉ những người và nhóm
   tôi chọn*. Người khác có quyền sửa thấy biểu tượng khoá trên tab và nhãn *Trang này chỉ xem*; các trang khác họ vẫn
   sửa bình thường. Chủ sở hữu và người quản lý luôn sửa được mọi trang.
5. **Rời project** được chia sẻ với mình: *Chia sẻ → Rời project*.
6. Được thêm vào project thì chuông báo ngay; bấm vào để mở project.
7. Những gì hiện trong hộp Chia sẻ tuỳ theo admin: có thể chỉ cho chia sẻ với người cùng nhóm, chỉ cho quyền xem, tắt
   project nhóm… Hộp thoại chỉ hiện những gì bạn được phép.

## Phím tắt mặc định

| Nhóm | Lệnh | Phím |
| --- | --- | --- |
| Edit | Undo | Ctrl+Z |
| Edit | Redo | Ctrl+Shift+Z |
| Edit | Copy | Ctrl+C |
| Edit | Cut | Ctrl+X |
| Edit | Paste | Ctrl+V |
| Edit | Duplicate | Ctrl+D |
| Edit | Select all | Ctrl+A |
| Edit | Select shapes | Ctrl+Shift+I |
| Edit | Select connectors | Ctrl+Shift+E |
| Edit | Delete | Delete |
| Edit | Edit label | F2 |
| Edit | Copy style | Ctrl+Shift+C |
| Edit | Paste style | Ctrl+Shift+V |
| Edit | Find | Ctrl+F |
| Edit | Edit style (JSON) | Ctrl+Alt+E |
| Edit | Edit data | Ctrl+M |
| Edit | History panel | Ctrl+Alt+H |
| Edit | Copy as image | Ctrl+Alt+C |
| Edit | Select same type | Ctrl+Alt+A |
| Arrange | Group | Ctrl+G |
| Arrange | Ungroup | Ctrl+Shift+G |
| Arrange | Lock / unlock | Ctrl+L |
| Arrange | Bring to front | Ctrl+Shift+F |
| Arrange | Send to back | Ctrl+Shift+B |
| Arrange | Bring forward | Ctrl+] |
| Arrange | Send backward | Ctrl+[ |
| Arrange | Auto layout | Ctrl+Shift+L |
| Arrange | Reset waypoints | Alt+Shift+R |
| Arrange | Clone & connect right | Alt+Shift+ArrowRight |
| Arrange | Clone & connect left | Alt+Shift+ArrowLeft |
| Arrange | Clone & connect down | Alt+Shift+ArrowDown |
| Arrange | Clone & connect up | Alt+Shift+ArrowUp |
| Arrange | Collapse / expand container | Alt+Shift+C |
| Edit | Find & replace | Ctrl+H |
| Arrange | Wrap in container | Ctrl+Alt+G |
| Arrange | Raise (3D elevation) | PageUp |
| Arrange | Lower (3D elevation) | PageDown |
| Tools | Select tool | V |
| Tools | Rectangle tool | R |
| Tools | Diamond tool | D |
| Tools | Text tool | T |
| Tools | Connector tool | C |
| Tools | Comment tool | K |
| Tools | Frame / container tool | F |
| Edit | Add comment | Ctrl+Alt+M |
| View | Rulers (2D) | Alt+R |
| View | Bật / tắt FPS (Toggle FPS meter) | Alt+Shift+F |
| View | Toggle 2D / 3D | 3 |
| View | Orbit view left | Q |
| View | Orbit view right | E |
| View | Command palette | Ctrl+K |
| View | Zoom to fit | Shift+1 |
| View | Zoom to selection | Shift+2 |
| View | Zoom in | Ctrl+= |
| View | Zoom out | Ctrl+- |
| View | Toggle grid | Ctrl+Shift+H |
| View | Play / pause flow animation | P |
| View | Present | Ctrl+Enter |
| File | Save now | Ctrl+S |
| File | Export… | Ctrl+E |
| File | Open / import… | Ctrl+O |
| File | Database diagram (DBML) | Ctrl+Shift+D |
| Navigate | Previous page | Alt+ArrowLeft |
| Navigate | Next page | Alt+ArrowRight |
| Navigate | Keyboard shortcuts | ? |
| Navigate | Cancel / deselect | Escape |

Bấm **?** trong tool để đổi phím tắt.
