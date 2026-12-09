/**
 * ============================================================================
 * 智慧入場券驗票與防弊管理系統 (Smart Ticket Check-in System) - GAS 後端 v2.0
 * 適用場景：演唱會、講座、展覽、校園活動、會議報到、接駁車等任何入場券管理
 * ============================================================================
 * Google Sheet ID: 1IhCz0RBl1k0H15ppR7I5-B_R8S2bW-LR8R7Qy6OhF_4
 * GAS Script ID:   1j5pxJIZ6nF0zzmW6ivw2zO1tjvFzR9r7QlkAHSR7YsIQ_IQ43nWpQsox
 */

const CONFIG = {
  SPREADSHEET_ID: '1IhCz0RBl1k0H15ppR7I5-B_R8S2bW-LR8R7Qy6OhF_4',
  TIMEZONE: 'Asia/Taipei',
  MAX_SELF_REISSUE: 2,
  DEFAULT_FRONTEND_URL: 'https://smart-checkin-pink.vercel.app',
  SHEETS: {
    GATES: '驗票站點設定',
    TICKETS: '入場券名單',
    LOGS: '驗票紀錄',
    REPORT: '結算報表',
    MASTER: '常駐名單總表'
  }
};

/* ============================================================================
 * 工具函式 (Helpers)
 * ============================================================================ */

function getSpreadsheet_() {
  try {
    return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  } catch (err) {
    return SpreadsheetApp.getActiveSpreadsheet();
  }
}

function getTodayStr_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function getNowStr_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

function normalizeDateCell_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  const s = String(val || '').trim();
  if (!s || s.toUpperCase() === 'ALL' || s === '*') return 'ALL';
  return s.slice(0, 10);
}

function normalizePin_(val) {
  const str = String(val === null || val === undefined ? '' : val).trim();
  if (/^\d{1,4}$/.test(str)) {
    return str.padStart(4, '0');
  }
  return str;
}

function splitList_(val) {
  const s = String(val || '').trim();
  if (!s) return [];
  return s.split(/[,，\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
}

function matchesGate_(allowedGatesStr, gateId) {
  const list = splitList_(allowedGatesStr);
  if (list.length === 0) return false;
  for (let i = 0; i < list.length; i++) {
    const item = list[i].toUpperCase();
    if (item === '*' || item === 'ALL' || list[i] === gateId) return true;
  }
  return false;
}

function generateQrCode_(dateStr, existingSet) {
  const baseDate = (dateStr && dateStr !== 'ALL') ? dateStr : getTodayStr_();
  const mmdd = baseDate.replace(/-/g, '').slice(4, 8);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 排除易混淆字元 I, O, 0, 1
  for (let attempt = 0; attempt < 50; attempt++) {
    let rand = '';
    for (let i = 0; i < 5; i++) {
      rand += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const code = mmdd + '-' + rand;
    if (!existingSet || !existingSet.has(code)) {
      if (existingSet) existingSet.add(code);
      return code;
    }
  }
  return mmdd + '-' + Utilities.getUuid().slice(0, 5).toUpperCase();
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getProp_(key, fallback) {
  const val = PropertiesService.getScriptProperties().getProperty(key);
  return val ? val : fallback;
}

/**
 * 驗證驗票站點編號與 Token
 */
function validateGateToken_(ss, gateId, token) {
  const sheet = ss.getSheetByName(CONFIG.SHEETS.GATES);
  if (!sheet) return null;
  const data = sheet.getDataRange().getValues();
  const targetGate = String(gateId || '').trim();
  const targetToken = String(token || '').trim();
  if (!targetGate || !targetToken) return null;

  for (let i = 1; i < data.length; i++) {
    const rowGate = String(data[i][0] || '').trim();
    const rowToken = String(data[i][1] || '').trim();
    if (rowGate === targetGate && rowToken === targetToken) {
      return {
        gateId: rowGate,
        gateName: String(data[i][2] || '').trim(),
        staffName: String(data[i][3] || '').trim(),
        capacity: Number(data[i][4]) || 100
      };
    }
  }
  return null;
}

/* ============================================================================
 * Web App HTTP 進入點 (doGet / doPost)
 * ============================================================================ */

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || '').trim();

    if (!action || action === 'ping') {
      return jsonResponse_({
        status: 'ok',
        service: 'Smart Ticket Check-in API',
        version: '2.0',
        date: getTodayStr_()
      });
    }

    if (action === 'init') {
      return handleGateInit_(params);
    }

    return jsonResponse_({ status: 'error', message: '不支援的 GET action: ' + action });
  } catch (err) {
    return jsonResponse_({ status: 'error', message: '伺服器錯誤：' + err.message });
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ status: 'error', message: '缺少請求內容' });
    }
    const payload = JSON.parse(e.postData.contents);
    const action = String(payload.action || '').trim();

    if (action === 'syncLogs') {
      return handleSyncLogs_(payload);
    }
    if (action === 'ticketQuery' || action === 'studentQuery') {
      return handleTicketQuery_(payload);
    }
    if (action === 'ticketReissue' || action === 'studentReissue') {
      return handleTicketReissue_(payload);
    }

    return jsonResponse_({ status: 'error', message: '不支援的 POST action: ' + action });
  } catch (err) {
    return jsonResponse_({ status: 'error', message: '伺服器處理失敗：' + err.message });
  }
}

