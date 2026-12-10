# Deploying Iso Draw Studio to production

Local/dev is just `docker compose up -d --build` → http://localhost:8787.

If the build stops at `load metadata for docker.io/library/node:22-alpine` with
`TLS handshake timeout`, this machine cannot reach Docker Hub (company firewall,
proxy or VPN). Either set the proxy in Docker Desktop → Settings → Resources →
Proxies, or pull the same official images from a mirror: put
`IMAGE_REGISTRY=public.ecr.aws/docker/library/` (or `mirror.gcr.io/library/`)
in `.env` and run the command again. Inside the build `npm ci` also needs
https://registry.npmjs.org.
This guide covers running it for a team on a real domain.

## 1. Environment

Create a `.env` file next to `docker-compose.yml`:

```env
# REQUIRED — long random strings
POSTGRES_PASSWORD=<openssl rand -hex 24>

# REQUIRED in production — the address users open
PUBLIC_URL=https://draw.example.com
COOKIE_SECURE=true          # cookies only over HTTPS
TRUST_PROXY=true            # you are behind a reverse proxy

# Password-reset email (recommended). Without it, reset links are only
# printed to `docker compose logs app`.
SMTP_URL=smtp://user:pass@smtp.example.com:587      # or smtps://…:465
MAIL_FROM=Iso Draw Studio <no-reply@example.com>

# OAuth sign-in (optional) — register each app with redirect URI
#   https://draw.example.com/api/auth/oauth/<provider>/callback
GOOGLE_CLIENT_ID=…
GOOGLE_CLIENT_SECRET=…
FACEBOOK_CLIENT_ID=…
FACEBOOK_CLIENT_SECRET=…
GITHUB_CLIENT_ID=…
GITHUB_CLIENT_SECRET=…
```

## 2. HTTPS reverse proxy

The app listens on `:8787` (HTTP + WebSocket on the same port). Put any
proxy in front; it must forward WebSocket upgrades and set
`X-Forwarded-Proto`.

**Caddy** (`Caddyfile`) — easiest, automatic Let's Encrypt:

```
draw.example.com {
    reverse_proxy localhost:8787
}
```

**nginx:**

```nginx
server {
    listen 443 ssl http2;
    server_name draw.example.com;
    # ssl_certificate …; ssl_certificate_key …;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;       # WebSocket (presence/live editing)
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        client_max_body_size 20m;                     # project saves
    }
}
```

Then: `docker compose up -d --build` and open https://draw.example.com.

## 3. Backups

A daily dump service now starts with the stack (`docker compose up -d`):

- Writes `./backups/isodraw-YYYY-MM-DD_HHMM.sql.gz`, keeps the newest `BACKUP_KEEP` (14).
- **Checks every backup**: `gzip -t`, then restores it into a scratch database
  `isodraw_verify`, counts users/projects and drops it again. Look for
  `restore check OK` in `docker compose logs backup`; a failure is logged loudly.
- Settings in `.env`: `BACKUP_KEEP`, `BACKUP_EVERY_HOURS`, `BACKUP_VERIFY`.
  Turn it off with `docker compose up -d --scale backup=0`.
- **Off-machine copies**: enable the bundled rclone sidecar —
  `docker compose --profile backup-sync up -d` — and put the remote in `.env`
  (S3 example in the comments inside `docker-compose.yml`; any rclone remote
  works: S3/MinIO/Backblaze/Wasabi, Google Drive, SFTP…). It re-syncs every 6 h.
- **Restore drill**: `scripts/restore-check.sh [file]` restores a dump into a
  scratch database by hand and prints what is inside (nothing is overwritten).

Manual dump / restore:

```sh
# dump now
docker compose exec db pg_dump -U isodraw isodraw | gzip > isodraw-now.sql.gz

# restore into a fresh database (DESTROYS current data)
docker compose down
docker volume rm <project>_pgdata            # see `docker volume ls`
docker compose up -d db
gunzip -c isodraw-now.sql.gz | docker compose exec -T db psql -U isodraw isodraw
docker compose up -d
```

> **Never** run `docker compose down -v` casually — `-v` deletes the
> `pgdata` volume, i.e. the whole database.

## 4. Health, metrics & logs

- `GET /api/health` → `{ ok: true }` — wire this into uptime monitoring.
- `GET /api/metrics` → uptime, request count, 5xx count, average response time,
  live WebSocket connections/rooms, users/projects/data size, memory. JSON by
  default, `?format=prometheus` for scrapers. Access: an admin session, or set
  `METRICS_TOKEN` in `.env` and send it as the `X-Metrics-Token` header
  (or `?token=`).
- Responses carry security headers (CSP, X-Frame-Options, Referrer-Policy).
  If the Content-Security-Policy ever blocks something you added, set
  `DISABLE_CSP=true` and restart.
- Every API request is logged: `docker compose logs -f app`
  (disable with `LOG_REQUESTS=false`).
- Password-reset mails fall back to the same log when `SMTP_URL` is unset.

## 5. Scaling out (optional)

Multiple `app` instances behind one proxy work out of the box: sessions
live in PostgreSQL (cached in Redis when configured) and presence/live-editing
packets are relayed between instances — through Redis pub/sub when `REDIS_URL`
is set, otherwise through PostgreSQL `LISTEN/NOTIFY` on the shared database
(v1.14; no extra service needed). Point all instances at the same
`DATABASE_URL` (and `REDIS_URL` if you use Redis).

