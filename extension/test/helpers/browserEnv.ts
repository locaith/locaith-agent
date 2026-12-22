/**
 * Biến môi trường cho Edge / Chrome mà các test đầu-cuối tự mở (puppeteer.launch({ env: browserEnv() })).
 *
 * Trên Windows, VS Code / trình chạy test có thể truyền cho tiến trình con biến __COMPAT_LAYER=RunAsInvoker. Edge (thấy từ bản 159) gặp lớp tương
 * thích này thì tự mở lại chính nó KHÔNG kèm lớp đó rồi thoát với mã 0: trình duyệt vẫn chạy, nhưng puppeteer mất ống nối và báo
 * «Target closed» (pipe) hoặc «Failed to launch the browser process: Code: 0» — cả nhóm test Edge hỏng dù mã không sai. Bỏ biến này là đủ.
 */
export function browserEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.__COMPAT_LAYER;
  return env;
}
