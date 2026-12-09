/**
 * 智慧入場券驗票與防弊管理系統 - 通用驗票端核心邏輯 (v2.0)
 * 支援：多站點 / 全區通行(*) / 多場次 / 離線快取 / 隨機錯峰批次上傳 / 手動補登
 */
(function () {
  'use strict';

  const CFG = window.TICKET_CONFIG;
  const STORAGE_KEYS = {
    CREDS: 'ticket_gate_creds_v2',
    CACHE: 'ticket_roster_cache_v2',
    QUEUE: 'ticket_pending_logs_v2',
    CHECKED_TIME: 'ticket_checked_time_v2'
  };

  function getInitialSession() {
    if (CFG.DEFAULT_SESSION === 'AUTO') {
      return new Date().getHours() < 12 ? 'AM' : 'PM';
    }
    return CFG.DEFAULT_SESSION || 'ALL';
  }

  const state = {
    gateId: '',
    token: '',
    date: '',
    gateInfo: { gateId: '', gateName: '', capacity: 100 },
    session: getInitialSession(),
    ticketMap: {},           // qrCode -> { holderId, groupName, holderName, allowedGates, allowedSessions }
    ticketArray: [],
    checkedInMap: {},        // session -> Set(qrCode)
    checkedTime: {},         // session -> { qrCode: { time, method } }
    pendingQueue: [],
    isSyncing: false,
    syncTimerId: null,
    lastScannedCode: '',
    lastScannedAt: 0,
    feedbackTimerId: null,
    qrScanner: null,
    facingMode: 'environment',
    wakeLock: null,
    listModalTab: 'boarded'
  };

  /* -------------------- DOM 快取 -------------------- */
  const el = {};
  function bindElements() {
    [
      'boot-screen', 'boot-title', 'boot-subtitle', 'boot-error', 'login-form', 'input-gate', 'input-token', 'btn-login',
      'gate-badge', 'gate-name', 'date-label', 'session-select',
      'checked-count', 'gate-capacity', 'sync-indicator', 'sync-text',
      'btn-switch-cam', 'btn-refresh-roster', 'scanner-hint', 'last-scan-bar',
      'btn-open-manual', 'btn-open-boarded', 'btn-sync-now',
      'feedback-overlay', 'feedback-icon', 'feedback-title', 'feedback-subtitle', 'feedback-meta',
      'modal-manual', 'manual-search', 'manual-results',
      'modal-boarded', 'boarded-modal-title', 'tab-boarded', 'tab-missing', 'tab-boarded-num', 'tab-missing-num', 'boarded-list'
    ].forEach(function (id) {
      el[id] = document.getElementById(id);
    });
  }

  /* -------------------- 工具函式 -------------------- */
  function generateUUID() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function formatDateTime(d) {
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function formatTimeOnly(d) {
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function getTodayLocalStr() {
    const d = new Date();
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function splitList(val) {
    return String(val || '').trim().split(/[,，\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function isGateAllowed(allowedGatesStr, currentGateId) {
    const list = splitList(allowedGatesStr);
    if (list.length === 0) return false;
    return list.some(function (g) {
      const u = g.toUpperCase();
      return u === '*' || u === 'ALL' || g === currentGateId;
    });
  }

  function isSessionAllowed(allowedSessionsStr, currentSession) {
    if (currentSession === 'ALL') return true;
    const list = splitList(allowedSessionsStr).map(function (s) { return s.toUpperCase(); });
    if (list.length === 0) return true;
    return list.includes('*') || list.includes('ALL') || list.includes(currentSession.toUpperCase());
  }

  function getCheckedSet(session) {
    if (!state.checkedInMap[session]) {
      state.checkedInMap[session] = new Set();
    }
    return state.checkedInMap[session];
  }

  function getCheckedTimeObj(session) {
    if (!state.checkedTime[session]) {
      state.checkedTime[session] = {};
    }
    return state.checkedTime[session];
  }

  function savePendingQueue() {
    try { localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(state.pendingQueue)); } catch (e) {}
  }

  function loadPendingQueue() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.QUEUE);
      const parsed = raw ? JSON.parse(raw) : [];
      state.pendingQueue = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      state.pendingQueue = [];
    }
  }

  function saveCheckedTime() {
    try {
      localStorage.setItem(STORAGE_KEYS.CHECKED_TIME, JSON.stringify({
        date: state.date,
        gateId: state.gateId,
        data: state.checkedTime
      }));
    } catch (e) {}
  }

  function loadCheckedTime() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CHECKED_TIME);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === state.date && parsed.gateId === state.gateId && parsed.data) {
        state.checkedTime = parsed.data;
      }
    } catch (e) {}
  }

  function saveRosterCache(payload) {
    try { localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(payload)); } catch (e) {}
  }

  function loadRosterCache(gateId) {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === getTodayLocalStr() && parsed.gateInfo && parsed.gateInfo.gateId === gateId) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  /* -------------------- 初始化與名單載入 -------------------- */
  async function initGateSession(gateId, token, isRefresh) {
    showBootError('');
    el['btn-login'].disabled = true;
    el['btn-login'].textContent = '載入有效票券名單中...';

    const url = CFG.GAS_EXEC_URL +
      '?action=init&gate=' + encodeURIComponent(gateId) +
      '&token=' + encodeURIComponent(token);

    let data = null;
    try {
      const resp = await fetch(url, { method: 'GET', cache: 'no-store' });
      data = await resp.json();
      if (data.status !== 'ok') {
        throw new Error(data.message || '驗證失敗');
      }
      saveRosterCache(data);
    } catch (err) {
      const cached = loadRosterCache(gateId);
      if (cached && !isRefresh) {
        data = cached;
        el['last-scan-bar'].textContent = '⚠️ 離線模式：已載入本機快取票券名單';
      } else {
        el['btn-login'].disabled = false;
        el['btn-login'].textContent = '載入有效票券名單並啟動相機';
        if (isRefresh) {
          alert('更新名單失敗：' + err.message);
        } else {
          showBootError('登入失敗：' + err.message);
        }
        return false;
      }
    }

    state.gateId = gateId;
    state.token = token;
    state.date = data.date || getTodayLocalStr();
    state.gateInfo = data.gateInfo || { gateId: gateId, gateName: '', capacity: 100 };
    state.ticketMap = data.tickets || {};
    state.ticketArray = Object.keys(state.ticketMap).map(function (code) {
      return Object.assign({ qrCode: code }, state.ticketMap[code]);
    });

    // 還原已入場集合
    state.checkedInMap = {};
    const serverChecked = data.alreadyCheckedIn || {};
    Object.keys(serverChecked).forEach(function (sess) {
      state.checkedInMap[sess] = new Set(serverChecked[sess] || []);
    });

    loadCheckedTime();
    loadPendingQueue();

    state.pendingQueue.forEach(function (log) {
      if (log.result === 'VALID' && log.scannedCode) {
        const sess = log.session || 'ALL';
        getCheckedSet(sess).add(log.scannedCode);
      }
    });

    try {
      localStorage.setItem(STORAGE_KEYS.CREDS, JSON.stringify({ gateId: gateId, token: token }));
    } catch (e) {}

    updateHeaderUI();
    updateSyncUI();
    el['boot-screen'].classList.add('hidden');
    el['btn-login'].disabled = false;
    el['btn-login'].textContent = '載入有效票券名單並啟動相機';

    if (!isRefresh) {
      window.TicketAudio.unlock();
      requestWakeLock();
      startScanner();
      scheduleNextSync();
    } else {
      el['last-scan-bar'].textContent = '✅ 已更新最新有效票券（共 ' + state.ticketArray.length + ' 張）';
    }
    return true;
  }

  function showBootError(msg) {
    if (!msg) {
      el['boot-error'].classList.remove('show');
      el['boot-error'].textContent = '';
    } else {
      el['boot-error'].textContent = msg;
      el['boot-error'].classList.add('show');
    }
  }

  /* -------------------- UI 更新 -------------------- */
  function renderSessionOptions() {
    el['session-select'].innerHTML = '';
    (CFG.SESSIONS || [{ id: 'ALL', label: '全日 / 不分場次' }]).forEach(function (s) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.label;
      if (s.id === state.session) opt.selected = true;
      el['session-select'].appendChild(opt);
    });
  }

  function updateHeaderUI() {
    el['gate-badge'].textContent = state.gateInfo.gateId || state.gateId;
    el['gate-name'].textContent = state.gateInfo.gateName || '驗票站點';
    el['date-label'].textContent = state.date + ' · 有效票券 ' + state.ticketArray.length + ' 張';
    el['gate-capacity'].textContent = state.gateInfo.capacity || 100;
    el['checked-count'].textContent = getCheckedSet(state.session).size;
  }

  function updateSyncUI() {
    const count = state.pendingQueue.length;
    el['sync-indicator'].classList.remove('pending', 'offline');

    if (!navigator.onLine) {
      el['sync-indicator'].classList.add('offline');
      el['sync-text'].textContent = count > 0 ? '離線·待傳 ' + count : '離線中';
    } else if (state.isSyncing) {
      el['sync-indicator'].classList.add('pending');
      el['sync-text'].textContent = '同步中...';
    } else if (count > 0) {
      el['sync-indicator'].classList.add('pending');
      el['sync-text'].textContent = '待上傳 ' + count + ' 筆';
    } else {
      el['sync-text'].textContent = '已同步';
    }
  }

  /* -------------------- 驗票狀態機（O(1) 本地即時判定） -------------------- */
  function handleCodeScanned(rawCode) {
    const code = String(rawCode || '').trim();
    if (!code) return;

    const now = Date.now();
    if (code === state.lastScannedCode && (now - state.lastScannedAt) < CFG.DEBOUNCE_MS) {
      return;
    }
    state.lastScannedCode = code;
    state.lastScannedAt = now;

    const session = state.session;
    const ticket = state.ticketMap[code];
    const nowDate = new Date();
    const scanTimeStr = formatDateTime(nowDate);
    const timeOnlyStr = formatTimeOnly(nowDate);
    const checkedSet = getCheckedSet(session);
    const timeMap = getCheckedTimeObj(session);

    let result = 'INVALID';
    let title = '無效票券！';
    let subtitle = '查無入場資格或票券已掛失作廢';
    let expectedGate = '';

    if (ticket) {
      expectedGate = ticket.allowedGates || '';
      const displayLabel = (ticket.groupName ? ticket.groupName + ' ' : '') + ticket.holderName;

      if (!isGateAllowed(ticket.allowedGates, state.gateId)) {
        result = 'WRONG_GATE';
        title = '走錯入口！';
        subtitle = displayLabel + '（限 ' + (ticket.allowedGates || '未指定') + ' 入場）';
      } else if (!isSessionAllowed(ticket.allowedSessions, session)) {
        result = 'WRONG_SESSION';
        title = '場次不符！';
        subtitle = displayLabel + '（限場次：' + ticket.allowedSessions + '）';
      } else if (checkedSet.has(code)) {
        result = 'DUPLICATE';
        title = '重複驗票！';
        const prev = timeMap[code];
        subtitle = prev && prev.time
          ? ticket.holderName + ' 已於 ' + prev.time + ' 入場'
          : ticket.holderName + ' 本場次已入場';
      } else {
        result = 'VALID';
        title = displayLabel;
        subtitle = '核准入場';
        checkedSet.add(code);
        timeMap[code] = { time: timeOnlyStr, method: 'QR' };
        saveCheckedTime();
      }
    }

    enqueueLog({
      recordId: generateUUID(),
      scanTime: scanTimeStr,
      session: session,
      scannedCode: code,
      holderId: ticket ? ticket.holderId : '',
      holderName: ticket ? ticket.holderName : '',
      expectedGate: expectedGate,
      result: result,
      authMethod: 'QR'
    });

    showFeedback(result, title, subtitle, timeOnlyStr + ' · ' + code);
    el['last-scan-bar'].textContent = '[' + timeOnlyStr + '] ' + title + ' — ' + subtitle;
    updateHeaderUI();
  }

  /* -------------------- 現場手動補登 -------------------- */
  function confirmManualCheckin(ticket) {
    const session = state.session;
    const code = ticket.qrCode;
    const nowDate = new Date();
    const scanTimeStr = formatDateTime(nowDate);
    const timeOnlyStr = formatTimeOnly(nowDate);
    const checkedSet = getCheckedSet(session);
    const timeMap = getCheckedTimeObj(session);
    const displayLabel = (ticket.groupName ? ticket.groupName + ' ' : '') + ticket.holderName;

    if (checkedSet.has(code)) {
      const prev = timeMap[code];
      showFeedback(
        'DUPLICATE',
        '重複補登！',
        ticket.holderName + (prev && prev.time ? ' 已於 ' + prev.time + ' 入場' : ' 已入場'),
        timeOnlyStr + ' · MANUAL'
      );
      return;
    }

    checkedSet.add(code);
    timeMap[code] = { time: timeOnlyStr, method: 'MANUAL' };
    saveCheckedTime();

    enqueueLog({
      recordId: generateUUID(),
      scanTime: scanTimeStr,
      session: session,
      scannedCode: code,
      holderId: ticket.holderId,
      holderName: ticket.holderName,
      expectedGate: ticket.allowedGates || '',
      result: 'VALID',
      authMethod: 'MANUAL'
    });

    closeModal('modal-manual');
    showFeedback('VALID', displayLabel, '手動補登成功（已核准入場）', timeOnlyStr + ' · 手動補登');
    el['last-scan-bar'].textContent = '[' + timeOnlyStr + '] 手動補登：' + displayLabel;
    updateHeaderUI();
  }

  /* -------------------- 全螢幕回饋與音效 -------------------- */
  function showFeedback(result, title, subtitle, meta) {
    window.TicketAudio.play(result);

    const icons = {
      VALID: '✔',
      WRONG_GATE: '⚠️',
      WRONG_SESSION: '⏰',
      DUPLICATE: '🚫',
      INVALID: '✖'
    };

    const overlay = el['feedback-overlay'];
    overlay.className = 'feedback-overlay show status-' + result;
    el['feedback-icon'].textContent = icons[result] || '!';
    el['feedback-title'].textContent = title;
    el['feedback-subtitle'].textContent = subtitle;
    el['feedback-meta'].textContent = meta || '';

    if (state.feedbackTimerId) clearTimeout(state.feedbackTimerId);
    state.feedbackTimerId = setTimeout(function () {
      overlay.classList.remove('show');
    }, CFG.FEEDBACK_DURATION_MS);
  }

  /* -------------------- 斷網保險箱與隨機錯峰批次上傳 -------------------- */
  function enqueueLog(logItem) {
    state.pendingQueue.push(logItem);
    savePendingQueue();
    updateSyncUI();

    if (state.pendingQueue.length >= CFG.SYNC_BATCH_THRESHOLD) {
      syncPendingLogs();
    }
  }

  function scheduleNextSync() {
    if (state.syncTimerId) clearTimeout(state.syncTimerId);
    const delay = CFG.SYNC_BASE_INTERVAL_MS + Math.floor(Math.random() * CFG.SYNC_JITTER_MAX_MS);
    state.syncTimerId = setTimeout(function () {
      syncPendingLogs().finally(scheduleNextSync);
    }, delay);
  }

  async function syncPendingLogs(manualTrigger) {
    if (state.isSyncing) return;
    if (state.pendingQueue.length === 0) {
      if (manualTrigger) el['last-scan-bar'].textContent = '☁️ 所有驗票紀錄皆已同步至雲端';
      updateSyncUI();
      return;
    }
    if (!navigator.onLine) {
      updateSyncUI();
      return;
    }

    state.isSyncing = true;
    updateSyncUI();

    const batch = state.pendingQueue.slice(0, 50);
    try {
      const resp = await fetch(CFG.GAS_EXEC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'syncLogs',
          gateId: state.gateId,
          token: state.token,
          logs: batch
        })
      });

      const res = await resp.json();
      if (res.status === 'ok' && Array.isArray(res.syncedIds)) {
        const syncedSet = new Set(res.syncedIds);
        state.pendingQueue = state.pendingQueue.filter(function (item) {
          return !syncedSet.has(item.recordId);
        });
        savePendingQueue();
        if (manualTrigger) {
          el['last-scan-bar'].textContent = '☁️ 成功同步 ' + res.syncedIds.length + ' 筆驗票紀錄';
        }
      }
    } catch (err) {
      if (manualTrigger) {
        el['last-scan-bar'].textContent = '⚠️ 同步失敗，紀錄已安全保留於本機';
      }
    } finally {
      state.isSyncing = false;
      updateSyncUI();
    }
  }

  /* -------------------- 相機控制 -------------------- */
  async function startScanner() {
    if (typeof Html5Qrcode === 'undefined') {
      el['scanner-hint'].textContent = '⚠️ 掃描模組載入失敗，請確認網路連線或使用手動補登';
      return;
    }
    try {
      if (state.qrScanner) {
        try { await state.qrScanner.stop(); } catch (e) {}
      } else {
        state.qrScanner = new Html5Qrcode('qr-reader');
      }

      await state.qrScanner.start(
        { facingMode: state.facingMode },
        { fps: 12, qrbox: { width: 250, height: 250 } },
        function (decodedText) {
          handleCodeScanned(decodedText);
        },
        function () {}
      );
      el['scanner-hint'].textContent = '鏡頭已啟動（' + (state.facingMode === 'environment' ? '後置鏡頭' : '前置鏡頭') + '）· 離線秒速驗票中';
    } catch (err) {
      el['scanner-hint'].textContent = '⚠️ 無法啟動相機：請允許瀏覽器相機權限（需 HTTPS 環境）';
    }
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try { state.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
  }

  /* -------------------- Modal 控制與渲染 -------------------- */
  function openModal(id) { el[id].classList.add('open'); }
  function closeModal(id) { el[id].classList.remove('open'); }

  function renderManualSearchResults(keyword) {
    const q = String(keyword || '').trim().toLowerCase();
    const session = state.session;
    const checkedSet = getCheckedSet(session);
    const container = el['manual-results'];
    container.innerHTML = '';

    const matched = state.ticketArray.filter(function (t) {
      if (!q) {
        return isGateAllowed(t.allowedGates, state.gateId) && isSessionAllowed(t.allowedSessions, session);
      }
      return t.holderName.toLowerCase().includes(q) ||
        t.holderId.toLowerCase().includes(q) ||
        t.groupName.toLowerCase().includes(q);
    }).slice(0, 40);

    if (matched.length === 0) {
      container.innerHTML = '<p style="color:#94a3b8;text-align:center;padding:20px;">查無符合的票券資料</p>';
      return;
    }

    matched.forEach(function (t) {
      const gateOk = isGateAllowed(t.allowedGates, state.gateId);
      const sessOk = isSessionAllowed(t.allowedSessions, session);
      const isChecked = checkedSet.has(t.qrCode);

      const row = document.createElement('div');
      row.className = 'student-item';

      const info = document.createElement('div');
      info.className = 'student-item-info';
      info.innerHTML =
        '<span class="student-item-name">' + escapeHtml((t.groupName ? t.groupName + ' ' : '') + t.holderName) + '</span>' +
        '<span class="student-item-sub">編號：' + escapeHtml(t.holderId) + ' · ' +
        (gateOk && sessOk
          ? '<span class="badge badge-green">符合本站 (' + escapeHtml(t.allowedGates) + ')</span>'
          : '<span class="badge badge-amber">限 ' + escapeHtml(t.allowedGates || '無') + ' / ' + escapeHtml(t.allowedSessions) + '</span>') +
        '</span>';

      const btn = document.createElement('button');
      btn.type = 'button';
      if (isChecked) {
        btn.className = 'btn-sm btn-disabled';
        btn.textContent = '已入場';
        btn.disabled = true;
      } else {
        btn.className = 'btn-sm btn-confirm';
        btn.textContent = '確認補登';
        btn.addEventListener('click', function () {
          if (!gateOk || !sessOk) {
            const ok = confirm(t.holderName + ' 的票券權限為「入口：' + t.allowedGates + ' / 場次：' + t.allowedSessions + '」，確定仍要手動補登入場？');
            if (!ok) return;
          }
          confirmManualCheckin(t);
        });
      }

      row.appendChild(info);
      row.appendChild(btn);
      container.appendChild(row);
    });
  }

  function renderBoardedModal() {
    const session = state.session;
    const checkedSet = getCheckedSet(session);
    const timeMap = getCheckedTimeObj(session);

    const expectedList = state.ticketArray.filter(function (t) {
      return isGateAllowed(t.allowedGates, state.gateId) && isSessionAllowed(t.allowedSessions, session);
    });

    const checkedList = [];
    checkedSet.forEach(function (code) {
      const t = state.ticketMap[code];
      if (t) checkedList.push(Object.assign({ qrCode: code }, t));
    });

    const missingList = expectedList.filter(function (t) {
      return !checkedSet.has(t.qrCode);
    });

    el['boarded-modal-title'].textContent = '📋 ' + state.gateId + '（' + session + '）入場名單';
    el['tab-boarded-num'].textContent = checkedList.length;
    el['tab-missing-num'].textContent = missingList.length;

    el['tab-boarded'].className = state.listModalTab === 'boarded' ? 'btn-sm btn-confirm' : 'btn-sm btn-disabled';
    el['tab-missing'].className = state.listModalTab === 'missing' ? 'btn-sm btn-confirm' : 'btn-sm btn-disabled';

    const list = state.listModalTab === 'boarded' ? checkedList : missingList;
    const container = el['boarded-list'];
    container.innerHTML = '';

    if (list.length === 0) {
      container.innerHTML = '<p style="color:#94a3b8;text-align:center;padding:20px;">目前無資料</p>';
      return;
    }

    list.forEach(function (t) {
      const meta = timeMap[t.qrCode];
      const item = document.createElement('div');
      item.className = 'student-item';
      item.innerHTML =
        '<div class="student-item-info">' +
          '<span class="student-item-name">' + escapeHtml((t.groupName ? t.groupName + ' ' : '') + t.holderName) + '</span>' +
          '<span class="student-item-sub">編號：' + escapeHtml(t.holderId) + '</span>' +
        '</div>' +
        (state.listModalTab === 'boarded'
          ? '<span class="badge ' + (meta && meta.method === 'MANUAL' ? 'badge-blue' : 'badge-green') + '">' +
              (meta && meta.method === 'MANUAL' ? '手動' : 'QR') + (meta && meta.time ? ' ' + meta.time : ' 已入場') +
            '</span>'
          : '<span class="badge badge-amber">尚未報到</span>');
      container.appendChild(item);
    });
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }

  /* -------------------- 事件綁定與啟動 -------------------- */
  function bindEvents() {
    el['login-form'].addEventListener('submit', function (e) {
      e.preventDefault();
      const gate = el['input-gate'].value.trim();
      const token = el['input-token'].value.trim();
      if (!gate || !token) return;
      initGateSession(gate, token, false);
    });

    el['session-select'].addEventListener('change', function (e) {
      state.session = e.target.value;
      updateHeaderUI();
    });

    el['btn-switch-cam'].addEventListener('click', function () {
      state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
      startScanner();
    });

    el['btn-refresh-roster'].addEventListener('click', function () {
      if (state.gateId && state.token) {
        initGateSession(state.gateId, state.token, true);
      }
    });

    el['btn-open-manual'].addEventListener('click', function () {
      el['manual-search'].value = '';
      renderManualSearchResults('');
      openModal('modal-manual');
      setTimeout(function () { el['manual-search'].focus(); }, 100);
    });

    el['manual-search'].addEventListener('input', function (e) {
      renderManualSearchResults(e.target.value);
    });

    el['btn-open-boarded'].addEventListener('click', function () {
      state.listModalTab = 'boarded';
      renderBoardedModal();
      openModal('modal-boarded');
    });

    el['tab-boarded'].addEventListener('click', function () {
      state.listModalTab = 'boarded';
      renderBoardedModal();
    });

    el['tab-missing'].addEventListener('click', function () {
      state.listModalTab = 'missing';
      renderBoardedModal();
    });

    el['btn-sync-now'].addEventListener('click', function () { syncPendingLogs(true); });
    el['sync-indicator'].addEventListener('click', function () { syncPendingLogs(true); });
    el['feedback-overlay'].addEventListener('click', function () {
      el['feedback-overlay'].classList.remove('show');
    });

    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { closeModal(btn.getAttribute('data-close')); });
    });

    window.addEventListener('online', function () {
      updateSyncUI();
      syncPendingLogs();
    });
    window.addEventListener('offline', updateSyncUI);

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.gateId) {
        requestWakeLock();
      }
    });
  }

  function boot() {
    bindElements();
    if (CFG.APP_TITLE) {
      document.title = CFG.APP_TITLE + ' - 驗票端';
      el['boot-title'].textContent = '🎫 ' + CFG.APP_TITLE;
    }
    renderSessionOptions();
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    // 支援 ?gate= 與舊版 ?bus= 參數
    const urlGate = (params.get('gate') || params.get('bus') || '').trim();
    const urlToken = (params.get('token') || '').trim();

    if (urlGate && urlToken) {
      el['input-gate'].value = urlGate;
      el['input-token'].value = urlToken;
      initGateSession(urlGate, urlToken, false);
      return;
    }

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.CREDS) || 'null');
      if (saved && saved.gateId) {
        el['input-gate'].value = saved.gateId;
        el['input-token'].value = saved.token || '';
      }
    } catch (e) {}
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