/* ============================================================================
 * API 1：驗票端初始化與有效入場券名單下載
 * ============================================================================ */

function handleGateInit_(params) {
  const ss = getSpreadsheet_();
  // 相容 ?gate= 與舊版 ?bus= 參數
  const gateParam = params.gate || params.bus;
  const gateInfo = validateGateToken_(ss, gateParam, params.token);
  if (!gateInfo) {
    return jsonResponse_({ status: 'error', message: '無效的站點編號或登入金鑰' });
  }

  const targetDate = params.date ? normalizeDateCell_(params.date) : getTodayStr_();
  const ticketSheet = ss.getSheetByName(CONFIG.SHEETS.TICKETS);
  const tickets = {};

  if (ticketSheet && ticketSheet.getLastRow() > 1) {
    const rows = ticketSheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const rDate = normalizeDateCell_(rows[i][0]);
      const ticketStatus = String(rows[i][8] || '').trim().toUpperCase();
      const qrCode = String(rows[i][7] || '').trim();

      // 符合當日或全期通用（ALL）且狀態為 ACTIVE
      if ((rDate === targetDate || rDate === 'ALL') && ticketStatus === 'ACTIVE' && qrCode) {
        tickets[qrCode] = {
          holderId: String(rows[i][1] || '').trim(),
          groupName: String(rows[i][2] || '').trim(),
          holderName: String(rows[i][3] || '').trim(),
          allowedGates: String(rows[i][5] || '').trim(),
          allowedSessions: String(rows[i][6] || 'ALL').trim() || 'ALL'
        };
      }
    }
  }

  // 撈取本站當日已核准入場紀錄（依場次分組）
  const alreadyCheckedIn = {};
  const logsSheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);

  if (logsSheet && logsSheet.getLastRow() > 1) {
    const logRows = logsSheet.getDataRange().getValues();
    for (let i = 1; i < logRows.length; i++) {
      const scanDate = normalizeDateCell_(logRows[i][1]);
      const session = String(logRows[i][2] || 'ALL').trim().toUpperCase();
      const actualGate = String(logRows[i][3] || '').trim();
      const scannedCode = String(logRows[i][4] || '').trim();
      const result = String(logRows[i][8] || '').trim().toUpperCase();

      if (scanDate === targetDate && actualGate === gateInfo.gateId && result === 'VALID' && scannedCode) {
        if (!alreadyCheckedIn[session]) alreadyCheckedIn[session] = {};
        alreadyCheckedIn[session][scannedCode] = true;
      }
    }
  }

  const checkedInArrays = {};
  Object.keys(alreadyCheckedIn).forEach(function (sess) {
    checkedInArrays[sess] = Object.keys(alreadyCheckedIn[sess]);
  });

  return jsonResponse_({
    status: 'ok',
    date: targetDate,
    gateInfo: {
      gateId: gateInfo.gateId,
      gateName: gateInfo.gateName,
      capacity: gateInfo.capacity
    },
    tickets: tickets,
    alreadyCheckedIn: checkedInArrays
  });
}

/* ============================================================================
 * API 2：批次上傳驗票與補登紀錄（LockService + 冪等防重）
 * ============================================================================ */

