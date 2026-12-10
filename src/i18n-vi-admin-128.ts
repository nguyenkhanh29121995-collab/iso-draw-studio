/** Vietnamese strings added in v1.28 (UI review A1–A8) that only the Admin panel uses. Spread into
 *  i18n-vi-admin.ts, so they load with the panel. */
export const VI_ADMIN_128: Record<string, string> = {
  // A1 · unsaved changes
  'Save your changes?': 'Lưu thay đổi?',
  'Some settings were changed but not saved yet.': 'Một số cài đặt đã được sửa nhưng chưa lưu.',
  'Save and close': 'Lưu và đóng',
  'Keep editing': 'Tiếp tục sửa',
  'Your unsaved changes from before were kept.': 'Các thay đổi chưa lưu từ lần trước vẫn được giữ.',
  'Discard them': 'Bỏ chúng',
  'Discard your unsaved changes?': 'Bỏ các thay đổi chưa lưu?',
  'Settings changed on the server. Your draft has been kept.': 'Cài đặt vừa được thay đổi trên máy chủ. Bản nháp của bạn vẫn được giữ.',
  // A2 · confirmations
  'Lock {name}?': 'Khoá tài khoản {name}?',
  'They are signed out on every device at once and cannot sign in until the account is enabled again. Their projects are kept.': 'Người này bị đăng xuất ngay trên mọi thiết bị và không đăng nhập được cho tới khi tài khoản được mở lại. Project của họ vẫn được giữ.',
  'Lock account': 'Khoá tài khoản',
  'Move “{name}” to the trash?': 'Chuyển “{name}” vào thùng rác?',
  'The owner and the people it is shared with lose access until it is restored. Trashed projects are deleted for good after the retention period.': 'Chủ sở hữu và những người được chia sẻ sẽ mất quyền truy cập cho tới khi project được khôi phục. Project trong thùng rác bị xoá hẳn sau thời gian lưu giữ.',
  'Move to the trash': 'Chuyển vào thùng rác',
  // A3 · row actions
  'More actions for {name}': 'Thao tác khác với {name}',
  'Copy the project ID': 'Sao chép ID project',
  // A4 / A5 · navigation
  'Admin section': 'Mục quản trị',
  'Shapes & templates': 'Khối & mẫu',
  'Limits & AI': 'Giới hạn & AI',
  'Maintenance & backup': 'Bảo trì & sao lưu',
  // A6 · layout
  'Layout options': 'Tuỳ chọn bố cục',
  'This page has no cards to rearrange': 'Trang này không có thẻ nào để sắp xếp',
  // A7 · users
  'Everyone except guest accounts': 'Mọi người trừ tài khoản khách',
  'Accounts and guests': 'Tài khoản và khách',
  // A8 · overview
  'Open the list': 'Mở danh sách',
  'Needs attention': 'Cần xử lý',
  'Nothing needs attention.': 'Không có gì cần xử lý.',
  'Email is not set up: password resets and invitations are only printed to the server log.': 'Chưa cấu hình email: link đặt lại mật khẩu và lời mời chỉ được in ra log của máy chủ.',
  '{n} account(s) have no two-factor authentication.': '{n} tài khoản chưa bật xác thực 2 lớp.',
  'Show them': 'Xem danh sách',
  'Your own account has no two-factor authentication.': 'Tài khoản của bạn chưa bật xác thực 2 lớp.',
  'Admins are not required to use two-factor authentication.': 'Admin chưa bị bắt buộc dùng xác thực 2 lớp.',
  'Open Security': 'Mở Bảo mật',
  'Automatic backups are off.': 'Sao lưu tự động đang tắt.',
  'Open Backup': 'Mở Sao lưu',
  'How to enable': 'Cách bật',
  'in .env, then restart the server (see docs/DEPLOY.md)': 'trong file .env, rồi khởi động lại máy chủ (xem docs/DEPLOY.md)',
  'Configure': 'Cấu hình',
  // strings the panel already used without a Vietnamese entry
  'Access denied': 'Không có quyền truy cập',
  'Reconnecting…': 'Đang kết nối lại…',
  'LDAP settings': 'Cài đặt LDAP',
  'Load more': 'Tải thêm',
  // the entry under the "Security & sign-in" group (the group name is not repeated)
  'Security settings': 'Thiết lập bảo mật',
};