Live co-editing (v1.13) keeps one Yjs room per open project in the process
that serves its sockets. Since v1.15 each change is **appended** to
`project_updates` about 0.4 s after it happens (usually a few dozen bytes); the
full state (`projects.ydoc` binary + the plain JSON in `projects.data`) is
rewritten only when the log is compacted — after a minute, 300 rows or 1 MB,
when the room closes, on shutdown, or when REST/exports/versions need it.
Pictures are stored once in `blobs` (key = SHA-256 of the image) and documents
refer to them by key.
With several instances the rooms exchange updates on the channel
`isodraw:collab:v1` (Redis, or PostgreSQL NOTIFY). A NOTIFY message is capped
at 8 000 bytes: larger updates (a big paste) are saved at once by the instance
that has them and the others load the saved state. Each save is
compare-and-set on `version`; an instance that loses the race folds the other's
saved state in and saves again, so no edit is overwritten. After a dropped
connection the instances catch up from the database, and every open room
checks the stored version and log position every 10 s as a safety net. Unsaved room changes are
written on `SIGTERM` (`docker compose stop` / rolling restarts).

Drag previews (v1.15) are relayed between instances on the same channel but
never stored. Through PostgreSQL NOTIFY a preview larger than one message
(dragging more than roughly 30 blocks at once) is not relayed: people on another
instance then see the blocks jump to where they were dropped instead of moving
along. Redis has no such limit.

Admin changes (feature switches, limits, a user's or a group's overrides) are
also broadcast on the Redis channel `isodraw:config`, so every instance drops
its cached copy immediately. If Redis is unreachable the instances fall back to
a 5-second cache, so a change still reaches everyone within a few seconds.

## 6. Upgrades

```sh
git pull            # or unzip the new release over the old folder
docker compose up -d --build
```

Database migrations in `server/migrations/` run automatically at app start.

**1.13 (Yjs co-editing)**: migration `009_yjs.sql` adds the nullable column
`projects.ydoc` — nothing to do by hand. Existing projects get their Yjs state
built from their JSON the first time someone opens them live.

**1.14**: no migration. Large WebSocket frames are sent in ~192 KB pieces, so
proxies need no raised message-size limit (the server rejects single frames
over 2 MB). Rooms saved by 1.13 convert their text to collaborative text the
first time they open. Redis is now optional for several instances.

**1.15**: migration `010_blobs_updates.sql` adds the tables `blobs` (pictures,
stored once) and `project_updates` (the append log) — runs by itself. Existing
projects keep working as they are: their embedded pictures move to `blobs` the
first time they are saved or opened live. New routes: `GET /api/projects/:id/state`
(the binary Yjs state a browser opens a project from), `PUT /api/blobs/:key`,
`POST /api/blobs/missing`, `GET /api/blobs/:key` (public, cached for a year —
the key is unguessable, so share links and embeds can show pictures). Responses
over 1.4 KB are gzip-compressed by the app, so the proxy need not do it. A
cross-origin frontend (`VITE_API_URL`) gets the `X-Isodraw-*` headers exposed by
CORS. Backups made with 1.15 contain the pictures; restoring an older backup
still works (its pictures are inside the documents and are moved out on save).

## Trang quản trị trong app (cấu hình lưu trong DB)

Đăng nhập bằng tài khoản có email nằm trong `ADMIN_EMAILS` → bấm avatar (góc
phải trên) → **Trang quản trị**. Toàn bộ cấu hình dưới đây lưu trong bảng
`app_settings` của PostgreSQL và áp dụng ngay (không cần restart):

- **Tính năng (cây phân cấp)**: 8 nhóm × 38 công tắc con — mỗi nhóm có công
  tắc tổng đè toàn bộ bên trong; từng chức năng nhỏ nhất (link sửa, đặt lại
  mật khẩu, snapshot tự động, hiệu ứng connector, minimap…) bật/tắt riêng.
  Tắt là ẩn khỏi UI của mọi người dùng **và** chặn ở API/WebSocket.
- **Giới hạn**: số project tối đa mỗi tài khoản, số snapshot phiên bản,
  hạn dài nhất của link chia sẻ.
- **Giao diện & thông báo**: tên ứng dụng, banner thông báo toàn hệ thống
  (info/cảnh báo), ngôn ngữ + giao diện mặc định cho người dùng mới.
- **Bảo mật**: yêu cầu xác minh email trước khi chia sẻ.

Lưu ý: `.env` vẫn là lớp hạ tầng (API key, SMTP, OAuth id, METRICS_TOKEN…).
Một tính năng cần hạ tầng (AI, mời email, OAuth) chỉ thực sự chạy khi cả
cờ trong Trang quản trị bật **và** biến môi trường tương ứng được cấu hình.

### Cấu hình theo từng người dùng

Trong **Người dùng** → bấm **Quản lý** ở một tài khoản để: tắt riêng từng
tính năng cho người đó (bảng `user_settings`; cấu hình chung vẫn là trần),
đặt giới hạn riêng (số project, dung lượng MB — để trống là theo chung),
sửa tên/email, đặt lại mật khẩu (đăng xuất mọi phiên của họ) hoặc xoá tài
khoản kèm toàn bộ project. Admin không thao tác được lên admin khác.

## Phân quyền, nhóm, nhật ký, 2 lớp, sao lưu (v1.5)

