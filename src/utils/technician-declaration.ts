export const DECLARATION_VERSION = '2026-12-11';
export const DECLARATION_TEXT = 'Tôi cam kết các thông tin cá nhân, giấy tờ và thông tin nghề nghiệp đã cung cấp là chính xác, trung thực. Tôi hiểu rằng FixHome có quyền từ chối hồ sơ hoặc xử lý vi phạm nếu phát hiện thông tin sai sự thật theo chính sách của nền tảng.';

export function experienceLevel(years: number): string {
  if (!Number.isInteger(years) || years < 0) return 'Chưa xác định';
  return years === 0 ? 'Cơ bản' : years < 3 ? 'Có kinh nghiệm' : years < 7 ? 'Giàu kinh nghiệm' : 'Kinh nghiệm lâu năm';
}

export function experienceError(years: number, max: number | null | undefined): string {
  if (max == null) return 'Vui lòng kiểm tra ngày sinh trong hồ sơ xác minh danh tính.';
  return Number.isInteger(years) && years >= 0 && years <= max ? ''
    : `Số năm kinh nghiệm phải là số nguyên từ 0 đến ${max}, tính từ năm 15 tuổi theo ngày sinh trên CCCD.`;
}
