import { useState } from 'react';
import { createNode, createPage } from '../core/model';
import type { DiagramPage } from '../core/types';
import * as A from '../state/actions';
import { useEditor } from '../state/store';
import { Icon } from './Icon';
import { getLang, t } from '../i18n';

/** In-app step-by-step guide. Vietnamese is the original; the English copy below mirrors it section by section (PRACTICE lessons are index-bound). */
const GUIDE_VI: { title: string; steps: string[] }[] = [
  { title: 'Làm quen giao diện', steps: [
    'Top bar: tên dự án, Undo/Redo, bố cục tự động, Group, Tìm kiếm, 2D/3D, xoay góc nhìn, Present, Share, menu ⋯.',
    'Tool rail bên trái: chọn, chữ nhật, hình thoi, chữ, đường nối, container, ảnh, ghi chú.',
    'Thư viện Shapes: hơn 200 khối trong 14 nhóm (Cloud, Data, Security, Basic, Arrows, Flowchart, BPMN, UML, Network, Mockup/UI…), có ô tìm kiếm và Scratchpad.',
    'Bảng bên trái có ba tab Shapes / Layers / Comments (nút Layers trên tool rail hoặc Alt+L mở thẳng tab Layers). Bên phải là bảng Định dạng (Inspector: Style / Text / Arrange / Data…); tab không đủ chỗ nằm trong nút ⋯ cuối hàng tab.',
    'Màn hình hẹp hơn 1440 px chỉ mở một bảng bên mỗi lần để canvas rộng hơn — tắt trong Settings nếu muốn mở cả hai.',
    'Dưới canvas: các tab trang, zoom, vừa khung, lưới (khi thiếu chỗ, các nút phụ gom vào nút ⋯ cạnh zoom); minimap thu gọn thành nút Bản đồ ở góc phải.',
    'Alt+Shift+F bật/tắt FPS (hoặc nút nhịp tim dưới canvas, ⋯ → View → Show FPS). FPS cố định ở góc trên bên phải. Có thể đổi phím trong Keyboard shortcuts (?).'
  ] },
  { title: 'Cài đặt và mở tool', steps: [
    'Cần Node.js 20+. Giải nén dự án, mở terminal trong thư mục iso-draw-studio.',
    'Chạy npm install (một lần), rồi npm run dev và mở http://localhost:5173.',
    'Lần đầu có sẵn dự án mẫu 3 trang để làm quen; mọi thay đổi tự lưu vào trình duyệt (Ctrl+S để lưu ngay).'
  ] },
  { title: 'Tạo trang', steps: [
    'Bấm + trên thanh trang để thêm trang trắng, hoặc From template để chọn mẫu.',
    'Bấm lần nữa vào tab trang đang mở để đổi tên, nhân bản, di chuyển, xóa.',
    'Bấm tên dự án trên top bar để tạo, mở, đổi tên hoặc nhân bản dự án. Mọi thay đổi tự lưu.'
  ] },
  { title: 'Thêm khối', steps: [
    'Kéo khối từ thư viện thả vào canvas (thả vào container thì khối thuộc container đó).',
    'Hoặc bấm khối trong thư viện để thêm vào giữa màn hình.',
    'Hoặc chọn công cụ R / D / T / F rồi kéo trên canvas để vẽ đúng kích thước.',
    'Kéo đường nối từ một khối ra chỗ trống rồi thả: bảng chọn khối hiện ra, chọn là có khối mới đã nối sẵn (Esc để giữ đường nối tự do).',
    'Double-click (hoặc F2) để gõ tên; Shift+Enter để thêm phụ đề.'
  ] },
  { title: 'Chọn, di chuyển, sắp xếp', steps: [
    'Bấm để chọn, Shift+bấm để chọn thêm, kéo trên chỗ trống để quét chọn.',
    'Kéo để di chuyển; khối tự bắt vào lưới, vào mép khối khác và vào đường gióng.',
    'Kéo 8 nút vuông để đổi kích thước, chấm tròn phía trên để xoay. PageUp/PageDown nâng/hạ 3D.',
    'Ctrl+G group, Ctrl+Shift+G ungroup, Ctrl+L khóa. Tab Arrange để căn lề và chia đều.',
    'Q/E hoặc giữ chuột phải kéo để xoay góc nhìn; phím 3 chuyển 2D/3D.'
  ] },
  { title: 'Nối các khối', steps: [
    'Rê chuột lên khối → kéo một mũi tên xanh sang khối khác.',
    'Bấm mũi tên xanh để chọn loại khối cần tạo và nối.',
    'Chọn đường: kéo 2 đầu để nối lại, kéo chấm giữa đoạn để uốn, double-click để gõ nhãn.',
    'Chuột phải vào đường để đổi kiểu (vuông góc/thẳng/cong), mũi tên, nét, hiệu ứng chạy.'
  ] },
  { title: 'Định dạng', steps: [
    'Inspector tab Style: màu, viền, bóng, độ dày 3D, độ nâng, glow, trạng thái, icon.',
    'Tab Text: tiêu đề, phụ đề, cỡ chữ, vị trí nhãn. Tab Data: tooltip, tag, link, thuộc tính.',
    'Chuột phải vào khối: hàng màu đổi nhanh, menu con Format / Arrange / Select / Change shape…',
    'Ctrl+Shift+C / Ctrl+Shift+V copy và dán kiểu. Ctrl+Alt+E sửa style dạng JSON.'
  ] },
  { title: 'Container, swimlane, bảng, layer', steps: [
    'Chọn vài khối → chuột phải → Wrap in container (Ctrl+Alt+G).',
    'Swimlane: tab Lanes để đổi tên, chiều cao, thêm/xóa lane.',
    'Table: tab Columns; hoặc dán CREATE TABLE vào hộp Import để vẽ ERD tự động.',
    'Layers: + thêm layer, bấm tên để vẽ trên layer đó, con mắt ẩn/hiện, ổ khóa chống sửa.'
  ] },
  { title: 'Ghi chú, thước đo, đường gióng', steps: [
    'Phím K (công cụ Comment) rồi bấm vào khối hoặc chỗ trống; gõ nội dung, Ctrl+Enter để đăng.',
    'Bấm ghim vàng để trả lời, Resolve, sửa hoặc xóa. Tab Comments liệt kê mọi luồng.',
    'Ở 2D có thước đo (Alt+R). Kéo từ thước trên xuống / thước trái sang để tạo đường gióng.',
    'Kéo đường gióng để dời; kéo về thước hoặc double-click để xóa. Khối tự bắt vào đường gióng.'
  ] },
  { title: 'Bố cục, tìm kiếm, lịch sử', steps: [
    'Ctrl+Shift+L bố cục phân tầng; chuột phải → Auto layout cho Tree, Radial, Circle, Grid, Organic.',
    'Ctrl+F tìm theo tên, #tag, ID, thuộc tính; có thể tìm trên mọi trang.',
    'Ctrl+Alt+H mở History: bấm một bước để quay lại đúng thời điểm đó.'
  ] },
  { title: 'Nhập / xuất', steps: [
    'Ctrl+O: nhập draw.io, Mermaid, CSV, SQL, JSON hoặc ảnh — luôn thành trang mới.',
    'Ctrl+E: xuất PNG, SVG, PDF, HTML viewer, draw.io, JSON.',
    'Chỉ cần một phần? Chọn khối → chuột phải → Export selection hoặc Copy as image.'
  ] },
  { title: 'Trình chiếu', steps: [
    'Tab Data → Interactions: cài hành động khi click/hover (highlight, focus, go to page…).',
    'Bấm Present (Ctrl+Enter). Dùng ← → chuyển trang, nút ▶ chạy hiệu ứng, nút mục tiêu để tour tự động.',
    'Esc để thoát; sơ đồ không bị sửa trong lúc trình chiếu.'
  ] },
  { title: 'Tài khoản, đồng bộ, chia sẻ', steps: [
    'Chạy kèm server (docker compose up, rồi mở http://localhost:8787). Không có server thì tool vẫn chạy, lưu trong trình duyệt.',
    'Bấm Sign in trên top bar → Create one để tạo tài khoản. Từ đó dự án tự đồng bộ lên server (chip Synced).',
    'Share → Chia sẻ…: thêm người hoặc cả nhóm (Chỉ xem / Được sửa / Được quản lý); tạo link Can view (mở không cần đăng nhập) hoặc Can edit, có hạn dùng, thu hồi được. Bấm tab trang → Ai được sửa trang này… để chỉ vài người sửa trang đó.',
    'Share → Version history…: đặt tên phiên bản, xem các bản tự lưu mỗi 10 phút, Restore để quay lại.',
    'Hai người cùng sửa: nếu lệch phiên bản, tool hỏi Load their version hoặc Keep mine (bản kia vẫn nằm trong lịch sử).',
    'Đăng nhập nhanh bằng Google / Facebook / GitHub nếu server đã cấu hình (nút hiện trong hộp thoại Sign in). Đang là Guest mà đăng nhập thì toàn bộ project Guest chuyển theo.',
    'Bấm vào chip "N online" góc trên-trái canvas để mở bảng hoạt động: ai vừa vào/ra, ai vừa sửa gì (kèm giờ). Con trỏ và vùng chọn của người khác hiện trực tiếp trên canvas.',
    'Nhãn tên và badge (load %, DOWN): chọn khối rồi kéo nhãn/badge để đặt lại vị trí (2D lẫn 3D, lưu vào sơ đồ, undo được); kéo ô vuông nhỏ màu teal ở góc để chỉnh cỡ. Nhấp đúp nhãn để sửa chữ.',
    'Sign out sẽ xoá dữ liệu tạm trên trình duyệt này và tải lại trang — project vẫn an toàn trên server theo tài khoản.',
    'Quên mật khẩu: bấm Forgot password? trong hộp Sign in — link đặt lại gửi qua email (hoặc nằm trong docker compose logs app nếu server chưa cấu hình SMTP_URL). Đổi mật khẩu trong hộp Account.',
    'Ctrl+K mở command palette: gõ để chạy lệnh, nhảy tới trang, chọn khối theo tên, hoặc chèn bất kỳ shape nào trong thư viện.',
    'Cùng sửa trực tiếp: thao tác của người khác hiện lên màn hình bạn sau ~0.1 giây qua WebSocket, kèm con trỏ và bảng hoạt động.',
    'Import hạ tầng: dán docker-compose.yml hoặc manifest Kubernetes vào hộp Import (Ctrl+O) — tự dựng sơ đồ có nhóm namespace, mũi tên depends_on / Ingress→Service→Deployment.',
    'Thuyết trình fly-through: căn khung hình rồi mở mũi tên ▾ cạnh nút Present → Thêm điểm dừng tour để lưu một điểm dừng camera; Tour… trong cùng menu để sửa/sắp xếp và bấm Play — mũi tên/Space chuyển cảnh, nút đồng hồ tự chạy 4 giây/cảnh.',
    'Dữ liệu sống: Inspector → Data → Live refresh — nhập URL JSON + chu kỳ; badge %, trạng thái DOWN/UP, màu, tiêu đề tự cập nhật theo từng lần poll.',
    'Trang >300 khối tự chuyển chế độ nhẹ (bỏ viền mực, vệt sáng, mặt nhân vật) để giữ mượt; dưới ngưỡng thì trở lại đầy đủ.',
    'Cài như ứng dụng (PWA): mở bản chạy production rồi dùng Install của trình duyệt — vào được cả khi offline. Trên tablet/điện thoại: chụm để zoom, hai ngón để kéo, chạm-giữ để mở menu.',
    'Xác minh email: tài khoản email/mật khẩu nhận link xác minh (nếu server có SMTP); chưa xác minh thì chưa tạo được link chia sẻ. Bấm Resend trong hộp Account nếu cần.',
    'Admin: đặt ADMIN_EMAILS trên server để hiện nút Admin panel trong hộp Account — xem thống kê, danh sách user, bật/tắt tài khoản.',
    'Shape riêng: nút Add SVG shapes… cuối panel thư viện — file SVG/PNG thành shape trong mục My shapes, kéo ra canvas như shape thường.',
    'Template: hộp From template giờ có ảnh xem trước thật từng mẫu, thêm mẫu Kubernetes Deployment và CI/CD Pipeline.',
    'Xuất video tour: hộp Tour → Export video (đang ở 3D) — tool tự bay qua các điểm dừng và lưu file WebM để gửi đi.',
    'Mời cộng tác: hộp Share → nhập email → Send invite; người nhận được mail kèm link mở thẳng sơ đồ (hạn 30 ngày).',
    'Hộp Projects có ô tìm kiếm và nút ghim ★ để project hay dùng luôn nổi lên đầu.',
    'AI vẽ sơ đồ: Ctrl+K → "Generate diagram with AI" (hoặc nút trong hộp Import) — mô tả bằng lời, AI dựng thành trang mới. Server cần AI_API_KEY trong .env; key không bao giờ xuống trình duyệt.',
    'Project menu → All projects: My cloud / Shared with me / This browser; xóa vào Trash, khôi phục trong 30 ngày.'
  ] },
  { title: 'Tính năng nâng cao', steps: [
    'Editable PNG: xuất PNG có kèm dữ liệu sơ đồ; mở lại file đó (Ctrl+O hoặc kéo thả) là sửa tiếp được, diagrams.net cũng mở được.',
    'Placeholder: gõ %ten_thuoc_tinh% trong nhãn để hiện giá trị thuộc tính (tab Data), cùng %page%, %date%, %project%.',
    'Container thu gọn: nút −/+ ở góc container hoặc Alt+Shift+C; đường nối tự gắn vào container khi thu gọn.',
    'Ctrl+H: tìm & thay thế chữ trong nhãn (khớp hoa thường, nguyên từ, cả thuộc tính) — một bước undo.',
    'Giữ Shift khi kéo góc để giữ tỉ lệ (hoặc bật Lock aspect ratio), giữ Alt để co giãn từ tâm.',
    'Thư viện riêng: Import library… nhận file .isolib.json hoặc thư viện draw.io (.xml); nút tải xuống ở mỗi thư viện để xuất (Shift+click: định dạng draw.io).'
  ] },
  { title: 'Lưu thao tác & kiểu Anime', steps: [
    'Mọi thao tác được lưu tự động: nhấn F5 hoặc đóng tab rồi mở lại — sơ đồ, trang đang mở, vùng chọn, camera và TOÀN BỘ lịch sử Undo/Redo trở lại như cũ.',
    'Lịch sử đầy đủ nằm trong IndexedDB của trình duyệt (nén dạng delta), nên Ctrl+Z lùi được qua cả các phiên làm việc trước.',
    'Khối 3D mặc định vẽ theo phong cách isometric anime: đổ bóng cel 4 bậc, viền mực quanh khối, vệt sáng ở góc mặt trên, nhân vật có mắt và má hồng.',
    'Muốn kiểu cũ: Settings → 3D shape style → Paper (soft).',
    'Thư viện có 513 khối / 33 nhóm, thêm: E-commerce & Logistics, Transport, Buildings & City, Nature & Weather, Energy & IoT, Charts & Infographic, Education & Science, Symbols & Badges, Kubernetes, DevOps, AI & Agents, ERD, Mind map, Sticky notes, Floor plan…'
  ] },
  { title: 'Sơ đồ cơ sở dữ liệu (DBML)', steps: [
    'Tạo: Trang mới từ mẫu → Sơ đồ cơ sở dữ liệu (DBML), hoặc Ctrl+Shift+D (trên trang cơ sở dữ liệu thì ẩn / hiện ô mã). Bên trái canvas là ô mã DBML (cú pháp của dbdiagram.io); sơ đồ tự vẽ sau mỗi lần gõ.',
    'Viết Table, cột [pk, not null, unique, increment, default: …, note: …], indexes, Enum, TableGroup, Note và Ref (> nhiều-một, < một-nhiều, - một-một, <> nhiều-nhiều). Lỗi cú pháp hiện ở cuối ô mã và đánh dấu đỏ ở số dòng; sơ đồ giữ nguyên bản đúng gần nhất.',
    'Đường nối gắn đúng vào dòng của cột, đầu mút kiểu chân gà. Rê chuột lên một cột: các quan hệ của nó sáng lên và hiện tooltip (kiểu, PK/FK, not null…).',
    'Sửa trên canvas cũng ghi vào mã: đổi tên bảng, sửa cột trong tab Cột (PK / NN / U), đổi màu đầu bảng, kéo bảng vào/ra nhóm, xoá bảng hay quan hệ, nối dây từ một cột sang bảng khác, đổi đầu mút / màu / nét đứt của quan hệ. Kéo bảng đi chỗ khác thì mã không đổi. Một lần sửa = một bước Undo.',
    'Xuất (menu Xuất trong ô mã hoặc Ctrl+E): file .dbml, sao chép DBML, hoặc SQL cho PostgreSQL / MySQL / SQL Server / Oracle. Nhập: mở hoặc kéo thả file .dbml / .sql (SQL được đổi sang DBML, kể cả DDL của Oracle).',
    'Trang ERD vẽ tay: chọn một bảng → tab Cột → Sửa bảng bằng mã (DBML) để chuyển cả trang sang dạng mã.'
  ] },
  { title: 'CSDL nâng cao: view, lineage, migration', steps: [
    'Gõ mã có gợi ý: tên bảng, cột sau "bảng.", kiểu dữ liệu, thiết lập trong [ ], toán tử của Ref / Dep (Ctrl+Space để mở). Ctrl+click hoặc F12 tới chỗ định nghĩa; F2 đổi tên bảng / cột / enum / nhóm ở mọi nơi (Ref, index, view, lineage, Metadata, records); Shift+Alt+F định dạng mã; Ctrl+/ bật tắt chú thích.',
    'View: khai báo DiagramView tên { Tables { … } TableGroups { … } Schemas { … } Notes { * } } rồi chọn ở ô "Tất cả bảng" phía trên mã — chỉ các bảng đó hiện ra. "+ View mới từ các bảng đang chọn" tự viết khối DiagramView.',
    'Bảng mặc định hiện 10 cột dữ liệu. Kéo tay nắm ở cạnh dưới để tăng hoặc giảm số dòng, hoặc cuộn trong bảng để xem tiếp; Ctrl/Meta + cuộn để zoom canvas. Khi zoom xa, chỉ hiện tên và khung bảng.',
    'Cách hiện bảng: Đủ cột / Chỉ cột khoá / Chỉ tên bảng. Thu gọn từng bảng bằng nút − ở góc bảng (hoặc menu chuột phải, Alt+Shift+C); quan hệ của cột bị ẩn gắn vào dòng tiêu đề.',
    'Lineage (luồng dữ liệu): Dep: nguồn -> đích, khối Dep tên { a.x -> b.y  note: … }, hoặc [dep: <- bảng.cột] ngay trên cột / bảng. Vẽ bằng nét đứt màu tím có chấm chạy; rê chuột lên một cột để thấy cả chuỗi phía trước và phía sau.',
    'Ghi chú của Ref hiện thành nhãn trên đường nối (sửa nhãn là sửa note). Thuộc tính tuỳ ý ([owner: "data-team"], khối Metadata) nằm ở tab Dữ liệu — sửa ở đó là sửa mã. records { … } hiện thành Dữ liệu mẫu trong tab Cột; check: `…` hiện dấu CK.',
    'Migration: Xuất → Script migration… so mã hiện tại với Mốc đã lưu, một trang CSDL khác hoặc schema dán vào (DBML, SQL, mongosh, CQL, DynamoDB, mapping); ra danh sách thay đổi và script cho PostgreSQL / MySQL / SQL Server / Oracle hoặc MongoDB / Cassandra / DynamoDB / Elasticsearch. Bấm "Lưu mốc từ mã hiện tại" sau mỗi lần phát hành.',
    'Tài liệu: Xuất → Tài liệu CSDL (HTML hoặc Markdown) kiểu dbdocs — tìm kiếm, bảng, cột, quan hệ, lineage, dữ liệu mẫu và cả sơ đồ. Nhập thêm được schema.prisma (Prisma) và schema.rb (Rails).'
  ] },
  { title: 'CSDL NoSQL: MongoDB, Cassandra, DynamoDB, Elasticsearch', steps: [
    'Tạo: Trang mới từ mẫu → Sơ đồ CSDL NoSQL → chọn MongoDB / Cassandra / DynamoDB / Elasticsearch. Loại CSDL lấy từ database_type trong khối Project; gợi ý kiểu dữ liệu và thiết lập đổi theo.',
    'Document lồng nhau: viết trường con bằng dấu chấm (address.city string), [] cho mảng document (items object[] rồi items[].sku string) hoặc mảng giá trị (tags string[]). Trên sơ đồ trường con thụt vào dưới trường cha.',
    'Khoá: [partition key], [clustering key: desc], [static] cho Cassandra; [partition key], [sort key] cho DynamoDB — hiện thành dấu P / C↓ / C↑ / S / ST. Index phụ: [type: gsi | lsi, projection: \'KEYS_ONLY\'] (DynamoDB), [type: text | 2dsphere | hashed, expireAfterSeconds: 3600] (MongoDB). Kiểu chung: list<text>, set<uuid>, map<text, int>, frozen<udt>.',
    'Xuất (menu Xuất trong ô mã hoặc Ctrl+E → NoSQL): MongoDB mongosh (collection + validator $jsonSchema + index), Mongoose, JSON Schema, CQL (keyspace, user-defined type, khoá, clustering order), DynamoDB CloudFormation / AWS CLI, mapping Elasticsearch.',
    'Nhập (Ctrl+O, dán hoặc mở file): document MongoDB (JSON, Extended JSON, NDJSON — tự suy ra kiểu, trường bắt buộc, document lồng nhau, tham chiếu x_id), script mongosh / $jsonSchema / JSON Schema, Mongoose, CQL, bảng DynamoDB (CLI, CloudFormation, NoSQL Workbench) và mapping Elasticsearch.',
    'Migration NoSQL: MongoDB ra collMod + $rename / $unset / $set điền giá trị mặc định / $convert đổi kiểu + index; CQL ra ALTER TABLE / ALTER TYPE (đổi khoá hay kiểu thì ghi kế hoạch tạo bảng mới); DynamoDB ra update-table cho GSI; Elasticsearch ra PUT _mapping cho trường mới, còn lại là kế hoạch index mới + _reindex.'
  ] },
  { title: 'CSDL: công cụ cho dự án thật', steps: [
    'Kiểm tra schema: nút ⚠ ở chân ô mã (hoặc Công cụ → Kiểm tra schema) liệt kê bảng thiếu khoá chính, khoá ngoại thiếu index, kiểu khoá ngoại lệch, tiền lưu bằng số thực, tên trùng từ khoá / quá dài, tên lệch kiểu đặt… Bấm dòng để tới mã; nút bên phải sửa luôn (một bước Undo).',
    'Tìm bảng: ô "Tìm bảng hoặc cột…" dưới thanh view; Enter chọn và đưa bảng vào giữa màn hình. Chọn một bảng rồi bấm "Liên quan" (hoặc chuột phải → Bảng liên quan) để chỉ hiện bảng đó và các bảng cách 1–3 bước quan hệ.',
    'So sánh: Công cụ → So sánh và tô màu (hộp thoại Migration) → "Tô màu trên sơ đồ": bảng / cột mới viền xanh lá, đổi màu vàng, đổi tên xanh dương; bảng và cột bị xoá ghi ở thanh phía trên mã.',
    'Đọc database đang chạy: Công cụ → Đọc database đang chạy (hoặc Nhập → Từ database đang chạy) — copy câu query (PostgreSQL, MySQL, SQL Server, Oracle 12c+/11g), chạy trong DBeaver / SQL Developer / psql / SSMS, copy kết quả kèm tên cột rồi dán vào. Không cần mật khẩu.',
    'Code: Xuất → Code — entity JPA (Spring Boot, có Lombok), migration Laravel, model Eloquent, changelog Liquibase. Nhập (Ctrl+O) đọc được file entity .java và migration Laravel .php. Migration có thêm định dạng Flyway (V…__ten.sql), Liquibase YAML, Laravel.',
    'Oracle: thêm "Oracle 11g" (sequence + trigger thay IDENTITY); thiết lập bảng [tablespace: \'USERS\', partition_by: \'RANGE (created_at) …\', synonym: \'public\']. Kiểu nhiều từ: int unsigned, double precision, timestamp with time zone. Quan hệ đa hình: Ref: comments.commentable_id > posts.id [polymorphic: \'Post\'].',
    'Công cụ → Câu SELECT cho các bảng: tích các bảng, tự JOIN qua bảng trung gian. Công cụ → Dữ liệu mẫu: viết records hợp lý (tên, email, ngày, tiền, khoá đúng bảng cha). Công cụ → Trợ lý AI: mô tả thay đổi, xem danh sách thay đổi rồi mới áp dụng. Công cụ → Đồng bộ Git: kéo / đẩy file .dbml với GitHub hoặc GitLab (token chỉ nằm trong trình duyệt).'
  ] },
  { title: 'Mô phỏng theo bước (v1.29–1.31)', steps: [
    'Mở ⋯ → Trình chiếu → Mô phỏng… (hoặc nút ▾ cạnh Trình chiếu). Panel hiện dưới canvas.',
    'Bấm "Tạo mô phỏng" để có bước đầu tiên. Mỗi bước có tiêu đề, thời lượng, nhãn và phần giải thích người xem đọc.',
    'Tab "Thay đổi": chọn một khối hoặc đường nối trên canvas rồi đặt bước này làm gì với nó (trạng thái, % tải, nhãn, kiểu đường). Mỗi bước kế thừa thay đổi của các bước trước, nên chỉ cần khai báo cái gì đổi.',
    'Tab "Luồng": chọn các đường nối mà gói tin đi qua (thứ tự nào cũng được — ứng dụng tự xếp thành một tuyến theo chiều mũi tên), rồi bấm thêm luồng; hoặc bấm "Vẽ tuyến" rồi bấm lần lượt từng đường nối trên canvas (Enter để giữ, Backspace bỏ cái cuối, Esc hủy). Tuyến hỏng có cảnh báo đỏ kèm nút "Sắp lại thứ tự" / "Vẽ lại". Chọn loại (Yêu cầu, Phản hồi, Nhịp sống, Ghi…) — mỗi loại có màu và ký hiệu riêng.',
    'Dải bước dưới panel: kéo mép phải của một bước để đổi thời lượng (hoặc focus vào mép rồi ←/→, 0,1 giây mỗi lần); vạch dưới mỗi bước là lúc các thay đổi hẹn giờ xảy ra và lúc các luồng chạy — kéo vạch để dời. Kéo một bước để đổi thứ tự (trên màn cảm ứng: chạm giữ rồi kéo), hoặc Alt + ←/→. Gõ chữ trong ô nào thì cả lượt gõ là một bước hoàn tác.',
    'Trong tab Thay đổi, mỗi thay đổi có ô "Xảy ra lúc" (giây tính từ đầu bước); trong tab Luồng có "Từ" và "Đến" (để trống = đến hết bước). Khi xem trước, khung chỉnh bước tự thu gọn để canvas rộng chỗ — bấm ˄ để mở lại.',
    'Nút "Lưu góc nhìn" ghi lại camera hiện tại cho bước; khi chạy tới bước đó camera tự bay về. Nếu bạn tự kéo/zoom trong lúc chạy, camera ngừng tự bay cho tới bước sau hoặc khi bấm Vừa khung.',
    'Xem trước / Chạy / Tua đều đọc cùng một đồng hồ: dừng ở mốc nào cũng ra đúng một hình, và xem trước không hề sửa sơ đồ của bạn.',
    'Gói tin đi trọn tuyến đường nối đã chọn, đúng chiều mũi tên; bị chặn ở đường đứt hoặc khối hỏng (vòng đỏ), xếp hàng trước khối quá tải, và có thể gửi phản hồi quay về (Luồng → Khi tới nơi).',
    'Khối được nhấn có viền phát sáng (màu chọn ở ⚙ Cài đặt mô phỏng). Khối xuất hiện theo kiểu: rơi xuống, bật lên, hiện dần, hoặc "đường nối chạy tới rồi mới hiện" — chọn chung ở ⚙ hoặc riêng ở Thay đổi → Hiện / ẩn.',
    'Trình chiếu một trang có mô phỏng: ←/→ chuyển bước, Space phát/tạm dừng, Home phát lại, F căn lại khung; guide bên phải và dải số liệu ở đầu canvas. Nút Video trong panel quay cả mô phỏng kèm chú thích.',
    'Nhóm khối "Mô phỏng" trong thư viện: Vòng (vòng băm, đường chạy), Khối chờ (khung nét đứt cho khối sắp xuất hiện), Bệ đỡ (bệ cho các khối đứng lên) và Bảng số liệu (đổi phụ đề theo từng bước để số nhảy).',
    'Ba mẫu có sẵn, chữ theo ngôn ngữ của ứng dụng: Quá tải và mở rộng, Bộ đệm và cơ sở dữ liệu, Vòng băm và hàng đợi. Sơ đồ nhúng (link chia sẻ có &embed=1) có nút "Phát mô phỏng"; thêm &play=1 để tự phát.'
  ] },
  { title: 'Kiểm tra sơ đồ & sửa bảng trên canvas', steps: [
    'Inspector → Vấn đề: lỗi (tham chiếu hỏng), cảnh báo (hình đè nhau, lòi khỏi khung, đường nối trùng, ô quyết định một nhánh) và gợi ý (khối chưa nối, bước chưa có tên, nhánh chưa có nhãn) tự cập nhật khi sửa; trang CSDL có thêm kết quả kiểm tra schema.',
    'Bấm "Kiểm tra sơ đồ" để kiểm tra thêm chữ trên màn hình (tràn khỏi hình, nhãn đè nhau). Mỗi mục: Xem, sửa nhanh nếu có, Ẩn nếu bạn cố ý giữ như vậy.',
    'Bảng: nhấp đúp tiêu đề để đổi tên bảng, nhấp đúp một dòng để sửa "tên kiểu" của cột (vd. email varchar(120)). Enter lưu, Esc huỷ, Tab / Shift+Tab sang dòng khác, Tab ở dòng cuối thêm cột. Trên trang CSDL thay đổi ghi ngược vào mã.'
  ] }
];