function handleSyncLogs_(payload) {
  const ss = getSpreadsheet_();
  const gateIdParam = payload.gateId || payload.busId;
  const gateInfo = validateGateToken_(ss, gateIdParam, payload.token);
  if (!gateInfo) {
    return jsonResponse_({ status: 'error', message: '無效的站點編號或登入金鑰' });
  }

  const logs = Array.isArray(payload.logs) ? payload.logs : [];
  if (logs.length === 0) {
    return jsonResponse_({ status: 'ok', syncedIds: [] });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (err) {
    return jsonResponse_({ status: 'error', message: '系統忙碌中，請稍後重試' });
  }

  try {
    const logsSheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);
    if (!logsSheet) {
      return jsonResponse_({ status: 'error', message: '找不到「驗票紀錄」工作表' });
    }

    const lastRow = logsSheet.getLastRow();
    const existingIds = new Set();
    if (lastRow > 1) {
      const idValues = logsSheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < idValues.length; i++) {
        const id = String(idValues[i][0] || '').trim();
        if (id) existingIds.add(id);
      }
    }

    const serverTime = getNowStr_();
    const newRows = [];
    const syncedIds = [];

    for (let i = 0; i < logs.length; i++) {
      const item = logs[i];
      const recordId = String(item.recordId || '').trim();
      if (!recordId) continue;

      syncedIds.push(recordId);
      if (existingIds.has(recordId)) continue;

      existingIds.add(recordId);
      newRows.push([
        recordId,
        String(item.scanTime || serverTime).trim(),
        String(item.session || item.period || 'ALL').trim().toUpperCase(),
        gateInfo.gateId,
        String(item.scannedCode || '').trim(),
        String(item.holderId || item.studentId || '').trim(),
        String(item.holderName || item.studentName || '').trim(),
        String(item.expectedGate || item.expectedBus || '').trim(),
        String(item.result || '').trim().toUpperCase(),
        String(item.authMethod || 'QR').trim().toUpperCase(),
        serverTime
      ]);
    }

    if (newRows.length > 0) {
      logsSheet.getRange(lastRow + 1, 1, newRows.length, 11).setValues(newRows);
    }

    return jsonResponse_({
      status: 'ok',
      syncedIds: syncedIds
    });
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * API 3：持票人自助查詢與掛失換發
 * ============================================================================ */

function handleTicketQuery_(payload) {
  const ss = getSpreadsheet_();
  const holderId = String(payload.holderId || payload.studentId || '').trim();
  const pinCode = normalizePin_(payload.pinCode);
  if (!holderId || !pinCode) {
    return jsonResponse_({ status: 'error', message: '請輸入票券／參與者編號與驗證碼' });
  }

  const today = getTodayStr_();
  const sheet = ss.getSheetByName(CONFIG.SHEETS.TICKETS);
  if (!sheet || sheet.getLastRow() <= 1) {
    return jsonResponse_({ status: 'error', message: '尚未建立入場券名單' });
  }

  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const rDate = normalizeDateCell_(rows[i][0]);
    const rHolderId = String(rows[i][1] || '').trim();
    const rPin = normalizePin_(rows[i][4]);
    const rStatus = String(rows[i][8] || '').trim().toUpperCase();

    if ((rDate === today || rDate === 'ALL') && rHolderId === holderId && rStatus === 'ACTIVE') {
      if (rPin !== pinCode) {
        return jsonResponse_({ status: 'error', message: '驗證碼錯誤，請重新確認' });
      }
      return jsonResponse_({
        status: 'ok',
        data: {
          eventDate: rDate === 'ALL' ? '通用票券' : rDate,
          holderId: rHolderId,
          groupName: String(rows[i][2] || '').trim(),
          holderName: String(rows[i][3] || '').trim(),
          allowedGates: String(rows[i][5] || '').trim(),
          allowedSessions: String(rows[i][6] || 'ALL').trim() || 'ALL',
          qrCode: String(rows[i][7] || '').trim(),
          reissueCount: Number(rows[i][9]) || 0,
          maxReissue: CONFIG.MAX_SELF_REISSUE
        }
      });
    }
  }

  return jsonResponse_({ status: 'error', message: '查無有效入場資格，請確認編號或洽主辦單位' });
}