**Vai trò**
- *Admin*: mọi email trong `ADMIN_EMAILS` (không thể bị hạ quyền từ giao diện)
  và tài khoản được cấp vai trò Admin trong Người dùng → Quản lý → Vai trò.
  Chỉ admin `.env` mới quản lý được admin cấp từ panel.
- *Trưởng nhóm* (★ trong mục Nhóm): mở "Quản lý nhóm của tôi" từ hộp thoại Tài
  khoản; khoá/mở, đổi tên, đặt mật khẩu mới cho thành viên nhóm mình.
- *Người dùng*.

**Nhóm**: thành viên kế thừa công tắc tính năng và giới hạn của nhóm. Công tắc
tắt ở cấp chung, nhóm hay cá nhân đều thắng; giới hạn: giá trị cá nhân > giá
trị rộng nhất trong các nhóm (0 = không giới hạn) > cấu hình chung.

**Nhật ký** (bảng `audit_log`): ghi người làm, hành động, đối tượng, chi tiết
(với đổi cấu hình: từng khoá cũ → mới) và IP.

**Xác thực 2 lớp**: Tài khoản → Thiết lập xác thực 2 lớp (Google/Microsoft
Authenticator, 1Password…). Mất điện thoại: admin vào Người dùng → Quản lý →
Đặt lại xác thực 2 lớp. Nếu chính admin duy nhất bị khoá ngoài:

    docker compose exec db psql -U isodraw -d isodraw \
      -c "UPDATE users SET totp_enabled=false, totp_secret=NULL WHERE email='ban@vidu.com';"

**Sao lưu & khôi phục**: Trang quản trị → Sao lưu & khôi phục. File JSON chứa
mã băm mật khẩu và khoá 2 lớp — cất giữ như mật khẩu. File lớn hơn 15 MB: đặt
`MAX_BODY_MB` trong `.env` rồi `docker compose up -d app`.

**Trạng thái làm việc theo tài khoản** (bảng `user_prefs`): tự đồng bộ mỗi 2
giây khi có thay đổi; máy mới đăng nhập sẽ tải lại trang một lần để khôi phục.

## Bản 1.6 — tối ưu

- **Giữ nhật ký**: Trang quản trị → Giới hạn → *Giữ nhật ký trong (ngày)*
  (mặc định 365, 0 = giữ mãi). Lần dọn dẹp hằng giờ xoá mục cũ hơn; migration
  `007_audit_index.sql` thêm chỉ mục theo thời gian để xoá nhanh.
- **Nhiều instance**: thay đổi cấu hình được phát qua Redis (`isodraw:config`)
  nên mọi instance thấy ngay, không cần chờ.
- Không có biến môi trường mới.


## Bản 1.12 — CI, nhúng, thông báo, mẫu tổ chức

- **CI (GitHub Actions)** — `.github/workflows/ci.yml` chạy mỗi lần push: typecheck + build web,
  test client (vitest), test server, **so ảnh 3D thật** (Playwright + three.js, `e2e/visual.spec.ts`),
  luồng E2E (desktop) và `docker build`. Lần chạy đầu tiên chưa có ảnh chuẩn: job *Visual regression*
  tự chụp và đưa lên artifact **visual-baselines** — tải về, giải nén vào `e2e/visual.spec.ts-snapshots/`,
  xem lại rồi commit. Khi cố ý đổi giao diện: chạy workflow bằng tay với *update snapshots*.
- **Migration 008** (tự chạy khi app khởi động): bảng `org_assets` (mẫu & thư viện tổ chức) và
  `notifications` (chuông thông báo). Bản sao lưu từ Admin đã gồm cả mẫu/thư viện tổ chức.
- **Nhúng iframe**: chỉ URL có `?share=…&embed=1` mới được nhúng (CSP `frame-ancestors`); mọi trang khác vẫn
  `X-Frame-Options: DENY`. Cấu hình trong *Admin → Bảo mật → Nhúng vào trang khác*.
- **Lỗi trình duyệt**: lỗi JS của người dùng gửi về `POST /api/client-errors` (giới hạn theo IP, bỏ trùng 10 phút,
  che token trong URL) và nằm trong *Admin → Nhật ký → Lỗi trình duyệt* + thẻ trên trang Tổng quan.
- **Shape bị tắt**: máy chủ từ chối lưu khối MỚI dùng shape đã tắt (HTTP 422 `shapes_disabled`); khối có sẵn
  vẫn lưu được. Thêm/đổi nhóm shape trong `src/core/shapes.ts` thì chạy
  `cd server && npx tsx ../scripts/gen-shape-catalog.ts` (test `shape-catalog-sync` sẽ báo nếu quên).

## Bản 1.20 — đăng nhập công ty (SSO), bảo trì, vận hành