const GUIDE_EN: { title: string; steps: string[] }[] = [
  { title: 'Meet the interface', steps: [
    'Top bar: project name, Undo/Redo, auto layout, Group, Find, 2D/3D, orbit, Present, Share, the ⋯ menu.',
    'Tool rail on the left: select, rectangle, diamond, text, connector, container, image, note.',
    'Shape library: 500+ shapes in 33 groups (Cloud, Data, Security, Flowchart, BPMN, UML, Kubernetes…) with search and a Scratchpad.',
    'The left panel has three tabs — Shapes / Layers / Comments (the Layers button on the tool rail, or Alt+L, opens Layers directly). The right panel is Format (the Inspector: Style / Text / Arrange / Data…); tabs that do not fit sit under the ⋯ at the end of the tab row.',
    'Screens narrower than 1440 px keep one side panel open at a time so the canvas stays wide — switch it off in Settings to keep both.',
    'Below the canvas: page tabs, zoom, fit, grid (when space is short the extra buttons move into the ⋯ next to zoom); the minimap folds into a Map button in the corner.',
    'Alt+Shift+F toggles the FPS meter (or use the pulse button below the canvas, or ⋯ → View → Show FPS). The meter stays in the top-right corner. Rebind it in Keyboard shortcuts (?).'
  ] },
  { title: 'Install & launch', steps: [
    'Requires Node.js 20+. Unzip the project and open a terminal in the iso-draw-studio folder.',
    'Run npm install once, then npm run dev and open http://localhost:5173 (or docker compose up -d --build → http://localhost:8787).',
    'A three-page sample project is loaded on first run; everything saves to the browser automatically (Ctrl+S to save now).'
  ] },
  { title: 'Create pages', steps: [
    'Press + on the page bar for a blank page, or From template to pick a starting point.',
    'Click the active page tab again to rename, duplicate, move or delete it.',
    'Click the project name in the top bar to create, open, rename or duplicate projects. Everything autosaves.'
  ] },
  { title: 'Add shapes', steps: [
    'Drag a shape from the library onto the canvas (drop into a container to nest it).',
    'Or click a library shape to insert it at the centre of the view.',
    'Or pick the R / D / T / F tools and drag on the canvas to draw at an exact size.',
    'Drag a connector from a shape onto empty canvas: pick a shape and it is created already connected (Esc keeps the loose end).',
    'Double-click (or F2) to type the title; Shift+Enter adds a subtitle.'
  ] },
  { title: 'Select, move, arrange', steps: [
    'Click to select, Shift+click to add, drag on empty canvas to marquee-select.',
    'Drag to move; shapes snap to the grid, to other shapes and to guides.',
    'Drag the 8 square handles to resize, the round dot above to rotate. PageUp/PageDown raises/lowers in 3D.',
    'Ctrl+G groups, Ctrl+Shift+G ungroups, Ctrl+L locks. The Arrange tab aligns and distributes.',
    'Q/E or right-drag orbits the camera; key 3 toggles 2D/3D.'
  ] },
  { title: 'Connect shapes', steps: [
    'Hover a shape → drag a blue arrow onto another shape.',
    'Click a blue arrow to pick a shape type to create and connect in one step.',
    'Select a line: drag its ends to reconnect, drag the midpoint dot to bend it, double-click to label it.',
    'Right-click a line to change routing (orthogonal/straight/curved), arrows, dashes and flow animation.'
  ] },
  { title: 'Formatting', steps: [
    'Inspector Style tab: fill, stroke, shadow, 3D depth, elevation, glow, status, icon.',
    'Text tab: title, subtitle, font size, label position. Data tab: tooltip, tags, link, properties.',
    'Right-click a shape: quick colour row plus Format / Arrange / Select / Change shape submenus.',
    'Ctrl+Shift+C / Ctrl+Shift+V copies and pastes style. Ctrl+Alt+E edits the style as JSON.'
  ] },
  { title: 'Containers, swimlanes, tables, layers', steps: [
    'Select shapes → right-click → Wrap in container (Ctrl+Alt+G).',
    'Swimlane: the Lanes tab renames lanes, sets heights, adds/removes lanes.',
    'Table: the Columns tab; or paste CREATE TABLE into Import to draw an ERD automatically.',
    'Layers: + adds a layer, click its name to draw on it, the eye hides it, the lock protects it.'
  ] },
  { title: 'Comments, rulers, guides', steps: [
    'Press K (Comment tool) and click a shape or empty canvas; type and Ctrl+Enter to post.',
    'Click a yellow pin to reply, resolve, edit or delete. The Comments tab lists every thread.',
    'In 2D there are rulers (Alt+R). Drag down from the top ruler / right from the left ruler to create guides.',
    'Drag a guide to move it; drag it back to the ruler or double-click to remove. Shapes snap to guides.'
  ] },
  { title: 'Layout, find, history', steps: [
    'Ctrl+Shift+L runs hierarchical layout; right-click → Auto layout offers Tree, Radial, Circle, Grid, Organic.',
    'Ctrl+F finds by name, #tag, ID or property — optionally across all pages.',
    'Ctrl+Alt+H opens History: click any step to jump straight back (or forward) to it.'
  ] },
  { title: 'Import / export', steps: [
    'Ctrl+O imports draw.io, Mermaid, CSV, SQL, docker-compose, Kubernetes YAML, JSON or images — always as a new page.',
    'Ctrl+E exports PNG, SVG, PDF, HTML viewer, draw.io, JSON.',
    'Need just a part? Select shapes → right-click → Export selection or Copy as image.'
  ] },
  { title: 'Present', steps: [
    'Data tab → Interactions: set click/hover actions (highlight, focus, go to page…).',
    'Press Present (Ctrl+Enter). ← → change pages, ▶ plays flow effects, the target button runs the guided tour.',
    'Esc exits; the diagram cannot be edited while presenting.'
  ] },
  { title: 'Accounts, sync, sharing', steps: [
    'Run the bundled server (docker compose up, then open http://localhost:8787). Without it the tool still works, saving to the browser.',
    'Every browser gets an automatic guest session that syncs to the server database; create an account (or sign in with Google/Facebook/GitHub when configured) to open your work from any device — guest projects carry over.',
    'Share → Share…: add people or whole groups (Can view / Can edit / Can manage), or make Can view (opens without an account) and Can edit links, with optional expiry, revocable. Or type an email and Send invite — the recipient gets a mail with the link (valid 30 days). Click a page tab → Who can edit this page… to let only some people edit it.',
    'Share → Version history…: name versions, browse autosaved ones (every 10 minutes), Restore to roll back.',
    'Live collaboration: other editors\' changes appear on your screen in ~0.1 s, with their cursors and selections; click the "N online" chip for the activity feed (who joined, who changed what). Undo only reverts YOUR edits.',
    'Titles and badges (load %, DOWN): select the shape, then drag the pill/badge to reposition (2D and 3D, undoable); drag the teal corner grip to resize; double-click to edit.',
    'Forgot password? sends a reset link by email (or into docker compose logs app without SMTP). Change password lives in the Account dialog. Signing out clears this browser and reloads.',
    'Email verification: email/password accounts must verify (when the server has SMTP) before creating share links — Resend from the Account dialog.',
    'Ctrl+K command palette: run any command, jump to a page, select a shape by name, insert any library shape. Ctrl+O also imports infrastructure: docker-compose / Kubernetes YAML become a laid-out diagram.',
    'Fly-through: frame the view, then the ▾ next to Present → Add a tour stop for each camera stop; Tour… in the same menu edits and plays them — arrows/Space step, the clock auto-advances, Export video saves a WebM.',
    'Live data: Inspector → Data → Live refresh — a JSON URL + interval updates meters, statuses, colours and titles on every poll.',
    'Pages over 300 shapes switch to a light 3D style automatically to stay smooth; PWA install works from a production build, with touch support on tablets.',
    'Custom shapes: Add SVG shapes… at the bottom of the library turns SVG/PNG files into draggable shapes under “My shapes”.',
    'Templates have real previews now, including Kubernetes Deployment and CI/CD Pipeline samples.',
    'AI: Ctrl+K → "Generate diagram with AI" (needs AI_API_KEY on the server; the key never reaches the browser).',
    'Admin: set ADMIN_EMAILS on the server for an Admin panel (stats, users, disable accounts). Projects dialog has search and ★ pins; deleted projects sit in Trash for 30 days.'
  ] },
  { title: 'Power features', steps: [
    'Editable PNG: export PNG with embedded diagram data; reopen that file (Ctrl+O or drag & drop) to keep editing — diagrams.net opens it too.',
    'Placeholders: type %property_name% in a label to show a Data-tab property, plus %page%, %date%, %project%.',
    'Collapsible containers: the −/+ button on a container corner or Alt+Shift+C; connectors re-attach to the collapsed container.',
    'Ctrl+H: find & replace text in labels (case, whole-word, properties too) — a single undo step.',
    'Hold Shift while resizing to keep proportions (or enable Lock aspect ratio); hold Alt to resize from the centre.',
    'Own libraries: Import library… accepts .isolib.json or draw.io (.xml) libraries; each library has a download button (Shift+click exports draw.io format).'
  ] },
  { title: 'Action persistence & the Anime style', steps: [
    'Everything is saved continuously: press F5 or close the tab and come back — the diagram, open page, selection, camera and the ENTIRE undo/redo history return.',
    'The full history lives in the browser\'s IndexedDB (delta-compressed), so Ctrl+Z steps back across sessions.',
    '3D blocks default to an isometric-anime look: 4-step cel shading, ink outlines, a gleam on top faces, little faces on actor figures.',
    'Prefer the old look? Settings → 3D shape style → Paper (soft).',
    'The library has 513 shapes in 33 groups, including E-commerce & Logistics, Transport, Buildings & City, Nature & Weather, Energy & IoT, Kubernetes, DevOps, AI & Agents, ERD, Mind map, Sticky notes, Floor plan…'
  ] },
  { title: 'Database diagrams (DBML)', steps: [
    'Create one: New page from template → Database diagram (DBML), or Ctrl+Shift+D (on a database page it shows / hides the code). The DBML code (dbdiagram.io syntax) sits left of the canvas and the diagram redraws as you type.',
    'Write Table, columns [pk, not null, unique, increment, default: …, note: …], indexes, Enum, TableGroup, Note and Ref (> many-to-one, < one-to-many, - one-to-one, <> many-to-many). Syntax errors are listed under the code and marked in the line numbers; the diagram keeps the last good version.',
    'Relationships attach to the exact column rows with crow\'s-foot ends. Hover a column to light up its relationships and see a tooltip (type, PK/FK, not null…).',
    'Canvas edits go back into the code: renaming a table, editing columns in the Columns tab (PK / NN / U), header colour, dragging a table into or out of a group, deleting a table or relationship, drawing a connector from a column to another table, changing a relationship\'s ends, colour or dash. Moving tables never changes the code. Each edit is one undo step.',
    'Export (Export menu in the code panel, or Ctrl+E): a .dbml file, copy DBML, or SQL for PostgreSQL / MySQL / SQL Server / Oracle. Import: open or drop a .dbml or .sql file (SQL is turned into DBML, Oracle DDL included).',
    'Hand-drawn ERD page: select a table → Columns tab → Edit tables as code (DBML) to turn the whole page into code.'
  ] },
  { title: 'Databases: views, lineage, migrations', steps: [
    'Typing gets suggestions: tables, the columns after "table.", types, settings inside [ ], Ref / Dep operators (Ctrl+Space opens them). Ctrl+click or F12 jumps to a definition; F2 renames a table / column / enum / group everywhere (refs, indexes, views, lineage, Metadata, records); Shift+Alt+F formats the code; Ctrl+/ toggles comments.',
    'Views: write DiagramView name { Tables { … } TableGroups { … } Schemas { … } Notes { * } } and pick it in "All tables" above the code — only those tables show. "+ New view from the selection" writes the DiagramView for you.',
    'Tables show 10 fields by default. Drag the bottom resize handle to show more or fewer fields, or scroll inside the table; Ctrl/Meta+wheel zooms the canvas. At distant zoom only table titles and outlines are shown.',
    'Table display: All columns / Key columns only / Table names only. Collapse one table with the − button on its corner (or the context menu, Alt+Shift+C); relationships of hidden columns attach to the header.',
    'Lineage: Dep: source -> target, a Dep name { a.x -> b.y  note: … } block, or [dep: <- table.column] on a column / table. Drawn as purple dashed lines with moving dots; hover a column to see the whole chain upstream and downstream.',
    'A Ref note is the label on its connector (editing the label edits the note). Custom properties ([owner: "data-team"], Metadata blocks) are the Data tab — editing there edits the code. records { … } show as Sample data in the Columns tab; check: `…` shows a CK mark.',
    'Migrations: Export → Migration script… compares the code with a saved baseline, another database page or a pasted schema (DBML, SQL, mongosh, CQL, DynamoDB, mapping), and lists the changes plus the script for PostgreSQL / MySQL / SQL Server / Oracle or MongoDB / Cassandra / DynamoDB / Elasticsearch. Use "Save baseline now" after each release.',
    'Docs: Export → Documentation (HTML or Markdown), dbdocs style — search, tables, columns, relationships, lineage, sample data and the diagram. schema.prisma (Prisma) and schema.rb (Rails) can be imported too.'
  ] },
  { title: 'NoSQL: MongoDB, Cassandra, DynamoDB, Elasticsearch', steps: [
    'Create one: New page from template → NoSQL database diagram → MongoDB / Cassandra / DynamoDB / Elasticsearch. The database comes from database_type in the Project block; type and setting suggestions follow it.',
    'Nested documents: write child fields with a dot (address.city string), [] for arrays of documents (items object[] then items[].sku string) or of values (tags string[]). The diagram indents children under their parent.',
    'Keys: [partition key], [clustering key: desc], [static] for Cassandra; [partition key], [sort key] for DynamoDB — shown as P / C↓ / C↑ / S / ST marks. Secondary indexes: [type: gsi | lsi, projection: \'KEYS_ONLY\'] (DynamoDB), [type: text | 2dsphere | hashed, expireAfterSeconds: 3600] (MongoDB). Generic types: list<text>, set<uuid>, map<text, int>, frozen<udt>.',
    'Export (Export menu in the code panel, or Ctrl+E → NoSQL): MongoDB mongosh (collections, $jsonSchema validators, indexes), Mongoose, JSON Schema, CQL (keyspace, user-defined types, keys, clustering order), DynamoDB CloudFormation / AWS CLI, Elasticsearch mappings.',
    'Import (Ctrl+O, paste or open a file): MongoDB documents (JSON, Extended JSON, NDJSON — types, required fields, nesting and x_id references inferred), mongosh / $jsonSchema / JSON Schema, Mongoose, CQL, DynamoDB tables (CLI, CloudFormation, NoSQL Workbench) and Elasticsearch mappings.',
    'NoSQL migrations: MongoDB gets collMod + $rename / $unset / $set back-fills / $convert type changes + indexes; CQL gets ALTER TABLE / ALTER TYPE (key or type changes get a new-table plan); DynamoDB gets update-table for GSIs; Elasticsearch gets PUT _mapping for new fields, otherwise a new index + _reindex plan.'
  ] },
  { title: 'Databases: tools for real projects', steps: [
    'Schema check: the ⚠ button under the code (or Tools → Schema check) lists tables without a primary key, foreign keys without an index, key types that differ, money in floating point, names that are SQL keywords or too long, names in another style… Click a line to go to the code; the button on the right fixes it (one undo step).',
    'Find a table: the "Find a table or column…" box under the view bar; Enter selects it and brings it to the middle. Select a table and press "Related" (or right-click → Related tables) to show only it and the tables 1–3 relationships away.',
    'Compare: Tools → Compare and colour changes (the migration dialog) → "Show on diagram": new tables / columns get a green ring, changed amber, renamed blue; dropped ones are listed in the strip above the code.',
    'Read a running database: Tools → Read a running database (or Import → From a running database) — copy the query (PostgreSQL, MySQL, SQL Server, Oracle 12c+/11g), run it in DBeaver / SQL Developer / psql / SSMS, copy the result with the column names and paste it. No password needed.',
    'Code: Export → Code — JPA entities (Spring Boot, Lombok), a Laravel migration, Eloquent models, a Liquibase changelog. Import (Ctrl+O) reads .java entity files and Laravel .php migrations. Migrations can also be written for Flyway (V…__name.sql), Liquibase YAML and Laravel.',
    'Oracle: "Oracle 11g" (a sequence and a trigger instead of IDENTITY); table settings [tablespace: \'USERS\', partition_by: \'RANGE (created_at) …\', synonym: \'public\']. Types of several words: int unsigned, double precision, timestamp with time zone. Polymorphic keys: Ref: comments.commentable_id > posts.id [polymorphic: \'Post\'].',
    'Tools → SELECT query for tables: tick tables, joined through the tables between them. Tools → Sample data: plausible records (names, e-mails, dates, money, keys that match their parents). Tools → AI assistant: describe a change, review the list of changes, then apply. Tools → Sync with Git: pull / push the .dbml file with GitHub or GitLab (the token stays in the browser).'
  ] },
  { title: 'Step simulations (v1.29–1.31)', steps: [
    'Open ⋯ → Present → Simulation… (or the ▾ next to Present). The panel appears under the canvas.',
    'Press "Create a simulation" for the first step. A step has a title, a duration, a badge and the explanation the viewer reads.',
    'The "Changes" tab: select a block or a connector on the canvas and set what this step does to it (state, load %, label, line). A step inherits what earlier steps changed, so you only declare what moves.',
    'The "Flows" tab: select the connectors a packet travels (any order — they are put into one route that follows the arrows), then add the flow; or press "Draw a route" and click the connectors on the canvas one after another (Enter keeps it, Backspace takes off the last, Esc cancels). A broken route shows a red warning with "Put in order" / "Redraw". Pick its kind (Request, Response, Heartbeat, Write…) — each has its own colour and glyph.',
    'The step strip: drag the right edge of a step to change how long it lasts (or focus the edge and use ←/→, 0.1 s a press); the marks under a step show when its timed changes land and when its flows run — drag a mark to move it. Drag a step to reorder (on a touch screen: press and hold, then drag), or Alt + ←/→. Typing in any box undoes as one step per burst.',
    'Under Changes every change has "Happens at" (seconds into the step); under Flows there are "From" and "Until" (empty = until the step ends). While a preview runs the step form folds away to give the canvas room — ˄ opens it again.',
    '"Save camera" stores the view as it is now; the step flies there when it starts. Panning or zooming by hand during a run holds that off until the next step or Fit.',
    'Preview, Play and scrubbing all read one clock: any moment rebuilds the same picture, and previewing never edits your diagram.',
    'Packets walk the whole route the way the arrows point; a broken link or a down block stops them with a red ring, an overloaded block makes them queue, and a reply can come back (Flows → On arrival).',
    'Focused blocks get a glowing outline (colour in ⚙ Simulation settings). Blocks enter by rising, popping, fading in, or "after its connectors" — the lines are drawn first — set in ⚙ or per block under Changes → Visibility.',
    'Presenting a page with a simulation: ←/→ step, Space plays and pauses, Home replays, F reframes; the guide sits on the right and the numbers along the top. The Video button records the whole run with captions.',
    'The "Simulation" blocks in the library: Ring (a hash ring, a track), Ghost block (a dashed outline for a block still to come), Pad (a platform blocks stand on) and Metrics panel (change its sub-label per step and the numbers move).',
    'Three templates, written in the app\'s language: Overload and scaling, Cache and database, Hash ring and queue. An embedded diagram (a share link with &embed=1) gets a "Play the simulation" button; add &play=1 to start it by itself.'
  ] },
  { title: 'Validate the diagram, edit tables on the canvas', steps: [
    'Inspector → Issues: errors (broken references), warnings (shapes on top of each other, a block sticking out of its frame, duplicate connectors, a one-branch decision) and suggestions (unconnected blocks, unnamed steps, unlabeled branches) update as you edit; database pages add the schema checks.',
    'Validate diagram also checks the text on screen (text that does not fit, labels painted over each other). Each finding: Go to, a quick fix where there is one, Hide when it is on purpose.',
    'Tables: double-click the heading to rename the table, a row to edit that column as "name type" (e.g. email varchar(120)). Enter saves, Esc cancels, Tab / Shift+Tab move between rows, Tab on the last row adds a column. On a database page the change goes back into the code.'
  ] }
];