function handleTicketReissue_(payload) {
  const ss = getSpreadsheet_();
  const holderId = String(payload.holderId || payload.studentId || '').trim();
  const pinCode = normalizePin_(payload.pinCode);
  if (!holderId || !pinCode) {
    return jsonResponse_({ status: 'error', message: '請輸入編號與驗證碼' });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (err) {
    return jsonResponse_({ status: 'error', message: '系統忙碌中，請稍後再試' });
  }

  try {
    const res = reissueTicketQrCore_(ss, holderId, pinCode, false);
    return jsonResponse_(res);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 掛失並換發 QR Code 核心原子操作
 */
function reissueTicketQrCore_(ss, holderId, pinCode, isAdmin) {
  const sheet = ss.getSheetByName(CONFIG.SHEETS.TICKETS);
  if (!sheet || sheet.getLastRow() <= 1) {
    return { status: 'error', message: '找不到入場券名單' };
  }

  const today = getTodayStr_();
  const rows = sheet.getDataRange().getValues();
  const existingCodes = new Set();
  let targetRowIdx = -1;

  for (let i = 1; i < rows.length; i++) {
    const code = String(rows[i][7] || '').trim();
    if (code) existingCodes.add(code);

    const rDate = normalizeDateCell_(rows[i][0]);
    const rHolderId = String(rows[i][1] || '').trim();
    const rStatus = String(rows[i][8] || '').trim().toUpperCase();

    if ((rDate === today || rDate === 'ALL') && rHolderId === holderId && rStatus === 'ACTIVE') {
      targetRowIdx = i;
    }
  }

  if (targetRowIdx === -1) {
    return { status: 'error', message: '查無編號（' + holderId + '）的有效入場券' };
  }

  const oldRow = rows[targetRowIdx];
  if (!isAdmin) {
    const rPin = normalizePin_(oldRow[4]);
    if (rPin !== normalizePin_(pinCode)) {
      return { status: 'error', message: '驗證碼錯誤，無法辦理換發' };
    }
    const currentCount = Number(oldRow[9]) || 0;
    if (currentCount >= CONFIG.MAX_SELF_REISSUE) {
      return {
        status: 'error',
        message: '自助換發次數已達上限（' + CONFIG.MAX_SELF_REISSUE + ' 次），請洽主辦單位服務台辦理人工補發。'
      };
    }
  }

  // 1. 將舊列標記為 LOST
  sheet.getRange(targetRowIdx + 1, 9).setValue('LOST');

  // 2. 產生全新防偽流水號並新增 ACTIVE 資料列
  const rDate = normalizeDateCell_(oldRow[0]);
  const newQrCode = generateQrCode_(rDate, existingCodes);
  const newCount = isAdmin ? (Number(oldRow[9]) || 0) : ((Number(oldRow[9]) || 0) + 1);
  const newRow = [
    rDate === 'ALL' ? 'ALL' : rDate,
    String(oldRow[1] || '').trim(),
    String(oldRow[2] || '').trim(),
    String(oldRow[3] || '').trim(),
    "'" + normalizePin_(oldRow[4]),
    String(oldRow[5] || '').trim(),
    String(oldRow[6] || 'ALL').trim() || 'ALL',
    newQrCode,
    'ACTIVE',
    newCount
  ];
  sheet.appendRow(newRow);

  syncMasterQrCode_(ss, holderId, newQrCode, newCount);

  return {
    status: 'ok',
    data: {
      eventDate: rDate === 'ALL' ? '通用票券' : rDate,
      holderId: String(oldRow[1] || '').trim(),
      groupName: String(oldRow[2] || '').trim(),
      holderName: String(oldRow[3] || '').trim(),
      allowedGates: String(oldRow[5] || '').trim(),
      allowedSessions: String(oldRow[6] || 'ALL').trim() || 'ALL',
      oldQrCode: String(oldRow[7] || '').trim(),
      qrCode: newQrCode,
      reissueCount: newCount,
      maxReissue: CONFIG.MAX_SELF_REISSUE
    }
  };
}

function syncMasterQrCode_(ss, holderId, newQrCode, newCount) {
  const masterSheet = ss.getSheetByName(CONFIG.SHEETS.MASTER);
  if (!masterSheet || masterSheet.getLastRow() <= 1) return;
  const rows = masterSheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === holderId) {
      masterSheet.getRange(i + 1, 7).setValue(newQrCode);
      masterSheet.getRange(i + 1, 9).setValue(newCount);
      break;
    }
  }
}

/* ============================================================================
 * 試算表管理員選單 (Custom Menu & Admin Tools)
 * ============================================================================ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎫 票券管理')
    .addItem('掛失並補發入場券 QR Code', 'adminReissueQrDialog')
    .addSeparator()
    .addItem('從常駐總表產生今日入場券名單', 'generateDailyTicketsFromMaster')
    .addItem('立即執行活動結算報表', 'runNightlySettlement')
    .addSeparator()
    .addItem('初始化系統工作表（含範例資料）', 'initializeSystemSheets')
    .addItem('設定自動排程（05:00 名單 / 21:00 結算）', 'setupScheduledTriggers')
    .addItem('設定前端網址與管理員信箱', 'configureSystemSettings')
    .addToUi();
}

function adminReissueQrDialog() {
  const ui = SpreadsheetApp.getUi();
  const prompt = ui.prompt(
    '掛失並補發入場券 QR Code',
    '請輸入「票券／參與者編號」（系統將作廢舊條碼並產生新條碼）：',
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;

  const holderId = prompt.getResponseText().trim();
  if (!holderId) {
    ui.alert('請輸入有效的編號。');
    return;
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let res;
  try {
    res = reissueTicketQrCore_(getSpreadsheet_(), holderId, null, true);
  } finally {
    lock.releaseLock();
  }

  if (res.status !== 'ok') {
    ui.alert('換發失敗', res.message, ui.ButtonSet.OK);
    return;
  }

  const d = res.data;
  const qrImgUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=10&data=' + encodeURIComponent(d.qrCode);
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;text-align:center;padding:12px;">' +
      '<h2 style="margin:0 0 6px;color:#16a34a;">✔ 舊票已作廢，新入場券已補發</h2>' +
      '<p style="margin:4px 0;color:#475569;">' + d.groupName + ' <strong>' + d.holderName + '</strong>（編號：' + d.holderId + '）</p>' +
      '<p style="margin:4px 0 12px;font-size:13px;color:#64748b;">允許入口：' + (d.allowedGates || '無') + ' ｜ 場次：' + (d.allowedSessions || 'ALL') + '</p>' +
      '<img src="' + qrImgUrl + '" alt="QR Code" style="border:2px solid #0f172a;border-radius:10px;padding:6px;background:#fff;" />' +
      '<div style="margin-top:10px;font-family:monospace;font-size:20px;font-weight:bold;letter-spacing:1.5px;">' + d.qrCode + '</div>' +
      '<p style="margin-top:8px;font-size:12px;color:#dc2626;">舊條碼 ' + d.oldQrCode + ' 已標記為 LOST（作廢）</p>' +
      '<button onclick="window.print()" style="margin-top:10px;padding:8px 18px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;">列印臨時入場券</button>' +
    '</div>'
  ).setWidth(390).setHeight(470);

  ui.showModalDialog(html, '臨時入場券補發完成');
}

/* ============================================================================
 * 活動結算報表與摘要寄信 (21:00 或手動執行)
 * ============================================================================ */

function runNightlySettlement(targetDateOverride) {
  const ss = getSpreadsheet_();
  const targetDate = targetDateOverride ? normalizeDateCell_(targetDateOverride) : getTodayStr_();

  const gateSheet = ss.getSheetByName(CONFIG.SHEETS.GATES);
  const ticketSheet = ss.getSheetByName(CONFIG.SHEETS.TICKETS);
  const logsSheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);
  const reportSheet = ss.getSheetByName(CONFIG.SHEETS.REPORT);

  if (!ticketSheet || !logsSheet || !reportSheet) {
    throw new Error('缺少必要工作表，請先執行「初始化系統工作表」。');
  }

  const gateSet = new Set();
  if (gateSheet && gateSheet.getLastRow() > 1) {
    const gateRows = gateSheet.getDataRange().getValues();
    for (let i = 1; i < gateRows.length; i++) {
      const g = String(gateRows[i][0] || '').trim();
      if (g) gateSet.add(g);
    }
  }

  // 收集當日所有有效票券與出現的場次
  const sessionSet = new Set();
  const activeTickets = [];
  const ticketRows = ticketSheet.getDataRange().getValues();
  for (let i = 1; i < ticketRows.length; i++) {
    const rDate = normalizeDateCell_(ticketRows[i][0]);
    const status = String(ticketRows[i][8] || '').trim().toUpperCase();
    if ((rDate !== targetDate && rDate !== 'ALL') || status !== 'ACTIVE') continue;

    const allowedGates = String(ticketRows[i][5] || '').trim();
    const allowedSessions = String(ticketRows[i][6] || 'ALL').trim().toUpperCase();
    splitList_(allowedGates).forEach(function (g) {
      if (g !== '*' && g.toUpperCase() !== 'ALL') gateSet.add(g);
    });
    splitList_(allowedSessions).forEach(function (s) {
      sessionSet.add(s === '*' ? 'ALL' : s);
    });

    activeTickets.push({
      holderId: String(ticketRows[i][1] || '').trim(),
      groupName: String(ticketRows[i][2] || '').trim(),
      holderName: String(ticketRows[i][3] || '').trim(),
      allowedGates: allowedGates,
      allowedSessions: allowedSessions
    });
  }

  // 整理當日驗票紀錄
  const validCheckedMap = {}; // key = session|gateId -> Set(holderId)
  const anomalyMap = {};      // key = session|gateId -> Array(string)
  const manualMap = {};       // key = session|gateId -> Set(string)

  const logRows = logsSheet.getDataRange().getValues();
  for (let i = 1; i < logRows.length; i++) {
    const scanDate = normalizeDateCell_(logRows[i][1]);
    if (scanDate !== targetDate) continue;

    const session = String(logRows[i][2] || 'ALL').trim().toUpperCase();
    const actualGate = String(logRows[i][3] || '').trim();
    const scannedCode = String(logRows[i][4] || '').trim();
    const holderId = String(logRows[i][5] || '').trim();
    const holderName = String(logRows[i][6] || '').trim();
    const expectedGate = String(logRows[i][7] || '').trim();
    const result = String(logRows[i][8] || '').trim().toUpperCase();
    const authMethod = String(logRows[i][9] || '').trim().toUpperCase();

    if (!actualGate) continue;
    gateSet.add(actualGate);
    sessionSet.add(session);
    const key = session + '|' + actualGate;

    if (result === 'VALID') {
      if (!validCheckedMap[key]) validCheckedMap[key] = new Set();
      if (holderId) validCheckedMap[key].add(holderId);

      if (authMethod === 'MANUAL') {
        if (!manualMap[key]) manualMap[key] = new Set();
        manualMap[key].add((holderName || holderId) + '(' + holderId + ')');
      }
    } else if (result === 'WRONG_GATE' || result === 'WRONG_SESSION' || result === 'WRONG_BUS' || result === 'DUPLICATE' || result === 'INVALID') {
      if (!anomalyMap[key]) anomalyMap[key] = [];
      let label = '[無效票券] ' + scannedCode;
      if (result === 'WRONG_GATE' || result === 'WRONG_BUS') {
        label = '[走錯入口] ' + (holderName || holderId) + '(限 ' + (expectedGate || '未登記') + ')';
      } else if (result === 'WRONG_SESSION') {
        label = '[場次不符] ' + (holderName || holderId);
      } else if (result === 'DUPLICATE') {
        label = '[重複驗票] ' + (holderName || holderId);
      }
      anomalyMap[key].push(label);
    }
  }

  if (sessionSet.size === 0) sessionSet.add('ALL');
  const gates = Array.from(gateSet).sort();
  const sessions = Array.from(sessionSet).sort();
  const reportRows = [];
  const emailSummaryLines = [];

  for (let s = 0; s < sessions.length; s++) {
    const session = sessions[s];
    for (let g = 0; g < gates.length; g++) {
      const gateId = gates[g];
      const key = session + '|' + gateId;

      const expectedMap = new Map();
      activeTickets.forEach(function (t) {
        const sessList = splitList_(t.allowedSessions);
        const sessOk = sessList.length === 0 || sessList.indexOf('ALL') >= 0 || sessList.indexOf('*') >= 0 || sessList.indexOf(session) >= 0;
        if (sessOk && matchesGate_(t.allowedGates, gateId)) {
          expectedMap.set(t.holderId, t);
        }
      });

      const checkedIds = validCheckedMap[key] || new Set();
      const anomalies = anomalyMap[key] || [];
      const manuals = manualMap[key] ? Array.from(manualMap[key]) : [];

      if (expectedMap.size === 0 && checkedIds.size === 0 && anomalies.length === 0) {
        continue;
      }

      const absents = [];
      expectedMap.forEach(function (t, hid) {
        if (!checkedIds.has(hid)) {
          absents.push((t.groupName ? t.groupName + ' ' : '') + t.holderName);
        }
      });

      reportRows.push([
        targetDate,
        session,
        gateId,
        expectedMap.size,
        checkedIds.size,
        absents.join('、'),
        anomalies.join('；'),
        manuals.join('、')
      ]);

      if (absents.length > 0 || anomalies.length > 0 || manuals.length > 0) {
        emailSummaryLines.push(
          '【' + session + ' / ' + gateId + '】應到 ' + expectedMap.size + ' / 實到 ' + checkedIds.size +
          (absents.length ? '\n  - 未報到(' + absents.length + ')：' + absents.join('、') : '') +
          (anomalies.length ? '\n  - 異常(' + anomalies.length + ')：' + anomalies.join('；') : '') +
          (manuals.length ? '\n  - 手動補登(' + manuals.length + ')：' + manuals.join('、') : '')
        );
      }
    }
  }

  if (reportRows.length > 0) {
    reportSheet.getRange(reportSheet.getLastRow() + 1, 1, reportRows.length, 8).setValues(reportRows);
  }

  const adminEmail = getProp_('ADMIN_EMAIL', Session.getEffectiveUser().getEmail());
  if (adminEmail) {
    const subject = '[智慧入場券系統] ' + targetDate + ' 驗票結算報表摘要';
    const body =
      '日期：' + targetDate + '\n' +
      '結算站點場次筆數：' + reportRows.length + '\n\n' +
      (emailSummaryLines.length > 0
        ? emailSummaryLines.join('\n\n')
        : '今日各站點均無未報到、異常或手動補登事件。') +
      '\n\n完整報表請檢視試算表：https://docs.google.com/spreadsheets/d/' + CONFIG.SPREADSHEET_ID;
    try {
      MailApp.sendEmail(adminEmail, subject, body);
    } catch (mailErr) {
      Logger.log('寄信失敗：' + mailErr.message);
    }
  }

  return reportRows.length;
}

