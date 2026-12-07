# Hướng dẫn sử dụng HireFlow cho công ty có 1 Admin và 1 HR Lead

Hướng dẫn này dành cho công ty có một người quản trị hệ thống và một người trực tiếp phụ trách tuyển dụng. Ví dụ xuyên suốt dùng nhóm **Tuyển dụng Công ty Mẫu** và vị trí **Backend Developer**. Đăng nhập từ [trang HireFlow](https://hireflow.io.vn/).

## 1. Ai làm việc gì?

| Công việc | Admin | HR Lead |
| --- | --- | --- |
| Tài khoản và nhóm | Mời HR, tạo nhóm, quản lý thành viên và bổ nhiệm trưởng nhóm | Quản lý thành viên trong nhóm theo quyền trưởng nhóm |
| Vị trí tuyển dụng | Có thể tạo vị trí và chọn một nhóm phụ trách, xem và quản lý vị trí toàn công ty | Tạo và vận hành vị trí của nhóm mình |
| Ứng viên | Xem hồ sơ toàn công ty, hỗ trợ bàn giao khi cần | Tiếp nhận, sàng lọc và xử lý hồ sơ của nhóm |
| Gmail và Google Forms | Xem danh sách biểu mẫu theo phạm vi quản trị. Hộp thư Gmail thuộc tài khoản HR đã kết nối | Kết nối Gmail cá nhân, kết nối Forms và xử lý hồ sơ từ các kênh này |
| Lịch phỏng vấn | Xem lịch của tất cả các nhóm | Đặt lịch, gửi lời mời, theo dõi phản hồi và xử lý phỏng vấn của nhóm |
| Sao lưu CV | Cấu hình tích hợp và quản lý thư mục sao lưu của các nhóm | Cấp quyền Google cho thư mục nhóm, theo dõi và thử lại các CV lỗi |

Với một HR duy nhất, dùng **một nhóm tuyển dụng** và mời HR với vai trò **Trưởng nhóm tuyển dụng** từ đầu. HR sẽ dùng một tài khoản HireFlow để quản lý nhóm và trực tiếp tuyển dụng.

## 2. Admin thiết lập lần đầu

### Bước 1. Kiểm tra cấu hình hệ thống

Mở **Cấu hình hệ thống** bằng tài khoản Admin.

1. **SMTP** để HireFlow gửi thư mời kích hoạt và thư đặt lại mật khẩu. Bấm **Kiểm tra kết nối** sau khi điền cấu hình.
2. **Tích hợp Google** để HR có thể kết nối Gmail, Forms, Drive và Calendar. Nếu dùng Picker, điền **Google Picker · Project Number** và **Google Picker · API Key** của cùng dự án Google Cloud.
3. **Cloudinary** để lưu và xem CV trong HireFlow. Kiểm tra kết nối trước khi nhập hồ sơ thật.
4. **Cài đặt hệ thống** để kiểm tra Google đã bật và bật đồng bộ Gmail/Forms hoặc Calendar nếu doanh nghiệp sử dụng các chức năng tương ứng.
5. **Thông tin công ty** để cập nhật tên công ty và logo chữ ký email ứng viên nếu cần.

Nếu hệ thống đã được bàn giao với các tích hợp hoạt động, ưu tiên kiểm tra trạng thái trước khi thay đổi thông tin xác thực. Có thể xem hướng dẫn kỹ thuật trong [Cấu hình hệ thống](SYSTEM-CONFIGURATION.md).

### Bước 2. Tạo nhóm và mời HR

1. Vào **Nhóm tuyển dụng → Tạo mới**. Đặt tên **Tuyển dụng Công ty Mẫu**, điền mô tả ngắn nếu cần và bấm **Lưu**.
2. Vào **Tài khoản → Tạo mới**. Nhập họ tên và email công việc của HR.
3. Chọn **Trưởng nhóm tuyển dụng**, chọn nhóm vừa tạo rồi bấm **Lưu** để gửi lời mời.
4. HR mở link trong email, đặt mật khẩu và đăng nhập. Admin kiểm tra tài khoản hiển thị **Đang hoạt động** và đúng nhóm.

Nếu HR đã có tài khoản nhưng đang mang vai trò **Chuyên viên tuyển dụng**, Admin chỉ đổi vai trò thông thường khi tài khoản chưa thuộc nhóm. Nếu nhóm đã có trưởng nhóm và cần đổi người, dùng **Thay trưởng nhóm** trong chi tiết nhóm.

## 3. HR Lead chuẩn bị kênh tuyển dụng

### Kết nối Google

1. Đăng nhập HireFlow, vào **Hồ sơ cá nhân → Google** và chọn kết nối.
2. Chọn tài khoản Google sẽ dùng để nhận thư ứng tuyển, kết nối biểu mẫu và tổ chức phỏng vấn.
3. Sau khi quay về HireFlow, kiểm tra trạng thái kết nối và địa chỉ Gmail đang hiển thị.
4. Gửi một thư ứng tuyển giả hoặc dùng một biểu mẫu thử để kiểm tra trước khi đưa kênh vào sử dụng thật.

Nếu Google yêu cầu cấp quyền lại, thực hiện từ **Hồ sơ cá nhân** bằng đúng tài khoản Google đang vận hành. Khi project OAuth ở **Testing**, các kết nối dùng quyền nghiệp vụ có thể phải cấp lại sau 7 ngày. Kết nối trên **In production** vẫn có thể bị thu hồi hoặc mất hiệu lực vì các lý do khác.

### Tạo vị trí tuyển dụng

1. Vào **Vị trí tuyển dụng → Tạo mới**.
2. Nhập **Tên vị trí**, **Phòng ban**, **Cấp độ**, **Kỹ năng**, **Chỉ tiêu tuyển dụng**, hạn tuyển nếu có và mô tả công việc. Ví dụ vị trí **Backend Developer**, chỉ tiêu **1**.
3. Bấm **Lưu**. Vị trí do HR Lead tạo tự động thuộc nhóm của họ. Nếu Admin tạo, Admin chọn đúng **một nhóm phụ trách**.
4. Trong chi tiết vị trí, chuyển từ **Bản nháp** sang **Đang mở** trước khi nhận hồ sơ. Kiểm tra lại tên hiển thị và chỉ tiêu.

## 4. Tiếp nhận ứng viên hàng ngày

### Từ Gmail

1. Khi đăng tuyển, thống nhất cú pháp dễ nhận diện, ví dụ `Ứng tuyển [Backend Developer] - Nguyễn Văn A`, kèm CV PDF hoặc DOCX.
2. Mở **Hộp thư** trong HireFlow bằng tài khoản HR. Kiểm tra thư mới sau khi đồng bộ.
3. Mở thư, kiểm tra người gửi, nội dung, CV và vị trí được gợi ý. HireFlow có thể nhận diện theo tên vị trí đang mở của nhóm. HR xác nhận đúng vị trí trước khi nhập hồ sơ.
4. Sau khi tiếp nhận, mở **Ứng viên** để xác nhận hồ sơ đã xuất hiện ở vị trí phù hợp. Khi phản hồi, chọn đúng hội thoại để giữ lịch sử trao đổi.

### Từ Google Forms

1. Tạo biểu mẫu trong Google Forms với các câu hỏi cần thiết, chẳng hạn họ tên, email, số điện thoại và tải CV. Nếu dùng chung Form cho nhiều vị trí, thêm câu hỏi chọn vị trí.
2. Vào **Biểu mẫu ứng tuyển → Kết nối Google Forms**. Dán link **chỉnh sửa** của Form. Dùng link **trả lời** để chia sẻ cho ứng viên.
3. Ánh xạ câu hỏi sang trường HireFlow. Chọn một vị trí cố định hoặc ánh xạ từng lựa chọn trên Form sang vị trí tương ứng.
4. Gửi một phản hồi thử có CV giả. Kiểm tra dữ liệu trong mục **Hồ sơ tiếp nhận**, đối chiếu vị trí và CV rồi xử lý hồ sơ.

### Nhập thủ công

Với hồ sơ đến từ Zalo, giới thiệu hoặc một kênh khác, vào **Ứng viên → Tạo mới**, chọn vị trí và nguồn tiếp nhận, nhập thông tin cần thiết rồi đính kèm CV nếu có. Tìm theo email trước khi tạo để tránh nhập cùng hồ sơ vào cùng vị trí hai lần.

## 5. Sàng lọc, phỏng vấn và kết thúc tuyển dụng

1. **Sàng lọc.** Mở hồ sơ trong **Ứng viên**, đối chiếu thông tin với yêu cầu của vị trí. Dùng **Xem PDF** hoặc **Tải CV**. Ghi nhận đánh giá vào hồ sơ để có thể tra cứu sau.
2. **Phỏng vấn.** Trong hồ sơ, mở **Đặt lịch và gửi lời mời phỏng vấn**. Chọn giờ bắt đầu và kết thúc, kiểm tra múi giờ, thêm email người phỏng vấn và chọn hình thức. Với phỏng vấn trực tuyến, kiểm tra link Meet xuất hiện sau khi tạo lịch. Với phỏng vấn tại văn phòng, nhập địa điểm rõ ràng.
3. **Theo dõi lịch.** Mở **Lịch phỏng vấn** để xem phản hồi lời mời và kiểm tra các buổi sắp tới. Khi đổi hoặc hủy lịch, dùng thao tác trên buổi phỏng vấn để HireFlow cập nhật sự kiện Google tương ứng.
4. **Đánh giá và đề nghị.** Ghi nhận kết quả phỏng vấn, chuyển hồ sơ sang giai đoạn phù hợp và xử lý đề nghị trên hồ sơ nếu có. Vì người trực tiếp tuyển đã là HR Lead, dùng tài khoản này cho các thao tác duyệt mà giao diện cho phép.
5. **Chốt tuyển.** Cập nhật hồ sơ sang **Đã tuyển**, **Từ chối** hoặc **Rút hồ sơ** theo kết quả thực tế. Kiểm tra chỉ tiêu và các hồ sơ còn xử lý trước khi đóng vị trí.

## 6. Sao lưu CV lên Drive của nhóm

CV được lưu trên Cloudinary để xem và tải trong HireFlow. Sao lưu Drive bổ sung một bản trong thư mục của nhóm.

1. Chuẩn bị một thư mục Drive có giới hạn truy cập. Nếu thư mục thuộc người khác, chia sẻ trực tiếp cho tài khoản Google đã kết nối của trưởng nhóm với quyền **Người chỉnh sửa**.
2. HR Lead vào **Nhóm của tôi → Sao lưu CV trên Google Drive**, dán link rồi bấm **Cập nhật**. Nếu HireFlow yêu cầu cấp quyền, mở Picker, chọn cùng tài khoản Google đang kết nối và chọn đúng thư mục.
3. Nhập một hồ sơ giả có CV mới. Kiểm tra trạng thái ở ngay dòng tệp trong **Ứng viên** và kiểm tra file trong thư mục Drive.
4. Khi cần đổi thư mục, xem số CV đang chờ. Chọn **Sao lưu các CV còn chờ vào thư mục mới** nếu doanh nghiệp muốn ghi những CV đó vào đích mới. Đối chiếu quyền truy cập thư mục trước khi lưu.

| Trạng thái CV | Việc cần làm |
| --- | --- |
| **Chờ sao lưu** | Đợi lượt đồng bộ. Nếu Drive mất kết nối, kết nối lại tài khoản có quyền với cùng thư mục để tiếp tục hàng đợi. |
| **Đã sao lưu** | HireFlow đã ghi nhận bản sao trên Drive. Kiểm tra thời điểm sao lưu khi cần đối chiếu. |
| **Cần xử lý** | Đọc lý do cạnh tệp. Sau khi sửa quyền hoặc kết nối, dùng **Thử sao lưu lại** ở trang nhóm. |
| **Ngoài phạm vi sao lưu** | Tệp không nằm trong phạm vi sao lưu hiện tại, ví dụ CV có từ trước khi bật sao lưu. |

Khi Drive mất kết nối, các hồ sơ đã nhập và CV gốc đã lưu trên Cloudinary vẫn có thể sử dụng. Trong mô hình một HR, tài khoản Google được dùng để ghi bản sao cũng là tài khoản trưởng nhóm đã cấp quyền cho thư mục.

## 7. Khi HR nghỉ việc hoặc cần bàn giao

Trong công ty chỉ có một HR, hãy chuẩn bị **người tiếp nhận** trước khi gỡ HR cũ. Admin có thể mời tài khoản tuyển dụng mới và xác nhận tài khoản đã hoạt động.

1. Vào **Nhóm tuyển dụng**, mở nhóm và dùng **Thay trưởng nhóm → Bổ nhiệm**. Nếu từng có đề cử tạm, Admin mở lại phần đang chờ và chọn người kế nhiệm.
2. Chọn **Giữ người cũ làm chuyên viên** nếu họ vẫn tuyển dụng. Chọn **Gỡ người cũ khỏi nhóm** nếu họ nghỉ. Nếu giữ người cũ nhưng muốn chuyển cả hồ sơ và lịch, chọn thêm tùy chọn chuyển công việc.
3. Kiểm tra lại vị trí đang mở, hồ sơ đang xử lý và lịch phỏng vấn chưa hoàn tất. HireFlow chuyển người phụ trách lịch nội bộ và thông báo cho người tiếp nhận, giữ giờ hẹn và link Meet của lịch đã tạo. Tài khoản tổ chức trên Google Calendar vẫn là tài khoản ban đầu.
4. Kiểm tra riêng Gmail, Forms, Calendar và Drive. Kết nối lại các nguồn bằng tài khoản người tiếp nhận khi cần. Quyền của tài khoản Google và thư mời lịch nằm ở Google, nên cần bảo đảm công ty vẫn truy cập được hộp thư, biểu mẫu, lịch và thư mục liên quan.
5. Sau khi kiểm tra bàn giao, Admin xử lý trạng thái tài khoản cũ theo quy trình nghỉ việc của công ty.

## 8. Danh sách kiểm tra vận hành

**Ngày đầu**

- [ ] Admin và HR đăng nhập được bằng tài khoản của mình.
- [ ] HR có vai trò **Trưởng nhóm tuyển dụng** và thuộc đúng nhóm.
- [ ] HR tạo và mở được một vị trí thử.
- [ ] Nhập được một CV giả từ kênh sẽ dùng và mở được CV trong HireFlow.
- [ ] Tạo được một lịch phỏng vấn thử và kiểm tra link Meet nếu dùng phỏng vấn trực tuyến.
- [ ] Nếu bật sao lưu Drive, xác nhận CV thử đã xuất hiện đúng thư mục nhóm.

**Mỗi ngày — HR**

- [ ] Kiểm tra Gmail, Forms và hồ sơ chờ tiếp nhận.
- [ ] Cập nhật giai đoạn ứng viên và xem lịch phỏng vấn sắp tới.
- [ ] Kiểm tra số CV **Cần xử lý** nếu công ty bật sao lưu Drive.

**Khi cần — Admin**

- [ ] Kiểm tra quyền tài khoản, nhóm và cấu hình tích hợp.
- [ ] Xem hồ sơ hoặc lịch toàn công ty để hỗ trợ xử lý và bàn giao.
- [ ] Hỗ trợ yêu cầu truy cập hoặc xóa dữ liệu theo quy trình của công ty. Nếu có bản sao Drive, đối chiếu cả bản này trong phạm vi yêu cầu xóa.

## 9. Xử lý nhanh các lỗi thường gặp

| Hiện tượng | Kiểm tra trước |
| --- | --- |
| HR chưa nhận thư mời | Kiểm tra đúng email, thư rác và kết nối SMTP. |
| HR thấy thiếu nút tạo vị trí hoặc hồ sơ | Kiểm tra HR có vai trò trưởng nhóm và thuộc đúng nhóm. |
| Gmail đã kết nối nhưng không thấy hồ sơ | Kiểm tra đồng bộ, đúng hộp thư, vị trí đang mở và tiêu đề email. |
| Forms không nhập phản hồi hoặc CV | Kiểm tra mapping, quyền của tài khoản Google đối với Form và tệp tải lên. |
| Picker báo lỗi quyền ghi | Kiểm tra cùng tài khoản Google, quyền **Người chỉnh sửa** và đã chọn đúng thư mục trong Picker. |
| Lịch trực tuyến thiếu link Meet | Kiểm tra kết nối Calendar của người tổ chức, hình thức phỏng vấn và trạng thái sự kiện. |
| CV chưa xuất hiện trên Drive | Xem trạng thái từng tệp và tổng số ở trang nhóm. Kiểm tra CV được nhập sau khi bật sao lưu, kết nối Google còn hiệu lực và thư mục còn quyền ghi. |
