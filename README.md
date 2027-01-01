# GTA-SWARM VI（v7 與 v8.10 整合版）

由 `GTA-SWARM-v6.html` 拆分而成的模組化版本：HTML、CSS、Three.js 與各遊戲模組各自獨立，可直接在本機執行。

## 目錄結構

```text
GTA-SWARM-v7/
├─ index.html          # 入口頁面，依序載入樣式與 15 個腳本
├─ css/
│  └─ style.css        # 遊戲介面樣式
├─ lib/
│  ├─ RGBELoader.js    # HDRI 載入器
│  └─ three.min.js     # Three.js r128（內嵌版本抽離）
├─ js/
│  ├─ core.js          # 事件匯流排與模組註冊（window.Game）
│  ├─ world.js         # 地圖、日夜、陰影、天氣、水面
│  ├─ char-rig.js      # 共用角色骨架和材質
│  ├─ vehicle.js       # 載具
│  ├─ player.js        # 玩家角色
│  ├─ ai.js            # 行人、野生動物與 AI
│  ├─ story.js         # 劇情、商店、存檔
│  ├─ cutscene.js      # 劇情運鏡、字幕與跳過控制
│  ├─ room.js          # 房間與 relay 邏輯
│  ├─ net.js           # 多人連線用戶端
│  ├─ ui.js            # 介面、HUD、地圖
│  ├─ audio.js         # 音效與音樂
│  └─ main.js          # 主迴圈與模組串接
├─ start-local.bat     # Windows 雙擊啟動本機伺服器
├─ start-local.ps1     # PowerShell 啟動腳本
└─ README.md
```

## 載入與執行順序

整合基底為 birdhead091/-GTA-SWARM-v7- 的 `770ecdc`，過場、畫質與鏡頭效果來自 guo11223344/guo11223344-gta-swarm 的 `09d9afc`。素材授權見 [assets/ATTRIBUTION.md](assets/ATTRIBUTION.md)。

- `index.html` 載入 `css/style.css`，腳本依序為 core → Three.js r128 → RGBELoader → world → char-rig → vehicle → player → ai → story → cutscene → room → net → ui → audio → main。只有 core 建立 `window.Game`，提供事件、`u`、`gfx`、`wq`。room 和 char-rig 供其他模組呼叫。
- main 依序初始化與更新 cutscene → world → vehicle → player → ai → story → net → ui → audio。過場只更新 cutscene、world、ui、audio，凍結遊戲時間。過場與最後的 `Game.cutscene.late` 使用未縮放的幀間隔，再更新畫面效果並渲染。
- story 提供 `Game.absorbDamage`，由 main 扣血前呼叫一次。F4 依高、中、低循環，呼叫 `Game.world.setQuality` 並發送 `settingsChanged`、`qualityChanged`。世界的 `sunDir` 供鏡頭光暈使用。

## 離線單檔與驗證

在專案根目錄使用 Python 3.10 以上及 Pillow 9.1 以上執行 `python scripts/build-singlefile.py`，再直接雙擊 `dist/GTA-SWARM-v7.html`。沿用既有輸出檔名。建置會依入口順序內嵌樣式和腳本，並在 core 前注入 44 張 PBR 貼圖及一份 HDRI。請勿提交 dist。瀏覽器可能限制本機檔案的滑鼠鎖定或連線功能，遇到問題請使用 HTTP 版。

執行 `python scripts/smoke-check.py` 會用 Node.js 22 以上檢查語法及回歸測試，並驗證 CSS、入口、素材與本機 HTTP 回應。

## 本機執行方式

請勿直接雙擊 `index.html`（`file://` 會限制 Pointer Lock、Web Worker 與外部資源載入）。請使用下列任一方式：

1. **Windows 一鍵啟動**：雙擊 `start-local.bat`（會呼叫 `start-local.ps1`）。
   - 需要 Node.js 22 以上。固定使用 `http://127.0.0.1:18110/`，支援單人和同源多人伺服器模式。再次雙擊會核對服務與遊戲檔案，若其他程式佔用此埠會報錯。不同網址來源的瀏覽器存檔分開保存，舊埠或單檔的進度不會自動轉入。
   - 啟動後會自動開啟瀏覽器；於終端機視窗按 `Ctrl+C` 即可停止。
2. **手動啟動 PowerShell**：
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-local.ps1
   ```
3. **手動啟動 Python**（在專案根目錄）：
   ```bash
   python -m http.server 8080 --bind 127.0.0.1
   ```
   再開啟 `http://127.0.0.1:8080/`。
4. **VS Code Live Server**：以 Live Server 擴充功能開啟專案根目錄的 `index.html`。

## 單人與多人模式

- **單人模式**：所有資源都在本機，透過 `http://127.0.0.1` 即可離線遊玩，不需要網際網路。
- **本機中繼**：使用 Node.js 22 以上執行 `node server.js` 或雙擊 `START-SERVER.bat`，從終端機印出的 HTTP 網址開啟遊戲，選擇伺服器模式。單檔與 Python 靜態伺服器不提供同源中繼。詳見[多人連線說明](MULTIPLAYER.md)。
- **房號模式**：依賴公開的 PeerJS 訊號伺服器（`wss://0.peerjs.com/peerjs`）與 Google STUN 伺服器（`stun:stun.l.google.com:19302`、`stun:stun1.l.google.com:19302`）進行配對與 NAT 穿透，需要網際網路連線；若訊號伺服器或網路受阻，多人連線可能失敗。
