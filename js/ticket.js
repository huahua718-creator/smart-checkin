/**
 * 智慧入場券驗票與防弊管理系統 - 持票人自助查詢與換發邏輯 (v2.0)
 */
(function () {
  'use strict';

  const CFG = window.TICKET_CONFIG;
  const REMEMBER_KEY = 'ticket_holder_remember_id_v2';

  const state = {
    holderId: '',
    pinCode: '',
    currentData: null
  };

  const el = {};
  function bindElements() {
    [
      'app-pill', 'login-card', 'ticket-error', 'ticket-login-form', 'holder-id', 'holder-pin', 'remember-id', 'btn-query',
      'pass-card', 'pass-name', 'pass-group', 'pass-date', 'pass-gates', 'pass-sessions',
      'ticket-qrcode', 'pass-serial', 'reissue-details', 'reissue-quota-text', 'btn-reissue', 'btn-logout'
    ].forEach(function (id) {
      el[id] = document.getElementById(id);
    });
  }

  function showError(msg) {
    if (!msg) {
      el['ticket-error'].classList.remove('show');
      el['ticket-error'].textContent = '';
    } else {
      el['ticket-error'].textContent = msg;
      el['ticket-error'].classList.add('show');
    }
  }

  function formatGateDisplay(val) {
    const s = String(val || '').trim();
    if (!s) return '未指定';
    if (s === '*' || s.toUpperCase() === 'ALL') return '全區通行';
    return s;
  }

  function formatSessionDisplay(val) {
    const s = String(val || '').trim();
    if (!s || s === '*' || s.toUpperCase() === 'ALL') return '全日 / 不限場次';
    return s;
  }

  async function callTicketApi(action, holderId, pinCode) {
    const resp = await fetch(CFG.GAS_EXEC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: action,
        holderId: holderId,
        pinCode: pinCode
      })
    });
    return resp.json();
  }

  function renderPass(data) {
    state.currentData = data;
    el['pass-name'].textContent = data.holderName;
    el['pass-group'].textContent = (data.groupName ? data.groupName + ' · ' : '') + '編號 ' + data.holderId;
    el['pass-date'].textContent = data.eventDate || '';
    el['pass-gates'].textContent = formatGateDisplay(data.allowedGates);
    el['pass-sessions'].textContent = formatSessionDisplay(data.allowedSessions);
    el['pass-serial'].textContent = data.qrCode;

    const qrContainer = el['ticket-qrcode'];
    qrContainer.innerHTML = '';
    if (typeof QRCode !== 'undefined') {
      new QRCode(qrContainer, {
        text: data.qrCode,
        width: 220,
        height: 220,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.H
      });
    } else {
      qrContainer.textContent = data.qrCode;
    }

    const used = Number(data.reissueCount) || 0;
    const max = Number(data.maxReissue) || CFG.MAX_SELF_REISSUE;
    const remaining = Math.max(0, max - used);

    if (remaining <= 0) {
      el['reissue-quota-text'].textContent = '自助換發次數已達上限（' + used + ' / ' + max + ' 次），請洽主辦單位服務台辦理人工補發。';
      el['btn-reissue'].disabled = true;
      el['btn-reissue'].textContent = '已達自助換發上限（請洽服務台）';
    } else {
      el['reissue-quota-text'].textContent = '已換發 ' + used + ' / ' + max + ' 次（剩餘 ' + remaining + ' 次）';
      el['btn-reissue'].disabled = false;
      el['btn-reissue'].textContent = '確認掛失並立即換發新條碼';
    }

    el['login-card'].classList.add('hidden');
    el['pass-card'].classList.remove('hidden');
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    showError('');

    const holderId = el['holder-id'].value.trim();
    const pinCode = el['holder-pin'].value.trim();
    if (!holderId || !pinCode) {
      showError('請輸入編號與驗證碼');
      return;
    }

    if (el['remember-id'].checked) {
      try { localStorage.setItem(REMEMBER_KEY, holderId); } catch (err) {}
    } else {
      try { localStorage.removeItem(REMEMBER_KEY); } catch (err) {}
    }

    el['btn-query'].disabled = true;
    el['btn-query'].textContent = '驗證資料中...';

    try {
      const res = await callTicketApi('ticketQuery', holderId, pinCode);
      if (res.status !== 'ok' || !res.data) {
        throw new Error(res.message || '查詢失敗');
      }
      state.holderId = holderId;
      state.pinCode = pinCode;
      renderPass(res.data);
    } catch (err) {
      showError(err.message || '無法連線至伺服器，請稍後再試');
    } finally {
      el['btn-query'].disabled = false;
      el['btn-query'].textContent = '查詢電子入場券';
    }
  }

  async function handleReissueClick() {
    if (!state.currentData) return;
    const used = Number(state.currentData.reissueCount) || 0;
    const max = Number(state.currentData.maxReissue) || CFG.MAX_SELF_REISSUE;
    const remaining = Math.max(0, max - used);
    if (remaining <= 0) return;

    const ok = confirm(
      '確定要掛失舊票券並換發新 QR Code 嗎？\n\n' +
      '• 原條碼（' + state.currentData.qrCode + '）將永久作廢\n' +
      '• 本次換發後，剩餘自助換發次數將為 ' + (remaining - 1) + ' 次'
    );
    if (!ok) return;

    el['btn-reissue'].disabled = true;
    el['btn-reissue'].textContent = '正在作廢舊碼並產生新條碼...';

    try {
      const res = await callTicketApi('ticketReissue', state.holderId, state.pinCode);
      if (res.status !== 'ok' || !res.data) {
        throw new Error(res.message || '換發失敗');
      }
      renderPass(res.data);
      el['reissue-details'].open = false;
      alert('✅ 換發成功！\n新流水號：' + res.data.qrCode + '\n舊票券已立即作廢，請使用新 QR Code 入場。');
    } catch (err) {
      alert('換發失敗：' + (err.message || '網路錯誤'));
      el['btn-reissue'].disabled = false;
      el['btn-reissue'].textContent = '確認掛失並立即換發新條碼';
    }
  }

  function boot() {
    bindElements();
    if (CFG.APP_TITLE) {
      document.title = CFG.APP_TITLE + ' - 電子入場券';
      el['app-pill'].textContent = '🎫 ' + CFG.APP_TITLE;
    }

    try {
      const savedId = localStorage.getItem(REMEMBER_KEY);
      if (savedId) el['holder-id'].value = savedId;
    } catch (e) {}

    el['ticket-login-form'].addEventListener('submit', handleLoginSubmit);
    el['btn-reissue'].addEventListener('click', handleReissueClick);
    el['btn-logout'].addEventListener('click', function () {
      state.pinCode = '';
      state.currentData = null;
      el['holder-pin'].value = '';
      el['pass-card'].classList.add('hidden');
      el['login-card'].classList.remove('hidden');
      showError('');
    });
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