/* ============================================================================
 * 每日 05:00 自動從「常駐名單總表」產生「入場券名單」
 * ============================================================================ */

function generateDailyTicketsFromMaster() {
  const ss = getSpreadsheet_();
  const masterSheet = ss.getSheetByName(CONFIG.SHEETS.MASTER);
  const ticketSheet = ss.getSheetByName(CONFIG.SHEETS.TICKETS);
  if (!masterSheet || !ticketSheet) {
    throw new Error('找不到「常駐名單總表」或「入場券名單」工作表。');
  }

  const today = getTodayStr_();
  if (ticketSheet.getLastRow() > 1) {
    const existingDates = ticketSheet.getRange(2, 1, ticketSheet.getLastRow() - 1, 1).getValues();
    for (let i = 0; i < existingDates.length; i++) {
      if (normalizeDateCell_(existingDates[i][0]) === today) {
        Logger.log('今日 (' + today + ') 名單已存在，略過重複產生。');
        return 0;
      }
    }
  }

  const masterRows = masterSheet.getDataRange().getValues();
  if (masterRows.length <= 1) return 0;

  const existingCodes = new Set();
  const newRows = [];
  for (let i = 1; i < masterRows.length; i++) {
    const holderId = String(masterRows[i][0] || '').trim();
    if (!holderId) continue;
    const status = String(masterRows[i][7] || 'ACTIVE').trim().toUpperCase();
    if (status !== 'ACTIVE') continue;

    let qrCode = String(masterRows[i][6] || '').trim();
    if (!qrCode) {
      qrCode = generateQrCode_(today, existingCodes);
      masterSheet.getRange(i + 1, 7).setValue(qrCode);
    } else {
      existingCodes.add(qrCode);
    }

    newRows.push([
      today,
      holderId,
      String(masterRows[i][1] || '').trim(),
      String(masterRows[i][2] || '').trim(),
      "'" + normalizePin_(masterRows[i][3]),
      String(masterRows[i][4] || '*').trim(),
      String(masterRows[i][5] || 'ALL').trim(),
      qrCode,
      'ACTIVE',
      Number(masterRows[i][8]) || 0
    ]);
  }

  if (newRows.length > 0) {
    ticketSheet.getRange(ticketSheet.getLastRow() + 1, 1, newRows.length, 10).setValues(newRows);
  }
  return newRows.length;
}