- **SSO (OpenID Connect)** cấu hình trong *Trang quản trị → Bảo mật & đăng nhập*, không cần sửa `.env`. Redirect URI cần đăng ký
  ở nhà cung cấp: `${PUBLIC_URL}/api/auth/oidc/callback` — đặt `PUBLIC_URL` đúng địa chỉ người dùng mở app (sau reverse proxy).
  - **Microsoft Entra ID**: App registrations → New registration (Web, redirect URI như trên) → Certificates & secrets → New client
    secret. Issuer: `https://login.microsoftonline.com/<tenant-id>/v2.0`. Muốn ánh xạ nhóm: Token configuration → Add groups claim
    (Entra gửi object ID của nhóm — dùng ID đó trong bảng ánh xạ, hoặc dùng app roles với claim `roles`).
  - **Keycloak**: Clients → Create client (OpenID Connect, Client authentication ON, Valid redirect URIs như trên). Issuer:
    `https://<keycloak>/realms/<realm>`. Client scopes → Dedicated scope → Add mapper *Group Membership*, Token Claim Name `groups`,
    tắt *Full group path*.
  - Server phải gọi được tới nhà cung cấp (discovery, token, JWKS). Issuer phải là `https://` (trừ `localhost` khi thử).
  - *Chỉ đăng nhập công ty* tắt mật khẩu và đăng ký với mọi người trừ admin — admin giữ mật khẩu để vào được khi thư mục lỗi.
  - SAML 2.0: từ bản 1.21 (xem bên dưới).
- **Bảo trì**: khi bật và đang trong khung giờ, mọi request ghi (trừ đăng nhập / đăng xuất / Admin) trả `503 {code: "maintenance"}`;
  sửa trực tiếp (Yjs) tạm dừng với người không phải admin. Đọc vẫn bình thường.
- Migration `011_admin_ops.sql` chạy tự động khi khởi động (thêm cột vào `sessions`, `users`; bảng `ai_usage`, `settings_history`).
- `/api/admin/health` dùng cho trang *Trạng thái hệ thống*; `/api/health` công khai vẫn như cũ cho load balancer.

## Bản 1.20.3 — đầu nối đăng nhập trong Trang quản trị

*Trang quản trị → Đăng nhập & kết nối* gom mọi cách đăng nhập; **lưu xong là dùng được ngay** (không khởi động lại, không sửa
`.env`). Bí mật (client secret, mật khẩu tài khoản dịch vụ LDAP) chỉ nằm trên server — trang quản trị chỉ thấy `••••••••`,
gửi lại dấu che thì server giữ nguyên giá trị cũ. Nhật ký sao lưu (backup) vẫn chứa các bí mật này: hãy cất file backup cẩn thận (từ 1.21, đặt `SECRETS_KEY` để chúng được mã hoá).

| Đầu nối | Cần nhập | Đăng ký ở nhà cung cấp |
|---|---|---|
| Keycloak / OIDC (Entra ID, Okta…) | Issuer URL, Client ID, Client secret | Redirect URI `${PUBLIC_URL}/api/auth/oidc/callback` |
| Google | Client ID, Client secret | Authorized redirect URI `${PUBLIC_URL}/api/auth/oauth/google/callback` |
| GitHub | Client ID, Client secret | Authorization callback URL `${PUBLIC_URL}/api/auth/oauth/github/callback` |
| Facebook | App ID, App secret | Valid OAuth Redirect URI `${PUBLIC_URL}/api/auth/oauth/facebook/callback` |
| LDAP / Active Directory | Địa chỉ `ldaps://dc:636` (hoặc `ldap://` + StartTLS), DN + mật khẩu tài khoản dịch vụ, Base DN, bộ lọc | — |

- Google / GitHub / Facebook: ô để trống thì dùng khoá trong `.env` (như trước); tắt công tắc trong trang quản trị là tắt hẳn,
  kể cả khi `.env` có khoá. Tính năng *Đăng nhập OAuth* ở mục Tính năng phải đang bật.
- **LDAP**: người dùng gõ tên đăng nhập + mật khẩu ở tab "{tên}" trong hộp thoại đăng nhập. Server dùng tài khoản dịch vụ (chỉ
  cần quyền đọc) tìm đúng **một** mục theo bộ lọc (`{username}` được escape theo RFC 4515), rồi bind bằng DN của người đó với
  mật khẩu họ gõ (mật khẩu rỗng luôn bị từ chối). E-mail lấy từ thuộc tính `mail` (hoặc `userPrincipalName`, hoặc
  `tên-đăng-nhập@tên-miền` nếu đặt *Tên miền e-mail*); tài khoản khớp theo DN đã liên kết, rồi theo e-mail.
  - Nhóm: thuộc tính `memberOf` (AD; OpenLDAP cần overlay `memberof`) và/hoặc tìm trong *Base DN của nhóm* với bộ lọc
    `(member={dn})`. Ánh xạ theo tên nhóm (CN) hoặc DN đầy đủ; nhóm trùng tên với nhóm trong app tự khớp.
  - Nút **Kiểm tra kết nối** chạy từng bước (kết nối → tài khoản dịch vụ → tìm người → kiểm tra mật khẩu) với cấu hình đang
    hiện trên màn hình, báo lỗi dễ hiểu (sai cổng, DNS, chứng chỉ, base DN, mật khẩu dịch vụ), không tạo tài khoản.
  - LDAPS với CA nội bộ: thêm `NODE_EXTRA_CA_CERTS=/certs/company-ca.pem` (mount file vào container). Chỉ tắt *Kiểm tra chứng
    chỉ* khi thử nghiệm.
  - Active Directory: bộ lọc mẫu `(&(objectCategory=person)(objectClass=user)(|(sAMAccountName={username})(userPrincipalName={username})))`.
- *Chỉ đăng nhập công ty* (ở Keycloak/OIDC hoặc LDAP): mật khẩu cục bộ và đăng ký chỉ còn cho admin.
- Đăng nhập LDAP đi qua giới hạn số lần thử của mục Bảo mật (theo IP / 15 phút) và mở trong giờ bảo trì như đăng nhập thường.

