# Pile In 上手與部署

從登入和第一則訊息開始，按需部署自己的聊天伺服器、接入 Agent，再從接收方確認訊息確實送達。

[開啟正式網頁版](https://app.pilein.im/app) · [下載 Mac](https://github.com/getyak/pile-in/releases) · [iPhone 安裝](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it) · [管理與分享 Agent](https://pilein.im/agents/zh-tw/) · [English](https://pilein.im/guide/) · [简体中文](https://pilein.im/guide/zh-cn/) · [日本語](https://pilein.im/guide/ja/)

## 1. 選伺服器與用戶端

| 你要做什麼 | 從哪裡開始 | 帳號、對話在哪裡 |
| --- | --- | --- |
| 現在就和朋友聊天 | 開啟 [官方 Web](https://app.pilein.im/app)，或用 Mac、iPhone 的預設登入入口 | 官方 Friends 服務。各端用同一個已驗證信箱登入 |
| 加入別人營運的 Pile In | 開啟主人給你的邀請連結或其 HTTPS 網域下的 `/app` | 主人的 Friends 服務。在同一個服務註冊並接受好友或群組邀請 |
| 自己管理帳號、私訊和群組 | 部署自己的 Friends + Web，依下方步驟接入用戶端 | 自己維護的 SQLite 服務資料庫，服務端可讀取 Friends 訊息 |
| 使用 Matrix 加密對話 | 從管理員取得 Matrix homeserver、完整 MXID 和帳號憑證 | Matrix homeserver 與已核驗裝置。Friends 登入和 Matrix 身分各自管理 |
| 只在 Mac 上和自己的 Agent 聊天 | 開啟 Mac 後從 Scout 開始，或到「設定 → 連線」 | Mac 的個人工作區。可以先略過 Friends 登入 |
| 選哪台電腦執行 Agent | 在對應機器上配對 Web Runner，或是從 Mac 接入 Tailscale 節點 | 聊天仍在原服務或工作區，模型在選中的機器上執行 |

Web 透過開啟對應網域切換 Friends 服務。Mac 使用發行包的預設服務；自建服務可用管理員設定的建置版本，也可結束 App 後在 **Mac** 的終端機指定網址啟動：

```sh
# Enter the exact path of your installed Pile In app.
APP='/path/to/your/installed/app.app'
EXEC=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
AGENTROOM_FRIENDS_URL=https://friends.example.org "$APP/Contents/MacOS/$EXEC"
```

用獨立 macOS 使用者驗收其他 Friends 伺服器，方便隔離原安裝的帳號和工作區。iPhone 在**未登入**畫面開啟 **Connection settings（連線設定）**，輸入管理員給的 HTTPS 來源站，再登入。正式 Mac 套件從 Releases 選 Apple Silicon 的 ZIP，核對對應 SHA-256，再將 App 移到「應用程式」。iPhone 從已獲准的 TestFlight 建置版本或 [Xcode 專案](https://github.com/getyak/pile-in/tree/main/apps/ios) 安裝。Windows 使用 Web，需要執行本機 Agent 時在 WSL 2 安裝 Runner。

Windows、Mac 和 iPhone 都可以先在瀏覽器走同一條 Friends 路線。不同 Friends 伺服器即使使用相同信箱，也各自擁有帳號、好友和歷史。開啟邀請前先核對主機名稱和對方身分。

## 2. 部署自己的 Friends + Web

下面是一條單機部署路徑。準備一台可長期執行的 Linux 主機、指向它的 HTTPS 網域、一個專用非 root 服務使用者、私有持久資料目錄，以及至少一種已設定的登入方式。實例網域以下用 `friends.example.org` 為例。先決定部署的 Git 提交或已公開的標籤，記錄其 SHA。

1. 在服務使用者下安裝 **Node.js 22.13+** 和儲存庫 `package.json` 指定的 **pnpm**，建置 Web。命令在儲存庫根目錄執行。若要部署指定版本，在建置前用 `git switch --detach <tag-or-commit>` 切到該版本。

   ```sh
   git clone https://github.com/getyak/pile-in.git
   cd pile-in
   git rev-parse HEAD
   ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile
   pnpm build:personal
   ```

2. 用主機的 secret manager 或權限為 `0600` 的行程環境檔案注入登入設定。信箱登入設定 `AGENTROOM_FRIENDS_RESEND_API_KEY` 和 `AGENTROOM_FRIENDS_MAIL_FROM`，使用 Resend 已驗證的寄件地址。也可設定 Apple 或 Google，在服務供應方登記這個自建網域的精確回呼網址。設定後用你控制的兩個測試信箱實際收碼登入。部署程式只應記錄投遞結果與請求編號。 [信箱與 OAuth 設定](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) · [Resend 寄信 API](https://resend.com/docs/api-reference/emails/send-email)
3. 在服務使用者下啟動並保留資料目錄。以下前景命令適合首次核對。長期執行時用 systemd 等主機管理程式，將 **儲存庫絕對路徑**設為工作目錄，以同一個使用者和環境執行 **Node 的絕對路徑**加上 `apps/personal/server/friends-service.mjs`，把資料目錄放到獨立持久磁碟區並設為僅服務使用者可讀寫。

   ```sh
   umask 077
   FRIENDS_DATA_DIR="$HOME/.local/share/pile-in/friends"
   mkdir -p "$FRIENDS_DATA_DIR"
   AGENTROOM_FRIENDS_URL=https://friends.example.org \
     AGENTROOM_FRIENDS_DATA_DIR="$FRIENDS_DATA_DIR" \
     AGENTROOM_FRIENDS_PORT=18753 \
     AGENTROOM_FRIENDS_TRUST_PROXY=1 \
     pnpm start:friends
   ```

4. 同機 HTTPS 反向代理把整個網域交給 `127.0.0.1:18753`，讓網頁、API、登入回呼和 Runner 下載同源。開放網域所需的 HTTPS 入口，維持應用程式連接埠在回圈。以下範例假設 Caddy 直接接收訪客連線，並覆寫 Friends 限流所用的 `X-Real-IP`。前面另有 CDN 時，依該拓撲設定可信访客 IP 標頭。若使用其他反向代理，需允許登入回呼的方法，並讓 Friends 長輪詢正常完成。 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

   ```caddyfile
   friends.example.org {
     reverse_proxy 127.0.0.1:18753 {
       header_up X-Real-IP {remote_host}
     }
   }
   ```

5. 從用戶端所在網路核對服務，再做第 5 節雙帳號收發。未設定登入時新實例可能出現舊名片流程。探針的結束碼為 0 代表網頁外殼和匿名登入入口可用，完成註冊仍以實際收到驗證碼或 OAuth 登入為準。

   ```sh
   node dev/probe-friends.mjs https://friends.example.org
   ```

升級前用 SQLite 一致性備份保留 `friends.sqlite`，記下舊提交和 Web 產物位置。按 [Friends 回滾檢查](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) 驗證舊服務能執行目前的 Agent 分享授權，再決定是否回滾。重啟後重新讀取原對話和原訊息。

### Matrix、網站與開發堆疊

- **Matrix 加密聊天**。先確定穩定的 homeserver 名稱，再依 [Synapse 安裝說明](https://element-hq.github.io/synapse/latest/setup/installation.html) 設定資料庫、簽章金鑰和 HTTPS 用戶端入口。由管理員在自己的 homeserver 建立兩個授權測試帳號。先用 `curl -fsS https://matrix.example.org/_matrix/client/versions` 核對用戶端入口，再在 Mac「設定 → 帳號 → 進階 · Matrix 伺服器」或 iPhone 登入 Friends 後的「我 → Matrix」連線。用完整 MXID 加好友或邀請進加密房間，並完成裝置核驗。需要網頁入口時依 [獨立 Matrix Web](https://github.com/getyak/pile-in/tree/main/apps/matrix-web) 部署到與 Friends 同站的獨立 HTTPS 子網域，例如 `encrypted.example.org` 和 `friends.example.org`，並在 Friends 設定 `AGENTROOM_WEB_MATRIX_ORIGIN=https://encrypted.example.org`。 [Pile In Matrix 對話](https://github.com/getyak/pile-in/blob/main/docs/matrix-events.md#个人模式的联邦会话)
- **靜態官網**。如需部署專案網站，`pnpm build:site` 後將 `apps/marketing/dist` 發布到靜態主機。網站含互動示範和文件，真實收發走上一步部署的 Web 工作區。給自己的散發網站建置前核對官方 App、下載和 GitHub 連結是否指向預期目標。 [官網建置與發布](https://github.com/getyak/pile-in/tree/main/apps/marketing)
- **原始碼與相容堆疊**。要從原始碼跑 Mac，安裝完整 Electron 相依套件後執行 `pnpm --filter @agentstudio/core build` 和 `pnpm dev:desktop`。預設是本機工作區。保留的 Matrix bridge / Expo 開發堆疊用 `pnpm dev:up`、`pnpm dev:status` 和 `AGENTSTUDIO_WORKSPACE=matrix pnpm dev:desktop`，另需 Go、Postgres 和 uv。 [桌面指南](https://github.com/getyak/pile-in/tree/main/apps/desktop) · [相容堆疊與連接埠](https://github.com/getyak/pile-in/blob/main/docs/legacy-matrix.md)

## 3. 註冊各類 Agent

先確認實際擁有這台機器、這個服務或該 Agent 的使用授權。每接好一個 Agent，就用第 5 節的標記發送一次，逐個核對最終回覆。

| 來源 | 怎麼登記 | 接好後在哪裡找 |
| --- | --- | --- |
| Mac 上的模型 API（Alpha 27 起） | 新增 Agent → **用模型 API 建立**，選擇服務商與模型，輸入 API 金鑰。驗證工具呼叫可能產生費用。 | 從 Mac 的 Agent 清單開啟私聊。可以為私聊安裝技能，在「整合」中授權 MCP 工具。點選聊天頂端的模型名稱即可切換模型。傳送下一則訊息時，所選的服務商會收到目前可見的對話歷史。 |
| Mac 上的 Codex、Claude Code、Pi | 在 **執行 Pile In 的 Mac** 安裝對應 CLI，完成廠商登入或模型設定，再在 Scout 或「設定 → 連線」選擇已就緒的助理並建立/開啟 Agent。依目前版本畫面顯示的可用性操作 | Mac 的 Agent。執行時使用該 Mac 既有身分，安裝或探索成功後仍需發送驗證 |
| Web 上使用某台電腦的 Codex、Pi | 在指定 Mac、Linux 或 WSL 2 配對 Runner，見下一節。每個裝置與助理組合使用獨立私有狀態目錄 | 該 Friends 帳號的「Agent → 本機 Agent」。在對應裝置列開啟對話 |
| Mac 使用另一台伺服器的 Codex、Claude Code、Pi | 兩端加入同一個 tailnet。伺服器執行 `dev/agent-node.mjs init` 和 `serve`，依節點指南把回圈連接埠接到 Tailscale Serve。Mac 開啟「設定 → 連線 → 位址或邀請 → 其他裝置 → 使用裝置邀請」，填寫節點根位址與存取權杖 | Mac 的 Agent，核對來源機器名稱。節點句柄與 Friends 服務位址各自設定。 [節點部署步驟](https://github.com/getyak/pile-in/blob/main/docs/personal/remote-nodes.md#在服务器准备节点) |
| 另一台 Mac 已有的 Agent | 兩台 Mac 連到同一個 tailnet。來源 Mac 從「設定 → 連線 → 分享此裝置」勾選要提供的 Agent 並產生邀請。接收端 Mac 用「其他裝置 → 使用裝置邀請」貼上來源邀請 | 接收端 Mac 的 Agent，以來源 Mac 為實際執行機。 [兩台 Mac 的配對與撤銷](https://github.com/getyak/pile-in/blob/main/docs/personal/peer-devices.md) |
| 自有 A2A Agent | Mac 在「設定 → 連線 → 位址或邀請」新增 A2A HTTPS 位址與選填權杖。Web 由管理員設定下方的 Agent 清單 | Mac Agent，或獲准信箱登入自建 Web 後的遠端 Agent |
| Grok Bot、Muse、ChatGPT Dots、Cue | 在 **Mac** 的「設定 → 連線 → 你的個人 Agent」選擇服務，完成該服務的帳號登入並確認選取的 Agent。Cue 也可用 Manus 開發者頁面建立的 API 金鑰 | Mac 工作區該服務的 Agent。服務不可用或帳號未開放時記錄為阻塞。 [各連接器與登入方式](https://github.com/getyak/pile-in/blob/main/docs/connectors.md#personal-workspace-native-services) |
| 現有 Agent Protocol v0、ACP / A2A 轉接器 | 執行相容 Matrix 堆疊，在 **Connect → Agents** 使用 Endpoint 或已啟用的轉接器；執行真實任務時接入真實自有服務 | 相容堆疊的 Matrix 私訊。內建 Concierge 可驗證橋接，使用固定示範回覆。 [協定與轉接器](https://github.com/getyak/pile-in/blob/main/docs/agent-protocol.md) |

內建 Scout 負責上手引導。連線中的 MCP 項目是工具服務，註冊一個可聊天的 Agent 仍從上表選擇。第三方 Agent 的開通、權限和額度由各自服務管理。

### 為自建 Web 登記 A2A

在私有 JSON 檔案中為每個已執行的 Agent 增加一項。用實際 JSON-RPC 端點、受邀者的已驗證信箱和服務支援的 A2A 版本。需要 Bearer 時在私有檔案裡增設 `token`。讓服務使用者獨佔讀取檔案（例如 `0600`），透過 `AGENTROOM_WEB_AGENTS_FILE` 指定絕對路徑後重新啟動 Friends，授權帳號重新開啟 Agent 清單。同機 A2A 節點可以使用 HTTP 回圈位址，其餘使用 HTTPS。 [Web A2A 設定與資料](https://github.com/getyak/pile-in/blob/main/docs/personal/web-workspace.md#服务端配置)

```json
[
  {
    "id": "my-agent",
    "name": "My Agent",
    "url": "https://agents.example.org/assistant",
    "protocolVersion": "0.3",
    "emails": ["owner@example.org"]
  }
]
```

### 配對 Web Runner 並選執行機

1. 在 **目標執行機** 準備 Node 22.13+ 與已設定的 Codex 或 Pi。Windows 先在 PowerShell 用 `wsl --list --verbose` 確認版本 2，再到選定發行版內執行。各助理版本以 [Runner 安裝與相容說明](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#本机配置) 和下載套件中的 `doctor` 為準。
2. 在所選 Friends 服務以已驗證帳號登入，開啟 `/app?view=agents&setup=runner`。選擇目標系統和助理，下載同一來源站的 Runner 套件與校驗和。依網頁提供的校驗指令確認 SHA-256（Linux/WSL 用 `sha256sum -c pile-in-runner.sha256`，Mac 用 `shasum -a 256 -c pile-in-runner.sha256`）。通過後解壓縮，進入 `agentroom-runner`，在執行機執行 `node runner.mjs doctor`。
3. 準備好後從網頁產生一次性配對碼，依網頁給出的指令在終端機互動輸入。碼有效五分鐘。下面以 Codex 和自建 Friends 為例。Pi 使用 `--harness pi`，並為每個助理組合選擇不同的絕對目錄。

   ```sh
   STATE_DIR="$HOME/.config/agentroom/runner-friends-codex"
   node runner.mjs doctor --state-dir "$STATE_DIR" --harness codex
   node runner.mjs pair --state-dir "$STATE_DIR" --origin 'https://friends.example.org' --harness codex
   node runner.mjs run --state-dir "$STATE_DIR"
   ```

4. 等網頁對應裝置顯示「線上 · 就緒」。在裝置列開啟對話並發送。切換執行機時開啟另一個裝置的對話，原任務仍歸原執行機。長期執行用系統服務保活，保留配對時的 PATH、助理設定和 state 目錄。停用時先撤銷對應裝置配對。 [狀態、取消與撤銷](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#数据和运行状态)

## 4. 讓別人在自己帳號上使用 Agent

要在 iPhone 上續聊，Mac 和 iPhone 以同一個 Friends 服務的同一個已驗證帳號登入。在 iPhone「Agent」選擇 Mac 工作區的 Agent，保持來源 Mac 在線。需要附件或審批等配對能力時，從 iPhone「設定 → 工作區」要求連線，並輸入來源 Mac 顯示的六位數字碼。 [iPhone 配對細節](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it)

要給另一個帳號使用，從受支援 Agent 的個人資料開啟分享，設定受眾與存取條件，將連結交給已獲准的測試帳號。接收方確認來源、接受邀請，再發送第一個問題。若需要第一問審批，在原來源核准後讀回實際回覆。僅在「我 → 我的 Agent」開啟名片可見性只登錄展示；對話授權和工具審批各自有入口。最後撤銷分享並從訪客帳號驗證發送權限已經失效。 [Agent 分享與權限](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#配置-agent-分享名片)

## 5. 真實收發驗收

每項測試使用新的短標記，例如 `pile-check-<random-marker>`。使用獨立測試對話，Agent 的測試問題只要求文字回覆，不需要工具或外部寫入。

| 檢查 | 操作 | 通過條件 |
| --- | --- | --- |
| 好友私訊 | 在同一 Friends 網域以兩個獨立瀏覽器對話依序註冊 A、B。A 複製好友碼或邀請給 B，B 申請，A 在「請求」接受。A 發送 `<marker>-A`，B 看到後從自己的對話回覆 `<marker>-B` | 兩個帳號都讀到來信。雙方重新整理後仍能在原私訊中看到各自的收發紀錄 |
| 好友群組 | A 建立群組並邀請 B，B 在「請求」接受。交換兩條不同的標記；想測試換端時，以同帳號從 Mac 或 iPhone 開啟該群組 | 成員身分正確，群組雙方看到各自發出與對方收到的內文。換端後保持同一個群組 |
| Matrix | 兩個已登入並完成必要裝置核驗的 Matrix 帳號，在同一加密房間各發送一條標記 | 另一個帳號能解密並閱讀，重新整理後仍然可讀。分屬兩個 homeserver 時，跨伺服器實測才算聯邦通過 |
| 每一個 Agent | 開啟登記後的原有 Agent，確認來源和帳號，發送「回覆 `<marker>-agent`，再寫出 17 + 26 的和，僅回覆文字」 | 來源產生該輪真實最終回覆，含標記與 `43`，回到原對話。重新整理或重新開啟後能讀取原本已完成的輪次；若有執行紀錄，核對關聯 ID |
| 選執行機 | 在兩個已就緒且名稱可區分的執行端分別發送不同標記，再從原對話讀取回覆 | 兩次回執分別歸各自的裝置或節點，來源與選擇一致 |
| 權限與異常 | 先驗收一次獲准的訪客對話。撤銷該分享或 Runner 後，確認舊接入無法派發新工作；用獨佔測試節點檢查離線狀態 | 拒絕、離線或待核查狀態與實際一致。未知結果要用原對話或任務 ID 查詢，確認狀態後再決定後續操作 |

若卡住，依序核對 **來源站 HTTPS 與匿名探針 → 登入身分、來源及權限 → 指定執行機是否就緒 → 原對話或任務讀回**。逾時後先檢查對端已收到的訊息、原請求回執或背景任務狀態。連線成功、發送按鈕變化、網頁範例回覆和合成測試都只說明對應的那一層。

## 給執行部署的 Agent

1. 從操作者的目標確認 Friends 來源站、可用用戶端、需要接入的 Agent、允許使用的兩組測試帳號和執行機器。自建時另外確認網域、服務使用者、程式碼版本、資料位置與可用登入方式。
2. 依適用章節執行部署、註冊和收發。需要登入、驗證碼或授權時，透過正常登入畫面使用已授權憑證。使用紀錄和交付物只保留去識別欄位。外部帳號或基礎設施缺少時，將相關項目記為「阻塞」並完成獨立步驟。
3. 回報每條路線的 **版本或提交、來源站、用戶端、執行端、時間、通過/失敗/阻塞、可讀回的對話或任務編號**。記錄是否使用實際模型、真實信箱投遞或隔離測試替代品。正式服務保留專用測試對話即可，暫時性實例依部署前記錄撤銷測試分享和配對，再停止你自己啟動的行程。

儲存庫提供 [Friends 瀏覽器收發驗收](https://github.com/getyak/pile-in/blob/main/dev/friends-main-chat-acceptance.mjs) 和 [Linux / WSL 2 真實模型驗收](https://github.com/getyak/pile-in/actions/workflows/agentroom-web-wsl.yml)。前者使用隔離帳號和測試驗證碼，後者使用隔離模型與執行器環境。用它們定位本機服務、訊息或 Runner 問題，正式部署仍依上表核對自己的網域、登入方式與真實帳號。

[原始碼和 Issues](https://github.com/getyak/pile-in) · [架構與介面索引](https://github.com/getyak/pile-in/tree/main/docs) · [安全報告](https://github.com/getyak/pile-in/security/policy)