export const GUIDE = getLang() === 'vi' ? GUIDE_VI : GUIDE_EN;

const PRACTICE = new Map<number, { setup: (p: DiagramPage) => void; instructions: string; complete: (p: DiagramPage) => boolean }>();
function sample(page: DiagramPage, type: string, title: string, x = 0) {
  const node = createNode(type, x, 0, page.layers[0].id, { text: { title } });
  page.nodes.push(node);
  return node;
}

PRACTICE.set(2, {
  setup: () => {},
  instructions: 'Press + on the page bar to create a new page.',
  complete: () => false // This lesson also checks the active page in PracticeGuide.
});
PRACTICE.set(3, {
  setup: () => {},
  instructions: 'Click a shape in the left library to add it to the canvas.',
  complete: (p) => p.nodes.length > 0
});
PRACTICE.set(4, {
  setup: (p) => { sample(p, 'rounded', 'Kéo khối này'); },
  instructions: 'Press and hold the “Kéo khối này” shape and drag it somewhere else.',
  complete: (p) => p.nodes.some((n) => n.text.title === 'Kéo khối này' && (Math.abs(n.transform.x + n.transform.width / 2) > 5 || Math.abs(n.transform.y + n.transform.height / 2) > 5))
});
PRACTICE.set(5, {
  setup: (p) => { sample(p, 'process', 'Bắt đầu', -140); sample(p, 'process', 'Kết thúc', 140); },
  instructions: 'Select “Bắt đầu”, then drag the blue arrow onto “Kết thúc”.',
  complete: (p) => p.edges.some((e) => p.nodes.some((n) => n.id === e.source.nodeId && n.text.title === 'Bắt đầu') && p.nodes.some((n) => n.id === e.target.nodeId && n.text.title === 'Kết thúc'))
});
PRACTICE.set(6, {
  setup: (p) => { sample(p, 'text', 'Chỉnh font và nền'); },
  instructions: 'Select the text. In the Text tab, pick a new Font family and enable Background.',
  complete: (p) => p.nodes.some((n) => n.kind === 'text' && !!n.textStyle.fontFamily && n.textStyle.fontFamily !== 'default' && !!n.textStyle.background)
});
PRACTICE.set(7, {
  setup: (p) => { sample(p, 'container', 'Container', 100); sample(p, 'rounded', 'Khối con', -240); },
  instructions: 'In Layers, drag the “Khối con” row into the “Container” row.',
  complete: (p) => p.nodes.some((n) => n.text.title === 'Khối con' && p.nodes.some((parent) => parent.id === n.parentId && parent.kind === 'container'))
});
PRACTICE.set(8, {
  setup: (p) => { sample(p, 'rounded', 'Nhận xét khối này'); },
  instructions: 'Press K, click a shape, type a comment and press Post.',
  complete: (p) => !!p.comments?.some((c) => !!c.nodeId)
});