## Bản 1.21 — bảo mật & vận hành

### Biến môi trường mới

```env
# Mã hoá bí mật lưu trong CSDL (client secret, mật khẩu dịch vụ LDAP, khoá S3, webhook cảnh báo).
# 64 ký tự hex, base64 32 byte, hoặc một câu mật khẩu dài. GIỮ CẨN THẬN: mất khoá = phải nhập lại mọi bí mật.
SECRETS_KEY=<openssl rand -hex 32>

# Thư mục gốc cho sao lưu tự động kiểu "thư mục" (docker-compose đã mount volume app-backups vào đây).
BACKUP_DIR=/data/backups

# Chỉ dùng khi lỡ tự khoá mình khỏi Trang quản trị bằng danh sách IP: đặt true, khởi động lại, sửa danh sách, rồi bỏ đi.
# ADMIN_IPS_OFF=true
```

- `SECRETS_KEY`: lần khởi động đầu tiên có khoá, mọi bí mật cũ được mã hoá tại chỗ (`enc:v1:…`, AES-256-GCM). Không có khoá thì
  vẫn chạy như cũ (lưu thường) và *Trạng thái hệ thống* nhắc đặt khoá. Đổi khoá: chưa hỗ trợ xoay khoá tự động — giữ nguyên khoá
  cũ. Bản backup chứa dạng đã mã hoá, phục hồi sang máy khác cần cùng khoá.
- `BACKUP_DIR` phải ghi được bởi user `node` trong container (Dockerfile đã tạo sẵn `/data/backups`). Nên mount lên ổ khác hoặc
  ổ mạng; *Thư mục con* trong Trang quản trị luôn nằm dưới `BACKUP_DIR`.

### SAML 2.0

| Cho IdP | Giá trị |
|---|---|
| Entity ID / Identifier | `${PUBLIC_URL}/api/auth/saml/metadata` (hoặc giá trị bạn tự đặt) |
| Reply URL / ACS (HTTP-POST) | `${PUBLIC_URL}/api/auth/saml/acs` |
| Metadata SP | `${PUBLIC_URL}/api/auth/saml/metadata` |

Nhập ở app: URL đăng nhập SSO của IdP (HTTP-Redirect), chứng chỉ ký (PEM / base64), tuỳ chọn Entity ID của IdP. Phản hồi phải có
chữ ký (response hoặc assertion), đúng audience, còn hạn và trả lời một yêu cầu do chính server tạo trong 10 phút (mỗi phản hồi
chỉ dùng được một lần — lưu trong Redis/bộ nhớ đệm). Đồng hồ server phải đúng (NTP).
- **ADFS**: Relying Party Trust → *Import data about the relying party from a file / URL* bằng metadata trên; Claim rule gửi
  `E-Mail-Addresses` → `email`, `Display-Name` → `displayName`, `Token-Groups` → `groups`.
- **Entra ID**: Enterprise applications → New → Non-gallery → Single sign-on → SAML; Identifier + Reply URL như bảng; thuộc tính
  e-mail thường là `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress` — nhập đúng tên đó vào *Thuộc tính e-mail*.
- `/api/auth/saml/acs` nhận POST từ trang IdP nên được miễn kiểm tra CSRF; reverse proxy không được chặn POST từ domain khác.

### Đăng nhập, phiên, IP

- **Chính sách mật khẩu** áp dụng cho mật khẩu mới (đăng ký, đổi, đặt lại, admin đặt); mật khẩu cũ vẫn dùng được.
- **Tự đăng xuất khi không hoạt động**: tính theo request ghi hoặc tín hiệu hoạt động của trang (tối đa 1 lần / phút); máy chủ trả
  header `X-Isodraw-Signed-Out: idle` và tab tự đăng xuất.
- **IP Trang quản trị**: dùng IP thật của người dùng → phía sau reverse proxy phải có `TRUST_PROXY=true` và proxy đặt
  `X-Forwarded-For`. Ngoài danh sách thì `/api/admin/*` trả 403; phần còn lại của app không bị ảnh hưởng.
- **LDAP dọn tài khoản**: tìm theo DN đã liên kết (base scope) bằng tài khoản dịch vụ; AD dùng bit `ACCOUNTDISABLE` của
  `userAccountControl`, OpenLDAP dùng `nsAccountLock` / `pwdAccountLockedTime`. Khi ≥ 5 tài khoản và hơn một nửa bị đánh dấu thì
  dừng, không khoá ai, và báo lỗi trong nhật ký.
- **Bảo trì**: nút đăng nhập bị khoá với mọi người; quản trị viên vào `${PUBLIC_URL}/?signin`.

### Sao lưu tự động & cảnh báo

- **S3 / MinIO**: cần quyền `s3:PutObject`, `s3:GetObject`, `s3:ListBucket`, `s3:DeleteObject` trên bucket/prefix. MinIO và hầu hết
  storage tự host: bật *Path-style*; AWS: tắt và để trống *Endpoint*. Ký SigV4, không cần thư viện AWS.
- Mỗi bản: `isodraw-backup-YYYY-MM-DD-HH-MM-SS.json.gz` (giờ UTC), đọc lại + giải nén + kiểm tra JSON sau khi ghi; giữ N bản mới nhất (xoá bản cũ do
  chính app tạo). Nhiều máy chủ: khoá trong Redis đảm bảo mỗi khung giờ chỉ một máy chạy. Phục hồi: tải bản về, giải nén (`gunzip`), dùng
  *Sao lưu → Khôi phục từ bản sao lưu* như trước.