/* ============================================================================
 * 系統初始化、排程與設定工具
 * ============================================================================ */

function initializeSystemSheets() {
  const ss = getSpreadsheet_();
  const baseUrl = getProp_('FRONTEND_URL', CONFIG.DEFAULT_FRONTEND_URL).replace(/\/$/, '');
  const today = getTodayStr_();

  const definitions = [
    {
      name: CONFIG.SHEETS.GATES,
      headers: ['站點編號', '登入Token', '站點／活動名稱', '負責人員', '核定人數', '專屬入口網址']
    },
    {
      name: CONFIG.SHEETS.TICKETS,
      headers: ['活動日期', '持票人編號', '組別／票種', '姓名', '驗證碼', '允許入口（逗號分隔或*全區）', '允許場次（ALL或逗號分隔）', '防偽流水號', '票券狀態', '已換發次數']
    },
    {
      name: CONFIG.SHEETS.LOGS,
      headers: ['紀錄UUID', '驗票時間', '場次', '實際驗票站點', '掃描流水號', '持票人編號', '持票人姓名', '允許入口', '檢核結果', '驗證方式', '批次寫入時間']
    },
    {
      name: CONFIG.SHEETS.REPORT,
      headers: ['結算日期', '場次', '站點編號', '應入場人數', '實入場人數', '未報到名單', '異常驗票明細', '手動補登名單']
    },
    {
      name: CONFIG.SHEETS.MASTER,
      headers: ['持票人編號', '組別／票種', '姓名', '驗證碼', '允許入口', '允許場次', '防偽流水號', '票券狀態', '已換發次數']
    }
  ];

  definitions.forEach(function (def) {
    let sheet = ss.getSheetByName(def.name);
    if (!sheet) {
      sheet = ss.insertSheet(def.name);
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
      sheet.getRange(1, 1, 1, def.headers.length)
        .setFontWeight('bold')
        .setBackground('#1e293b')
        .setFontColor('#ffffff');
      sheet.setFrozenRows(1);
    }
  });

  // 若「驗票站點設定」為空，填入 3 筆範例（含主入口、VIP入口、接駁車示範）
  const gateSheet = ss.getSheetByName(CONFIG.SHEETS.GATES);
  if (gateSheet.getLastRow() === 1) {
    const sampleGates = [
      ['GATE-A', 'k9x2m8p', '主會場 A 入口', '陳大文', 200, '=IF(AND(A2<>"",B2<>""), "' + baseUrl + '/?gate="&A2&"&token="&B2, "")'],
      ['VIP-1', 'v5r8t3q', 'VIP 貴賓專屬通道', '林美華', 50, '=IF(AND(A3<>"",B3<>""), "' + baseUrl + '/?gate="&A3&"&token="&B3, "")'],
      ['BUS-A01', 'm4p7q2n', '接駁車 A01（大坪林線）', '李志明', 42, '=IF(AND(A4<>"",B4<>""), "' + baseUrl + '/?gate="&A4&"&token="&B4, "")']
    ];
    gateSheet.getRange(2, 1, sampleGates.length, 6).setValues(sampleGates);
  }

  // 若「入場券名單」為空，填入 4 筆多樣化範例票券
  const ticketSheet = ss.getSheetByName(CONFIG.SHEETS.TICKETS);
  if (ticketSheet.getLastRow() === 1) {
    const existing = new Set();
    const sampleTickets = [
      [today, 'T2026001', 'VIP貴賓', '王小明', "'0815", '*', 'ALL', generateQrCode_(today, existing), 'ACTIVE', 0],
      [today, 'T2026002', '一般票', '林小華', "'0322", 'GATE-A', 'AM,PM', generateQrCode_(today, existing), 'ACTIVE', 0],
      [today, 'T2026003', '晚場特映', '張三', "'1105", 'GATE-A', 'NIGHT', generateQrCode_(today, existing), 'ACTIVE', 0],
      ['ALL', 'S1130452', '高二忠', '陳小美', "'0901", 'BUS-A01', 'AM,PM', generateQrCode_(today, existing), 'ACTIVE', 0]
    ];
    ticketSheet.getRange(2, 1, sampleTickets.length, 10).setValues(sampleTickets);
  }

  try {
    SpreadsheetApp.getUi().alert('初始化完成！已建立通用入場券系統工作表並寫入範例資料。');
  } catch (e) {
    Logger.log('initializeSystemSheets completed.');
  }
}