function beginPractice(lesson: number) {
  const editor = useEditor.getState(), exercise = PRACTICE.get(lesson);
  if (!exercise || editor.readOnly) return;
  const page = createPage(t('Practice') + ' · ' + GUIDE[lesson].title);
  exercise.setup(page);
  A.newPage(page);
  if (useEditor.getState().pageId !== page.id) return;
  // v1.28: open the panel the lesson needs (the library, Layers or Format); on narrow screens only one shows at a time
  const panels = lesson === 3 ? { leftOpen: true, leftTab: 'shapes' as const } : lesson === 7 ? { leftOpen: true, leftTab: 'layers' as const } : lesson === 6 ? { rightOpen: true } : {};
  editor.set({ practice: { lesson, pageId: page.id, previousPageId: editor.pageId, existingPages: editor.doc.pages.map((p) => p.id) }, dialog: null, tool: 'select', ...panels });
}

export function PracticeGuide() {
  const practice = useEditor((s) => s.practice), doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId);
  const present = useEditor((s) => s.present);
  if (!practice || present) return null;
  const page = doc.pages.find((p) => p.id === practice.pageId), exercise = PRACTICE.get(practice.lesson);
  if (!page || !exercise) return null;
  const done = exercise.complete(page) || (practice.lesson === 2 && pageId !== page.id && !practice.existingPages.includes(pageId));
  const back = () => {
    const editor = useEditor.getState();
    editor.set({ practice: undefined, dialog: 'guide' });
    editor.setPage(practice.previousPageId);
  };
  return <aside className="practice-guide" aria-label={t('Practice')}>
    <strong>{GUIDE[practice.lesson].title}</strong>
    <p role="status">{done ? t('Practice complete.') : t(exercise.instructions)}</p>
    {pageId !== page.id && !done && <button type="button" className="btn sm" onClick={() => {
      useEditor.getState().setPage(page.id);
    }}>{t('Back to the practice page')}</button>}
    <button type="button" className="btn sm" onClick={back}>{done ? t('Back to the guide') : t('Exit practice')}</button>
  </aside>;
}