- **Cảnh báo**: kiểm tra mỗi phút; gửi khi lỗi xuất hiện 2 lần liên tiếp, nhắc lại sau *thời gian chờ*, và báo khi đã ổn. E-mail
  cần `SMTP_URL`. Webhook: Teams *Incoming Webhook* (MessageCard), Teams *Workflows* (Power Automate, adaptive card), Slack
  Incoming Webhook, hoặc bất kỳ URL nhận `{"text": …}`. Server phải gọi ra được tới URL đó (mở firewall chiều đi).

### Hiệu năng tải trang

Bản build tách thành `vendor-three`, `vendor-react`, `vendor-dexie`, `vendor-yjs` và các phần tải khi cần (hộp thoại đăng nhập,
hướng dẫn). Cấu hình cache tĩnh dài hạn cho `/assets/*` (tên file có hash) ở reverse proxy nếu muốn.

## Bản 1.22 — Trang quản trị: vai trò, tích hợp, nhiều máy chủ

Không có biến môi trường mới. Migration `012_admin_v122.sql` tự chạy khi khởi động: cột `users.must_change_password`, bảng
`api_tokens`, `webhooks`, chỉ mục cho tìm người dùng và lọc nhật ký theo hành động.

### Vai trò

| Vai trò | Được làm |
|---|---|
| *Admin* (`ADMIN_EMAILS` hoặc cấp trong panel) | Mọi thứ |
| *Hỗ trợ* | Xem mọi mục; khoá / mở khoá, đăng xuất thiết bị, đặt mật khẩu (kể cả mật khẩu tạm), xem project chỉ đọc, *Lưu ngay* phòng sửa chung |
| *Kiểm toán viên* | Chỉ xem mọi mục (cấu hình, nhật ký, người dùng, project) — mọi thao tác ghi bị server trả 403 |

Hỗ trợ và kiểm toán viên cũng phải bật 2 lớp nếu chính sách yêu cầu cho quản trị viên, và chịu danh sách IP của Trang quản trị.
Chỉ admin `.env` thao tác được lên tài khoản có vai trò quản trị.

### API token

*Tích hợp → API token → Tạo token*. Token chỉ hiện một lần; server chỉ lưu SHA-256.

```bash
curl -H "Authorization: Bearer idt_…" https://draw.example.com/api/admin/stats
curl -H "Authorization: Bearer idt_…" "https://draw.example.com/api/admin/users?limit=200&offset=0&status=inactive"
curl -H "Authorization: Bearer idt_…" https://draw.example.com/api/admin/users.csv -o users.csv
```

- *Chỉ đọc*: mọi `GET /api/admin/*` và `/api/metrics`. *Quản trị*: thêm quyền ghi trên `/api/admin/*`. *SCIM*: chỉ `/api/scim/v2/*`.
- Bearer token không dùng được cho API của người dùng thường (`/api/projects`, …) và không cần header CSRF.
- Mỗi thao tác ghi bằng token được ghi nhật ký với `via: token:<tên>`; thu hồi có hiệu lực ngay trên mọi máy chủ.

### Webhook

Mỗi sự kiện nhật ký thuộc nhóm đã chọn được POST JSON tới URL (phải là `https://`, trừ `http://localhost` để thử):

```json
{ "id": 123, "event": "user.lock", "category": "user", "at": "2026-12-04T08:00:00.000Z",
  "actor": { "id": "…", "email": "admin@cty.vn" }, "target": "…", "ip": "10.0.0.5", "detail": { }, "app": "Iso Draw Studio" }
```

Header: `X-Isodraw-Event`, `X-Isodraw-Delivery` (id duy nhất của lần gửi, dùng chống trùng), `X-Isodraw-Signature: sha256=<hex>`
= HMAC-SHA256 của **nguyên văn body** với khoá ký (`whsec_…`, hiện một lần khi tạo / đổi). Kiểm tra ví dụ (Node):

```js
const ok = crypto.timingSafeEqual(Buffer.from(req.headers['x-isodraw-signature']),
  Buffer.from('sha256=' + crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex')));
```

Lỗi mạng hoặc 5xx: thử lại sau 5 giây và 30 giây. Nhóm sự kiện: `auth, user, group, project, share, settings, backup, org,
token, webhook, broadcast, room, client` (hoặc `*` = tất cả). Server phải gọi ra được URL đó (mở firewall chiều đi).

### SIEM

*Tích hợp → SIEM*:
- **Syslog** RFC 5424, facility 13 (log audit), `APP-NAME` = tên ứng dụng bỏ khoảng trắng (vd. `IsoDrawStudio`), `MSGID` = tên
  sự kiện, message là JSON như webhook. UDP (mặc định 514), TCP hoặc TLS (mỗi dòng kết thúc bằng xuống dòng; chứng chỉ máy nhận
  phải hợp lệ). Sự kiện thất bại / khoá / xoá / thu hồi mức *warning*, còn lại *notice*.
- **HTTP**: POST `{"time": …, "host": …, "source": "isodraw", "sourcetype": "isodraw:audit", "event": {…}}` (dạng Splunk HEC).
  *Header xác thực* là giá trị của `Authorization`, ví dụ `Splunk <token>` hoặc `ApiKey …` — lưu mã hoá nếu đã đặt `SECRETS_KEY`.
