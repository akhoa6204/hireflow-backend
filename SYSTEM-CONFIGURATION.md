# Cấu hình hệ thống HireFlow

## ERD và schema

```mermaid
erDiagram
    USER o|--o{ SYSTEM_CONFIG : "cập nhật"
    SYSTEM_CONFIG {
        uuid id PK
        string key UK
        string value
        string category
        string dataType
        boolean isSensitive
        string description
        uuid updatedById FK
        datetime createdAt
        datetime updatedAt
    }
```

Migration `20261204120000_system_config` thêm bảng và khóa ngoại tùy chọn đến `User`. Khi người sửa bị xóa, bản ghi cấu hình vẫn tồn tại. Migration giữ nguyên bảng tài khoản Google và token hiện có.

## Quy tắc và use case

Administrator xem hoặc chỉnh sửa nhóm cấu hình. Registry backend quy định key được phép, kiểu, giới hạn và trường nhạy cảm. Bỏ trống ô bí mật khi cập nhật sẽ giữ giá trị cũ. Boolean `false` và trường thường đã lưu rỗng có giá trị ưu tiên hơn ENV. Danh sách API trả trạng thái đã thiết lập và metadata cập nhật. Các request đang chạy giữ snapshot đã đọc. Cùng tiến trình tải cấu hình mới ngay sau transaction. Những tiến trình khác làm mới cache tối đa 10 giây sau khi đọc gần nhất.

Cấu hình nhạy cảm dùng AES-256-GCM, nonce ngẫu nhiên và tên key làm dữ liệu xác thực bổ sung. Khóa mục đích cấu hình được tách bằng HKDF-SHA256 từ `TOKEN_ENCRYPTION_KEY`. Cơ chế mã hóa token của HR tiếp tục dùng khóa và định dạng cũ. Cần lưu khóa gốc cùng kế hoạch khôi phục dữ liệu.

Google Forms, Drive, Gmail, Calendar và Meet dùng chung OAuth client theo cấu hình đang hoạt động. Lập lịch Meet tiếp tục qua Calendar. Cờ Gmail và Forms điều khiển đồng bộ tự động chung. Calendar có cờ riêng. Google, Cloudinary và SMTP có cờ bật/tắt tổng. Đổi OAuth Client ID có thể yêu cầu HR kết nối lại. Đổi Cloudinary cloud cần chuyển CV sang cloud mới trước. Với tài khoản SMTP, việc đổi host hoặc cổng yêu cầu nhập lại thông tin xác thực.

## API

| Phương thức | Endpoint dưới `/api/v1/system-config` | Mục đích |
|---|---|---|
| GET | `/` | Tất cả cấu hình đã che secret |
| GET | `/:category` | Một nhóm cấu hình |
| PUT | `/:category` | Lưu tập trường `{ "values": { ... } }` trong một transaction |
| POST | `/:category/test` | Kiểm tra cấu hình hiện tại kết hợp dữ liệu đang sửa, không lưu |
| GET | `/integrations/status` | Trạng thái đã cấu hình và bật/tắt |

Tất cả endpoint yêu cầu role ADMIN. Category hỗ trợ `google`, `cloudinary`, `smtp`, `company`, `system`. Probe SMTP xác minh kết nối, không gửi email. Probe Google kiểm tra phản hồi của OAuth client tại Google. Cần kết nối bằng tài khoản HR để xác minh callback và quyền của từng API.

## Giao diện

Vào **Tài khoản → Cấu hình hệ thống** với tài khoản Administrator. Trang có năm nhóm Google, Cloudinary, SMTP, Thông tin công ty và Cài đặt hệ thống. Thông tin về người cập nhật và thời điểm cập nhật nằm cạnh vùng thao tác.

## ENV và triển khai

