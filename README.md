# GTA-SWARM VI（v7）

由 `GTA-SWARM-v6.html` 拆分而成的模組化版本：HTML、CSS、Three.js 與各遊戲模組各自獨立，可直接在本機執行。

## 目錄結構

```text
GTA-SWARM-v7/
├─ index.html          # 入口頁面，依序載入樣式與 12 個腳本
├─ css/
│  └─ style.css        # 遊戲介面樣式
├─ lib/
│  └─ three.min.js     # Three.js r128（內嵌版本抽離）
├─ js/
│  ├─ core.js          # 事件匯流排與模組註冊（window.Game）
│  ├─ world.js         # 地圖、日夜、陰影、天氣、水面
│  ├─ vehicle.js       # 載具
│  ├─ player.js        # 玩家角色
│  ├─ ai.js            # 行人、野生動物與 AI
│  ├─ story.js         # 劇情、商店、存檔
│  ├─ room.js          # 房間與 relay 邏輯
│  ├─ net.js           # 多人連線用戶端
│  ├─ ui.js            # 介面、HUD、地圖
│  ├─ audio.js         # 音效與音樂
│  └─ main.js          # 主迴圈與模組串接
├─ start-local.bat     # Windows 雙擊啟動本機伺服器
├─ start-local.ps1     # PowerShell 啟動腳本
└─ README.md
```

## 本機執行方式

請勿直接雙擊 `index.html`（`file://` 會限制 Pointer Lock、Web Worker 與外部資源載入）。請使用下列任一方式：

1. **Windows 一鍵啟動**：雙擊 `start-local.bat`（會呼叫 `start-local.ps1`）。
   - 腳本會檢查 Python，並自動從 `8080`–`8099` 選取第一個可用的連接埠，佔用 `127.0.0.1`。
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
- **多人模式**：依賴公開的 PeerJS 訊號伺服器（`wss://0.peerjs.com/peerjs`）與 Google STUN 伺服器（`stun:stun.l.google.com:19302`、`stun:stun1.l.google.com:19302`）進行配對與 NAT 穿透，需要網際網路連線；若訊號伺服器或網路受阻，多人連線可能失敗。