- Gửi không chặn request của người dùng; trạng thái (đã gửi / lỗi / lỗi cuối) hiện trong mục SIEM, có nút *Gửi thử*.

### SCIM 2.0

1. *Tích hợp → API token* → tạo token phạm vi **SCIM** (nên để *Không hết hạn* hoặc nhớ gia hạn).
2. *Tích hợp → Cấp phát tài khoản SCIM* → tick *Nhận cấp phát SCIM*, chọn hành vi khi directory xoá người (khoá / xoá) và nhóm
   mặc định → **Lưu thay đổi**.
3. Ở IdP:
   - **Entra ID**: Enterprise application → Provisioning → Automatic; *Tenant URL* = `${PUBLIC_URL}/api/scim/v2`, *Secret Token* =
     token ở bước 1; *Test Connection*. Mapping mặc định dùng `userPrincipalName` → `userName`: nếu UPN khác e-mail, đổi sang `mail`.
   - **Okta**: App → Provisioning → SCIM connector base URL như trên, *Unique identifier field* = `userName`, *Authentication
     Mode* = HTTP Header (Bearer).
   - **Keycloak / OneLogin**: cùng base URL và Bearer token.

Hỗ trợ: `Users` (GET lọc `userName eq` / `externalId eq`, POST, PUT, PATCH, DELETE), `Groups` (GET, POST, PUT, PATCH add / remove /
replace members, DELETE), `ServiceProviderConfig`, `ResourceTypes`, `Schemas`. `active=false` → khoá tài khoản và đăng xuất mọi
thiết bị. Tài khoản trong `ADMIN_EMAILS` không bao giờ bị SCIM thay đổi.

### Nhiều máy chủ

Mỗi instance ghi nhịp vào Redis mỗi 10 giây (`isodraw:inst:<id>`, hết hạn sau 35 giây) — *Trạng thái hệ thống → Máy chủ* liệt kê
mọi instance còn sống. *Lưu ngay* / *Đóng phòng* phát qua kênh Redis `roomctl` nên chạy trên máy đang giữ phòng đó. Không có Redis
thì chỉ thấy máy hiện tại.

### Nhận diện tổ chức

Logo và biểu tượng tab lưu trong cấu hình (ảnh PNG / JPEG / WebP / GIF / SVG, logo ≤ 160 KB, biểu tượng ≤ 60 KB), phục vụ ở
`/api/branding/logo` và `/api/branding/favicon` với cache dài hạn (`?v=` đổi khi thay ảnh) và CSP `sandbox` (SVG không chạy được script).

## Bản 1.23 — dữ liệu lớn

Không có biến môi trường mới. Migration `013_scale.sql` tự chạy khi khởi động:
- cột `data_bytes` (kích thước sơ đồ / phiên bản, trigger tự cập nhật) — thêm tức thì; dòng cũ được máy chủ điền dần ở
  nền sau khi khởi động (200 dòng / lần, `FOR UPDATE SKIP LOCKED`, không khoá bảng). Log: `stored the size of N diagrams`.
- `audit_log` thành bảng phân vùng theo tháng UTC (`audit_log_YYYYMM` + `audit_log_default`). Dữ liệu cũ được chép một
  lần trong migration (đo: 3,5 giây / 1 triệu dòng). Mỗi giờ một máy chủ (khoá advisory) tạo sẵn 2 tháng tới và — nếu
  *Giữ nhật ký* > 0 — `DROP` các tháng đã hết hạn, rồi xoá phần lẻ của tháng giáp ranh. `pg_dump` / restore xử lý bảng
  phân vùng bình thường.

### Sao lưu dạng luồng

- `GET /api/admin/backup?gz=1` — file `.json.gz`; không có `?gz=1` thì JSON (nén trên đường truyền nếu client nhận gzip).
  Đọc trong một giao dịch `REPEATABLE READ READ ONLY` (một snapshot nhất quán) bằng cursor, 20–500 dòng mỗi lần; giao
  dịch mở trong suốt thời gian tải, nên VACUUM chờ nó xong (như pg_dump).
- `POST /api/admin/backup/restore` — gửi file nguyên dạng với `Content-Type: application/octet-stream` (hoặc
  `application/gzip`); vẫn nhận `{"dump": {...}}` dạng JSON như trước (giới hạn `MAX_BODY_MB`). Toàn bộ trong một giao
  dịch; tài khoản khớp theo id, nếu không thì theo e-mail.
- Script với API token phạm vi *Quản trị*:

```bash
curl -H "Authorization: Bearer idt_…" "https://draw.example.com/api/admin/backup?gz=1" -o isodraw.json.gz
curl -X POST -T isodraw.json.gz -H "Authorization: Bearer idt_…" -H "Content-Type: application/gzip" \
     https://draw.example.com/api/admin/backup/restore
```

- Sao lưu tự động lên S3: file > 32 MB dùng multipart upload (cần thêm quyền `s3:AbortMultipartUpload`; MinIO / Ceph /
  Wasabi đều hỗ trợ); phần dở dang bị hủy nếu lỗi. Thư mục: file viết thành `.<tên>.partial` rồi đổi tên.

### Sao lưu lớn (Large backups)