function setupScheduledTriggers() {
  const existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (t) {
    const fn = t.getHandlerFunction();
    if (fn === 'runNightlySettlement' || fn === 'generateDailyTicketsFromMaster' || fn === 'generateDailyRosterFromMaster') {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('generateDailyTicketsFromMaster')
    .timeBased()
    .atHour(5)
    .everyDays(1)
    .create();

  ScriptApp.newTrigger('runNightlySettlement')
    .timeBased()
    .atHour(21)
    .everyDays(1)
    .create();

  SpreadsheetApp.getUi().alert('排程設定完成！\n- 每日 05:00 自動從常駐總表產生當日名單\n- 每日 21:00 自動執行結算報表並寄送摘要信');
}

function configureSystemSettings() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();

  const currentUrl = props.getProperty('FRONTEND_URL') || CONFIG.DEFAULT_FRONTEND_URL;
  const resUrl = ui.prompt('設定前端網址', '請輸入 Vercel / Netlify 前端網址（目前：' + currentUrl + '）：', ui.ButtonSet.OK_CANCEL);
  if (resUrl.getSelectedButton() === ui.Button.OK && resUrl.getResponseText().trim()) {
    props.setProperty('FRONTEND_URL', resUrl.getResponseText().trim().replace(/\/$/, ''));
  }

  const currentMail = props.getProperty('ADMIN_EMAIL') || Session.getEffectiveUser().getEmail();
  const resMail = ui.prompt('設定管理員信箱', '請輸入結算異常報表收件信箱（目前：' + currentMail + '）：', ui.ButtonSet.OK_CANCEL);
  if (resMail.getSelectedButton() === ui.Button.OK && resMail.getResponseText().trim()) {
    props.setProperty('ADMIN_EMAIL', resMail.getResponseText().trim());
  }

  ui.alert('設定已儲存！');
}
