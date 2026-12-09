/**
 * 智慧入場券驗票與防弊管理系統 - 前端全域設定檔 (v2.0)
 * 適用任何入場券：活動、演唱會、展覽、講座、校園活動、會議報到、接駁車等
 */
window.TICKET_CONFIG = {
  // 系統品牌名稱（可自由改成您的活動或單位名稱）
  APP_TITLE: '智慧入場券驗票系統',

  // GAS Web App 部署網址（已自動綁定您的 GAS 部署 ID）
  GAS_EXEC_URL: 'https://script.google.com/macros/s/AKfycbzW3o99sF98mRjQxksZ4dNZWBm9Kf4qmqhEXeeAShDF3gQL2ZoymFH9c60GyPMwbIMUtw/exec',

  // 可選場次清單（工作人員可於頂部快速切換，亦可自行增減）
  SESSIONS: [
    { id: 'ALL', label: '全日 / 不分場次' },
    { id: 'AM', label: '上午場 AM' },
    { id: 'PM', label: '下午場 PM' },
    { id: 'NIGHT', label: '晚間場 NIGHT' }
  ],

  // 預設啟動場次：'ALL'（若用於上下午分流可改為 'AUTO' 依 12:00 自動切 AM/PM）
  DEFAULT_SESSION: 'ALL',

  // 防手震冷卻時間（毫秒）：同條碼 2 秒內不重複觸發
  DEBOUNCE_MS: 2000,

  // 全螢幕回饋顯示時間（毫秒）
  FEEDBACK_DURATION_MS: 2500,

  // 隨機錯峰批次上傳參數（15 秒 + 隨機 0~12 秒，或滿 10 筆立即上傳）
  SYNC_BASE_INTERVAL_MS: 15000,
  SYNC_JITTER_MAX_MS: 12000,
  SYNC_BATCH_THRESHOLD: 10,

  // 持票人自助掛失換發上限
  MAX_SELF_REISSUE: 2
};
