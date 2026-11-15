const greeting = "Chào {{candidateName}},";
const signature = "Trân trọng,\n{{recruiterName}}\nĐội ngũ Tuyển dụng {{companyName}}";

export const candidateTemplates = [
  {
    name: "Xác nhận đã nhận hồ sơ",
    subject: "{{companyName}} đã nhận hồ sơ ứng tuyển vị trí {{jobTitle}}",
    content: "Cảm ơn bạn đã ứng tuyển vị trí {{jobTitle}} tại {{companyName}}. Đội ngũ Tuyển dụng đã nhận được hồ sơ và sẽ liên hệ nếu có thông tin về bước tiếp theo.\n\nNếu muốn bổ sung thông tin, bạn có thể trả lời email này.",
  },
  {
    name: "Yêu cầu bổ sung hồ sơ",
    subject: "Bổ sung hồ sơ ứng tuyển vị trí {{jobTitle}}",
    content: "Cảm ơn bạn đã quan tâm đến vị trí {{jobTitle}} tại {{companyName}}. Để tiếp tục xem xét hồ sơ, bạn vui lòng trả lời email này và đính kèm CV mới nhất dưới dạng PDF.\n\nNếu cần thêm thời gian hoặc có câu hỏi, bạn vui lòng cho chúng tôi biết.",
  },
  {
    name: "Mời phỏng vấn",
    subject: "Thư mời phỏng vấn vị trí {{jobTitle}} tại {{companyName}}",
    content: "Đội ngũ Tuyển dụng {{companyName}} mời bạn tham gia phỏng vấn cho vị trí {{jobTitle}}.\n\nThời gian: {{interviewTime}}\nĐịa điểm hoặc liên kết: {{interviewLocation}}\n\nBạn vui lòng trả lời email để xác nhận tham dự hoặc đề xuất thời gian khác nếu lịch trên chưa phù hợp.",
  },
  {
    name: "Nhắc lịch phỏng vấn",
    subject: "Nhắc lịch phỏng vấn vị trí {{jobTitle}}",
    content: "Chúng tôi gửi bạn thông tin lịch phỏng vấn sắp tới cho vị trí {{jobTitle}} tại {{companyName}}.\n\nThời gian: {{interviewTime}}\nĐịa điểm hoặc liên kết: {{interviewLocation}}\n\nNếu gặp khó khăn khi tham gia hoặc cần đổi lịch, bạn vui lòng phản hồi email này.",
  },
  {
    name: "Thông báo đổi lịch phỏng vấn",
    subject: "Cập nhật lịch phỏng vấn vị trí {{jobTitle}}",
    content: "Lịch phỏng vấn vị trí {{jobTitle}} tại {{companyName}} đã được cập nhật. Cảm ơn bạn đã linh hoạt sắp xếp thời gian.\n\nThời gian mới: {{interviewTime}}\nĐịa điểm hoặc liên kết: {{interviewLocation}}\n\nBạn vui lòng xác nhận lại khả năng tham dự bằng cách trả lời email này.",
  },
  {
    name: "Thông báo hủy lịch phỏng vấn",
    subject: "Thông báo hủy lịch phỏng vấn vị trí {{jobTitle}}",
    content: "Chúng tôi xin thông báo buổi phỏng vấn cho vị trí {{jobTitle}} tại {{companyName}}, dự kiến vào {{interviewTime}}, đã được hủy. Chúng tôi hiểu việc thay đổi có thể ảnh hưởng đến kế hoạch của bạn.\n\nNếu có lịch thay thế, đội ngũ Tuyển dụng sẽ liên hệ để xác nhận.",
  },
  {
    name: "Thông báo kết quả ứng tuyển",
    subject: "Kết quả ứng tuyển vị trí {{jobTitle}} tại {{companyName}}",
    content: "Cảm ơn bạn đã dành thời gian ứng tuyển vị trí {{jobTitle}} tại {{companyName}}. Sau khi xem xét hồ sơ, chúng tôi quyết định không tiếp tục quy trình tuyển dụng với hồ sơ của bạn cho vị trí này.\n\nChúng tôi trân trọng sự quan tâm của bạn và chúc bạn thành công trong những cơ hội sắp tới.",
  },
  {
    name: "Thông báo đề nghị tuyển dụng",
    subject: "{{companyName}} gửi đề nghị tuyển dụng cho vị trí {{jobTitle}}",
    content: "Cảm ơn bạn đã tham gia quy trình tuyển dụng. Chúng tôi vui mừng thông báo {{companyName}} muốn gửi đến bạn đề nghị tuyển dụng cho vị trí {{jobTitle}}.\n\nBạn vui lòng trả lời email này để đội ngũ Tuyển dụng gửi văn bản đề nghị chính thức và trao đổi về các điều khoản, ngày bắt đầu dự kiến và thời hạn phản hồi.",
  },
  {
    name: "Xin đồng ý lưu hồ sơ vào Talent Pool",
    subject: "Giữ liên hệ với đội ngũ Tuyển dụng {{companyName}}",
    content: "Cảm ơn bạn đã quan tâm đến vị trí {{jobTitle}}. Nếu bạn đồng ý, {{companyName}} muốn lưu hồ sơ của bạn trong Talent Pool tối đa hai tháng để liên hệ khi có vị trí phù hợp.\n\nBạn vui lòng trả lời email này nếu đồng ý. Nếu không phản hồi, chúng tôi sẽ không xem đó là sự đồng ý. Bạn có thể yêu cầu rút lại sự đồng ý bất kỳ lúc nào qua email này.",
  },
].map(({ content, ...template }) => ({ ...template, body: [greeting, content, signature].join("\n\n") }));