Giữ `DATABASE_URL`, `POSTGRES_PASSWORD`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_ORIGIN`, `NODE_ENV`, `HOST`, `PORT`, `BACKEND_PORT` và biến seed/test nếu môi trường tương ứng cần dùng. Các biến chỉ xuất hiện trong ENV cũ nhưng không được backend đọc, chẳng hạn `PUBLIC_URL` và `CLOUDINARY_ROOT_FOLDER`, không được import.

Sau khi CI xác minh bản backend và người vận hành duyệt digest, chạy quy trình backup/migration của bộ cài ASUS. Giữ file ENV hiện tại. Xác minh API mới trước khi merge và triển khai frontend. Chạy từ PowerShell trên ASUS sau khi container backend mới sẵn sàng.

```powershell
docker.exe exec hireflow-prod-backend-1 node dist/cli/import-system-config.js
docker.exe exec hireflow-prod-backend-1 node dist/cli/import-system-config.js --apply
docker.exe exec hireflow-prod-backend-1 node dist/cli/import-system-config.js
```

Mặc định lệnh chạy dry-run. Lệnh chỉ in tên key. Import bỏ qua key đã có, kể cả khi Admin đã lưu rỗng hoặc tắt. Sau khi đối chiếu rằng các key đang dùng đã lưu vào database và kiểm tra các tích hợp, các biến sau không còn cần cho alias tương ứng. Thay đổi file ENV là một thao tác vận hành riêng.

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
- `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_PHONE`, `COMPANY_WEBSITE`
- `SYNC_ENABLED`, `CALENDAR_SYNC_ENABLED`
- Nếu đã dùng qua ENV, `GOOGLE_ENABLED`, `CLOUDINARY_ENABLED`, `SMTP_ENABLED`

Compose hiện tại truyền các biến cũ vào container để hỗ trợ fallback và import. Không xóa fallback trước đợt xác minh. Sau khi áp dụng migration, bộ rollback tự động từ chối image không chứa checksum migration mới. Ưu tiên sửa tiến với image có đủ lịch sử migration. Chỉ khôi phục database từ backup sau khi người vận hành xác nhận.

### Thư mục lưu trữ Cloudinary

Trong **Cấu hình hệ thống → Cloudinary**, chỉnh **Thư mục gốc lưu tài liệu** (`CLOUDINARY_ROOT_FOLDER`). Mặc định là `hrflow`. Cấu hình trong PostgreSQL áp dụng cho lần tải lên tiếp theo và ghi đè giá trị ENV. Không cần khởi động lại backend. Tên thư mục có thể gồm nhiều cấp phân cách bằng `/`. Mỗi cấp dùng chữ cái ASCII, chữ số, dấu gạch dưới hoặc dấu gạch ngang. Dùng tên kỹ thuật, tránh đưa thông tin ứng viên vào tên thư mục.

- Container production dùng `hrflow/production`. Backend chạy ngoài chế độ production dùng `hrflow/development`.
- CV nhập từ Gmail, Forms hoặc nhập thủ công được tải lên `resumes/YYYY/MM`. PDF/DOCX được chọn làm CV từ Gmail vẫn thuộc nhóm CV. Các tệp đính kèm Gmail khác hiện đọc trực tiếp từ Gmail, chưa được nhân bản sang Cloudinary.
- Quy tắc đường dẫn dành cho `attachments/YYYY/MM`, `avatars`, `certificates` và `offer-letters` đã được xác định. Các thư mục này xuất hiện khi phát sinh upload tương ứng. Hiện tại chưa có luồng lưu lâu dài cho các nhóm này.
- Năm và tháng tính theo thời điểm tải lên tại Việt Nam. Dynamic dùng `asset_folder` và tách đường dẫn thư mục khỏi Public ID. Fixed dùng `folder` và Cloudinary trả về Public ID đầy đủ. Màn hình quản trị hiển thị mode do Cloudinary báo qua Admin API.
- Public ID mới dùng UUID và phần mở rộng chuẩn của tệp raw. Backend lưu chính Public ID từ phản hồi Cloudinary để phục vụ xem, tải và dọn tệp thử hoặc tệp chưa nhập thành công. Thay đổi thư mục gốc không cập nhật các bản ghi cũ. Giữ nguyên Cloudinary product environment chứa các tài liệu cũ.
- CV vẫn dùng `resource_type: raw` và `type: authenticated`. Đường dẫn Cloudinary ký ngắn hạn chỉ được gọi bên trong backend sau khi kiểm tra quyền của nhóm. Giữ cấu hình **Allow delivery of PDF and ZIP files** đang dùng.

### Google Picker for team CV backup destinations

Enable Google Picker API in the same Google Cloud project as the backend Drive OAuth client.
In **System configuration → Google integration**, enter the Google Cloud project number and
the restricted browser API key. Picker reuses the Google OAuth Client ID already configured
in that tab. Authorize the frontend origin on the OAuth web client, and restrict the browser
key to the frontend origin and `https://docs.google.com/*` with Google Picker API enabled.
The API key is encrypted at rest and delivered to the team lead's browser when opening Picker.
Configuration changes take effect without rebuilding the frontend. Existing
`VITE_GOOGLE_PICKER_*` settings are used as a fallback when neither runtime Picker field is set.

The team lead selects the folder using the same Google account connected in HireFlow.
Picker uses a browser token limited to `drive.file`. The backend independently validates
authorization and write access before saving the destination.