export function GuideBody() {
  const [i, setI] = useState(0);
  const g = GUIDE[i];
  const set = useEditor((s) => s.set);
  const readOnly = useEditor((s) => s.readOnly);
  return (
    <div className="guide">
      <nav className="guide-nav" aria-label={t('Steps')}>
        {GUIDE.map((s, k) => <button key={k} type="button" className={k === i ? 'on' : ''} aria-current={k === i ? 'step' : undefined} onClick={() => setI(k)}><span className="gn">{k === 0 ? '★' : k}</span>{s.title}</button>)}
      </nav>
      <section className="guide-main">
        <h3>{i === 0 ? t('Introduction') : `${t('Step')} ${i}`} — {g.title}</h3>
        <ol>{g.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>
        {PRACTICE.has(i) && <button type="button" className="btn primary" disabled={readOnly} onClick={() => beginPractice(i)}>{t('Practice on the canvas')}</button>}
        <div className="row-end">
          <button type="button" className="btn" disabled={i === 0} onClick={() => setI(i - 1)}><Icon name="chevronLeft" size={14} /> {t('Back')}</button>
          {i < GUIDE.length - 1
            ? <button type="button" className="btn primary" onClick={() => setI(i + 1)}>{t('Next')} <Icon name="chevronRight" size={14} /></button>
            : <button type="button" className="btn primary" onClick={() => set({ dialog: null })}>{t('Start drawing')}</button>}
        </div>
        <p className="muted small">{t('Full copy')}: <code>docs/HUONG-DAN-SU-DUNG.md</code> · {t('Shortcuts')}: <kbd>?</kbd></p>
      </section>
    </div>
  );
}