Máy chủ ứng dụng nhận file khôi phục bất kể kích thước (chỉ admin; mỗi bản ghi tối đa max(64 MB, 2 × `MAX_BODY_MB`)).
Reverse proxy phía trước thường chặn trước — nginx mặc định 1 MB (cấu hình mẫu ở trên đặt 20 MB). Thêm hai location
này **trước** `location /`:

```nginx
location = /api/admin/backup/restore {
    proxy_pass http://127.0.0.1:8787;
    client_max_body_size 0;           # không giới hạn (route chỉ dành cho admin)
    proxy_request_buffering off;      # chuyển thẳng cho app khi dữ liệu đến, không ghi tạm ra đĩa
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
}
location = /api/admin/backup {
    proxy_pass http://127.0.0.1:8787;
    proxy_buffering off;              # trình duyệt nhận dữ liệu ngay khi máy chủ ghi
    proxy_read_timeout 3600s;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
}
```

Caddy không giới hạn kích thước body mặc định. Nếu proxy trả 413, Trang quản trị báo kèm tên mục này.

### Phiên bản

*Giới hạn → Thưa dần phiên bản tự động cũ* (bật sẵn): phiên bản tự động (không tên) quá 24 giờ chỉ giữ bản cuối mỗi
ngày (UTC) trong 30 ngày, rồi bản cuối mỗi tuần (thứ Hai–Chủ nhật). Phiên bản có tên luôn giữ. Chạy mỗi lần tạo phiên
bản (project đó) và mỗi ngày một lần cho mọi project. Tắt nếu cần giữ đủ mọi bản tự động (giới hạn *Số snapshot* vẫn áp dụng).

### Tải trang

Từ điển tiếng Việt (`i18n-vi-*.js`, ~43 kB gzip) chỉ tải khi giao diện là tiếng Việt; phần chữ của Trang quản trị
(`i18n-vi-admin-*.js`) tải cùng Trang quản trị. Mọi file đều có trong `precache.json` (offline). Cache dài hạn cho
`/assets/*` như trước.

## Bản 1.24 — chia sẻ trong tổ chức

Không có biến môi trường mới. Migration `014_team_projects.sql` tự chạy khi khởi động (thêm cột và bảng, không chép dữ liệu):
- `projects.group_id` (nhóm sở hữu — project nhóm), `projects.group_role` (`view` / `edit` cho thành viên nhóm);
- `project_members.role` thêm `manage`, cột `added_by`;
- `project_groups` (nhóm được thêm vào project, quyền `view` / `edit` / `manage`);
- `project_page_locks` (trang chỉ người / nhóm được chọn sửa).

### Quyền
Quyền của một người = mạnh nhất trong: chủ sở hữu; trưởng nhóm của project nhóm (như chủ sở hữu); thành viên nhóm
(`group_role`); được thêm riêng; nhóm được thêm. `manage` tính như `edit` khi công tắc *Vai trò Quản lý* tắt với người đó.
Kiểm tra ở mọi route REST, khi mở kết nối sửa trực tiếp (WebSocket) và với từng thay đổi Yjs lên trang khoá (hoàn lại,
gửi cho mọi người — cả người gửi). Mỗi thay đổi quyền ngắt các kết nối sửa trực tiếp của project trên mọi máy chủ (qua
Redis) để chúng nối lại với quyền mới; đổi thành viên nhóm cũng vậy.

### API (cho script)
| Route | Ai | Việc |
|---|---|---|
| `GET /api/projects/:id/access` | ai mở được | quyền của tôi, chủ sở hữu, nhóm, người, nhóm được thêm, trang khoá, chính sách |
| `POST /api/projects/:id/members` `{email|userId, role}` | chủ, quản lý (người sửa nếu bật) | thêm / đổi quyền một người |
| `DELETE /api/projects/:id/members/:uid` | chủ, quản lý; chính người đó (rời) | gỡ |
| `POST /api/projects/:id/groups` `{groupId, role}` · `DELETE …/groups/:gid` | chủ, quản lý | thêm / gỡ cả nhóm |
| `PUT /api/projects/:id/team` `{groupId|null, role}` | chủ, trưởng nhóm | đưa vào / ra khỏi nhóm |
| `PUT /api/projects/:id/locks/:pageId` `{userIds, groupIds}` · `DELETE …` | chủ, quản lý | người sửa từng trang |
| `POST /api/projects` `{…, groupId, groupRole}` | thành viên nhóm (theo quy tắc) | tạo project nhóm |
| `GET /api/me/groups` · `GET /api/share-targets?q=` | đã đăng nhập | nhóm của tôi · gợi ý người / nhóm |

Gợi ý người: người trong nhóm của mình; nếu quy tắc là *bất kỳ ai*, gõ từ 2 ký tự sẽ tìm thêm trong toàn máy chủ (tối đa
10 kết quả, không bao giờ trả cả danh sách).

### Cài đặt
`settings.sharing = { scope: 'anyone' | 'groups', teamCreators: 'members' | 'managers', teamDefaultRole: 'view' | 'edit' }`;
công tắc trong `features.collaboration`: `shareUsers`, `shareUserEdit`, `shareGroups`, `projectManagers`, `groupProjects`,
`pageLocks`, `editorsShare`. Cài đặt lưu từ bản cũ: *Chia sẻ với người dùng* theo *Link chia sẻ*, *Người và nhóm được sửa*
theo *Link sửa* (giữ đúng hành vi cũ), kể cả các ghi đè theo nhóm / người đã có.
