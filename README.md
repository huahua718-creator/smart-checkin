# 智慧入場券驗票與防弊管理系統 (Smart Ticket Check-in System v2.0)

通用型高併發 QR Code 入場券驗票系統（Edge Cache 本地秒速比對 + 隨機錯峰批次上傳 + 三層遺失掛失換發防線）。
適用任何入場券情境：**演唱會、展覽、講座、會議報到、校園活動、貴賓分區控管、接駁車／校車登錄**等。

## 核心特色
- **全區／多入口／多場次彈性控管**：
  - `允許入口` 支援單一站點（`GATE-A`）、多入口逗號分隔（`GATE-A,HALL-2`）或 `*`（全區通行 VIP）。
  - `允許場次` 支援 `ALL`（全日／不分場次）、單一場次（`AM` / `PM` / `NIGHT`）或逗號分隔多場次。
  - `活動日期` 支援指定日期（`YYYY-MM-DD`）或 `ALL`（長期／多日通用票券）。
- **離線級 0.05 秒驗票**：入場券名單預載至裝置記憶體與 `localStorage`，無網路環境（地下室、會場訊號壅塞）依然秒速驗票與手動補登。
- **隨機錯峰批次上傳 + 冪等防重**：每 15～27 秒（或滿 10 筆）打包上傳，支援 35+ 個驗票口同時併發；每筆紀錄具備唯一 `recordId`（UUID），斷網重傳不掉單、不重複寫入。
- **三層防弊與補發機制**：現場工作人員手動補登、管理員一鍵掛失換發、持票人自助電子票券查詢與掛失換發（含次數上限）。

## 檔案結構

```text
school-bus-checkin/
├── index.html          # 工作人員驗票掃描端（離線驗票、場次切換、手動補登、入場名單）
├── ticket.html         # 持票人自助電子入場券查詢與掛失換發頁
├── student.html        # 舊版相容轉跳頁（自動導向 ticket.html）
├── config.js           # 前端全域設定（活動名稱、場次清單、GAS Web App 網址）
├── css/style.css       # 響應式樣式表（驗票端深色高對比 + 持票人端淺色電子票卡）
├── js/
│   ├── audio.js        # Web Audio API 音效引擎（核准叮咚、走錯入口/場次三短音、重複雙低音、無效長蜂鳴）
│   ├── scanner.js      # 通用驗票狀態機、斷網佇列、錯峰批次上傳
│   └── ticket.js       # 持票人查詢、高對比 QR Code 生成與掛失換發
├── gas/
│   ├── 程式碼.js       # Google Apps Script 後端 v2.0（已同步推送與部署）
│   ├── appsscript.json # GAS 專案設定
│   └── .clasp.json     # clasp 綁定設定
├── vercel.json         # Vercel 靜態託管設定
└── README.md           # 本說明文件
```

## 已綁定資源

- **Google 試算表 ID**：`1IhCz0RBl1k0H15ppR7I5-B_R8S2bW-LR8R7Qy6OhF_4`
- **GAS 專案 ID**：`1j5pxJIZ6nF0zzmW6ivw2zO1tjvFzR9r7QlkAHSR7YsIQ_IQ43nWpQsox`
- **GAS Web App API**：`https://script.google.com/macros/s/AKfycbzW3o99sF98mRjQxksZ4dNZWBm9Kf4qmqhEXeeAShDF3gQL2ZoymFH9c60GyPMwbIMUtw/exec`

## 快速啟用步驟

### 1. 初始化 Google 試算表工作表（並授權 GAS 權限）
1. 開啟 GAS 編輯器：`https://script.google.com/d/1j5pxJIZ6nF0zzmW6ivw2zO1tjvFzR9r7QlkAHSR7YsIQ_IQ43nWpQsox/edit`
2. 選擇函式 **`initializeSystemSheets`** 並點選「**執行**」（首次執行請完成 Google 權限授權）。
3. 系統將自動建立 5 張工作表並寫入範例資料：
   - `驗票站點設定`（範例：`GATE-A` 主會場、`VIP-1` 貴賓通道、`BUS-A01` 接駁車）
   - `入場券名單`（範例：VIP 全區通行 `*`、一般票 `GATE-A`、晚場特映 `NIGHT`、長期通用 `ALL`）
   - `驗票紀錄`、`結算報表`、`常駐名單總表`

### 2. 推送至 GitHub 並部署至 Vercel / Netlify
```powershell
git init
git add .
git commit -m "feat: Universal Smart Ticket Check-in System v2.0"
git branch -M main
git remote add origin <您的-GitHub-空-Repo-網址>
git push -u origin main
```

### 3. 測試入口網址
- **驗票端**：`https://<您的網域>/?gate=GATE-A&token=k9x2m8p`（亦相容 `?bus=` 參數）
- **持票人電子入場券**：`https://<您的網域>/ticket.html`（範例編號：`T2026001`、驗證碼：`0815`）
