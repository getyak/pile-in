# Pile In を使い始める

サインインして最初のメッセージを交わし、必要なら自分用のチャットサービスを運用し、Agent を接続してください。各セットアップは、受信側で実際に届いたメッセージや返信を読むことで完了を確認します。

[Web を開く](https://app.pilein.im/app) · [Mac 版をダウンロード](https://github.com/getyak/pile-in/releases) · [iPhone をセットアップ](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it) · [Agent を管理・共有](https://pilein.im/agents/ja/) · [English](https://pilein.im/guide/) · [中国語（簡体字）](https://pilein.im/guide/zh-cn/) · [中国語（繁体字）](https://pilein.im/guide/zh-tw/)

## 1. サーバーとクライアントの選択

| やりたいこと | どこから始めるか | アカウントとチャットの置き場所 |
| --- | --- | --- |
| 今すぐ友人とチャットする | [Pile In Web](https://app.pilein.im/app) を開くか、Mac または iPhone の標準設定でサインインする | 公式の Friends サービス。各端末で同じ検証済みメールを使う |
| 他の人の Pile In に参加する | 相手がくれた招待リンク、またはその HTTPS ドメインの `/app` ページを開く | 相手の Friends サービス。そこに登録し、友だち申請またはグループ招待を受け入れる |
| アカウント、ダイレクトチャット、グループを自分で運用する | 次のセクションの手順で Friends + Web をデプロイする | 自分のサービスの SQLite データベース。Friends サーバーは Friends のメッセージを読み取れます |
| 暗号化された Matrix 会話を使う | Matrix ホームサーバー、完全な Matrix ID、アカウントの認証情報を運営者から受け取る | Matrix ホームサーバーと検証済みデバイス。Friends のサインインと Matrix の ID 認証は別に管理します |
| 自分の Agent を Mac 上で使う | Mac を開いて Scout から始めるか、設定 → 接続 を使う | Mac の個人ワークスペース。Friends にサインインしなくても開始できます |
| Agent を実行する場所を選ぶ | 対象マシンで Web Runner をペアリングするか、Mac から Tailscale ノードを追加する | チャットは元のサービスまたはワークスペースに残ります。Agent は選択したマシンで実行されます |

Web では、対応するドメインを開くと Friends サーバーを切り替えられます。Mac では、サーバー所有者が設定したビルドを使うか、アプリを終了して **Mac** のターミナルから選択した URL で起動します：

```sh
# Enter the exact path of your installed Pile In app.
APP='/path/to/your/installed/app.app'
EXEC=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
AGENTROOM_FRIENDS_URL=https://friends.example.org "$APP/Contents/MacOS/$EXEC"
```

2 台目の Friends サーバーを検証するときは別の macOS ユーザーを使うと、ローカルのアカウント状態とワークスペースを分けて扱えます。iPhone の**サインアウト中**画面で **Connection settings** を開き、運営者の HTTPS オリジンを入力してからサインインします。Mac をインストールするには、Releases で Apple Silicon の ZIP を選び、公開されている SHA-256 を確認してから、アプリをアプリケーションフォルダへ移動します。iPhone はアクセスできる TestFlight ビルド、または [Xcode プロジェクト](https://github.com/getyak/pile-in/tree/main/apps/ios) からインストールします。Windows では Web を使い、必要に応じて WSL 2 の中で Runner を実行します。

Windows、Mac、iPhone のどのブラウザでも同じ Friends の経路を使えます。検証済みメールが一致していても、各 Friends サーバーは独自のアカウント、友だち関係、履歴を持ちます。招待を使う前に、ホスト名と送信者を確認してください。

## 2. Friends + Web をデプロイする

単一ホストでのデプロイでは、Linux ホスト、HTTPS 用のドメイン、非 root の専用サービスユーザー、非公開の永続ストレージ、少なくとも 1 つのサインイン方法を用意します。以下の `friends.example.org` は自分のドメインに置き換えてください。デプロイする Git コミットまたは公開タグを決めて、記録します。

1. サービスユーザーとして **Node.js 22.13+** と、リポジトリの `package.json` に記載されたバージョンの **pnpm** をインストールします。リポジトリのルートで Web をビルドします。特定の改訂をデプロイする場合は、ビルドの前に `git switch --detach <tag-or-commit>` を実行してください。

   ```sh
   git clone https://github.com/getyak/pile-in.git
   cd pile-in
   git rev-parse HEAD
   ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile
   pnpm build:personal
   ```

2. サインイン設定は secret manager、または権限 `0600` の非公開なサービス環境ファイルから渡します。メールの場合は `AGENTROOM_FRIENDS_RESEND_API_KEY` と `AGENTROOM_FRIENDS_MAIL_FROM` を、Resend で検証済みの送信者アドレスとともに設定します。Apple または Google を使う場合は、新しいドメインに正確なコールバックを登録します。設定後は、自分が管理する 2 つのテスト ID でサインインし、コードが実際に届くこと、または OAuth が完了することを確認します。配信結果とリクエスト ID はデプロイ記録に残してください。 [メールと OAuth の設定](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) · [Resend メール API](https://resend.com/docs/api-reference/emails/send-email)
3. 永続データディレクトリを用意してサービスを起動します。以下はフォアグラウンドでの確認用です。常時運用する場合は、systemd などホストのサービスマネージャーを使ってください。作業ディレクトリには **チェックアウトした絶対パス** を設定し、同じサービスユーザーと同じ環境で、**Node の絶対パス** を使って `apps/personal/server/friends-service.mjs` を実行します。データは、そのサービスユーザーが書き込み可能な非公開の永続ボリュームに置いてください。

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

4. 同じホストで HTTPS を終端し、ドメイン全体を `127.0.0.1:18753` へプロキシします。アプリ、API、サインインコールバック、Runner のダウンロードはすべてこの 1 つのオリジンを使用します。アプリのポートはループバックに置いてください。次の Caddy の例は、Caddy がクライアント接続を直接受け取る前提です。Friends がリクエスト制限に使う前に `X-Real-IP` を上書きします。CDN を前段に置く場合は、その構成に合わせて信頼する訪問者 IP ヘッダーを設定します。別のプロキシを使う場合は、サインインコールバックのメソッドを許可し、Friends のロングポーリングを開いたままにしてください。 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

   ```caddyfile
   friends.example.org {
     reverse_proxy 127.0.0.1:18753 {
       header_up X-Real-IP {remote_host}
     }
   }
   ```

5. クライアントのネットワークから匿名のプローブを実行し、セクション 5 の 2 アカウントのメッセージ送受信を完了します。サインインが未設定の新しいサーバーでは、古いプロフィール登録のフローが表示されることがあります。プローブの成功は Web シェルとサインイン入口を確認できたことを意味します。登録の確認は、実際にメールコードを受け取るか、OAuth サインインを完了するかで行います。

   ```sh
   node dev/probe-friends.mjs https://friends.example.org
   ```

アップグレード前に `friends.sqlite` の一貫性のある SQLite バックアップを取り、直前のコミットと Web ビルドの場所を記録します。[Friends のロールバック確認](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) を使い、ロールバック先が現在の Agent 共有権限を理解できることを確かめてください。再起動後は元のチャットを開き直して、元のメッセージを読み返します。

### Matrix、ウェブサイト、開発スタック

- **暗号化された Matrix チャット。** 安定したホームサーバー名を決め、[Synapse のインストール](https://element-hq.github.io/synapse/latest/setup/installation.html) に従ってデータベース、署名鍵、HTTPS クライアントエンドポイントを設定します。自分のホームサーバーに認可済みのテストアカウントを 2 つ作成します。`curl -fsS https://matrix.example.org/_matrix/client/versions` を実行してクライアントの入口を確認してから、Mac の **設定 → アカウント → 詳細 · Matrix サーバー**、または Friends へのサインイン後の iPhone の **アカウント → Matrix** で接続します。完全な Matrix ID で連絡先を追加するか、暗号化された部屋に招待し、デバイスの検証を完了してください。独立した Web クライアントが必要な場合は、同じサイトの兄弟となる HTTPS ホスト名に [Matrix Web](https://github.com/getyak/pile-in/tree/main/apps/matrix-web) をデプロイします。たとえば `encrypted.example.org` を `friends.example.org` と並べて使い、Friends に `AGENTROOM_WEB_MATRIX_ORIGIN=https://encrypted.example.org` を設定します。 [Pile In の Matrix 会話](https://github.com/getyak/pile-in/blob/main/docs/matrix-events.md#个人模式的联邦会话)
- **静的ウェブサイト。** `pnpm build:site` を実行し、`apps/marketing/dist` を静的ホストに公開します。サイトには対話デモとドキュメントが含まれます。実際のメッセージは、上記でデプロイした Web ワークスペースを使います。自分のデプロイ向けに公開するときは、サイトのリンクがどのアプリ、ダウンロード、GitHub を指しているかを確認してください。 [ウェブサイトのビルドと公開](https://github.com/getyak/pile-in/tree/main/apps/marketing)
- **ソースと互換スタック。** Mac アプリを開発するときは、Electron バイナリを有効にしてインストールし、`pnpm --filter @agentstudio/core build`、続いて `pnpm dev:desktop` を実行します。個人ワークスペースが開きます。保持されている Matrix bridge / Expo の開発スタックでは `pnpm dev:up`、`pnpm dev:status`、`AGENTSTUDIO_WORKSPACE=matrix pnpm dev:desktop` を使い、Go、PostgreSQL、uv も必要です。 [デスクトップガイド](https://github.com/getyak/pile-in/tree/main/apps/desktop) · [スタックとポート](https://github.com/getyak/pile-in/blob/main/docs/legacy-matrix.md)

## 3. Agent を登録する

それぞれのアカウント、マシン、Agent を自分が保有している、または使用する権限があることを確認します。登録ごとにセクション 5 のテストを送信し、最終的な返信を検証してください。

| 入手元 | 登録方法 | 開ける場所 |
| --- | --- | --- |
| Mac のモデル API（Alpha 27 以降） | Agent の追加 → **モデル API で作成** を選び、プロバイダーとモデルを指定して API キーを入力します。ツールの動作確認には料金がかかる場合があります。 | Mac の Agent 一覧から個別チャットを開きます。個別チャット用にスキルを追加し、連携設定から MCP ツールを許可できます。チャット上部でモデルを切り替えると、次の送信時に表示中の会話履歴が選択したプロバイダーに渡ります。 |
| ローカルの Codex、Claude Code、Pi | **Pile In を動かしている Mac** に対応する CLI をインストールし、プロバイダーのサインインまたはモデルを設定します。Scout または設定 → 接続で準備済みのアシスタントを選び、Agentを作成または開きます。インストールしているバージョンが表示する機能を確認してください | Mac の Agent。Agent はその Mac で設定済みの ID で実行されます。メッセージを送って実行を確認します |
| Web から使う Codex、Pi | 以下の手順で、選んだ Mac、Linux、または WSL 2 のホストに Runner をペアリングします。ホストとアシスタントの組み合わせごとに、非公開の独立した状態ディレクトリを使います | Friends アカウントの Agent → ローカル Agent。選んだデバイス行から開きます |
| 別のサーバーでホストされた Codex、Claude Code、Pi を Mac から使う | 両方のマシンを同じ tailnet に参加させます。サーバー側で `dev/agent-node.mjs init` と `serve` を実行し、ノードの指示に従ってループバックポートを Tailscale Serve に映します。Mac では 設定 → 接続 → アドレスまたは招待 → その他のデバイス → デバイス招待を使う を選び、ノードのルート HTTPS URL とアクセストークンを入力します | Mac のAgentで、入手元のマシン名が表示されます。ノードと Friends サービスは別々のアドレスを持ちます。 [ノードのデプロイ手順](https://github.com/getyak/pile-in/blob/main/docs/personal/remote-nodes.md#在服务器准备节点) |
| 別の Mac にある Agent | 両方の Mac を同じ tailnet に接続します。入手元の Mac では 設定 → 接続 → このデバイスを共有 を選び、提供する Agent を選んで招待を生成します。受け取る側の Mac では その他のデバイス → デバイス招待を使う に貼り付けます | 受け取る側の Mac の Agentで、実行は入手元の Mac で行われます。 [Mac 間のペアリングと取り消し](https://github.com/getyak/pile-in/blob/main/docs/personal/peer-devices.md) |
| 自分の A2A Agent | Mac では 設定 → 接続 → アドレスまたは招待 から A2A の HTTPS アドレスと任意のトークンを追加します。Web では管理者が以下の許可リストを設定します | Mac のAgent、または認可済みの検証済みメールで確認できる Web の Agent 一覧 |
| Grok Bot、Muse、ChatGPT Dots、Cue | **Mac** では 設定 → 接続 → 個人の Agent でサービスを選び、通常のサインインを完了して、選択した Agent を確認します。Cue は Manus の開発者設定で作成した API キーも使えます | Mac ワークスペースのそのサービスのAgent。アカウントやプロバイダーが利用できない場合は、ブロックとして記録します。 [コネクタのサインインとアカウント範囲](https://github.com/getyak/pile-in/blob/main/docs/connectors.md#personal-workspace-native-services) |
| 既存の Agent Protocol v0、ACP または A2A アダプター | 互換 Matrix スタックを動かし、**Connect → Agents** で Endpoint または設定済みのアダプターを使います。実際のタスクには認可済みの実サービスへ接続します | 互換スタックのダイレクトチャット。組み込みの Concierge は、スクリプト応答でブリッジの配信を検証できます。 [プロトコルとアダプター](https://github.com/getyak/pile-in/blob/main/docs/agent-protocol.md) |

Scout は組み込みのガイドです。MCP の項目はツールを提供し、利用できる Agent が使用できます。チャットする Agent の登録は、上の経路から行います。サードパーティサービスの利用、権限、クォータは各プロバイダーの設定に従います。

### 自前ホストの Web デプロイに A2A を登録する

実行中の Agent ごとに、非公開の JSON ファイルへ項目を追加します。実際の JSON-RPC エンドポイント、検証済みメール、対応している A2A のバージョンを記載します。エンドポイントが Bearer 認証を要求する場合は、この非公開ファイルに `token` を追加します。サービスユーザーだけが読み出せるようにしてください（例：パーミッション `0600`）。`AGENTROOM_WEB_AGENTS_FILE` にその絶対パスを設定して Friends を再起動します。許可されたアカウントでサインインし、Agents を開き直します。同一ホストの A2A ノードはループバック HTTP を使えます。それ以外のエンドポイントは HTTPS を使います。 [Web の A2A 設定](https://github.com/getyak/pile-in/blob/main/docs/personal/web-workspace.md#服务端配置)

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

### Web Runner をペアリングして実行マシンを選ぶ

1. **実行ホスト** に Node 22.13+ と、設定済みの Codex または Pi を用意します。Windows の PowerShell では `wsl --list --verbose` で WSL のバージョン 2 を確認してから、選択したディストリビューションの中で続けます。各アシスタントとの互換性は [Runner ガイド](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#本机配置) と、ダウンロードした Runner の `doctor` で確認してください。
2. 選んだ Friends サービスに検証済みアカウントでサインインし、`/app?view=agents&setup=runner` を開きます。対象の OS とアシスタントを選びます。そのオリジンから Runner のアーカイブとチェックサムをダウンロードし、Linux/WSL では `sha256sum -c pile-in-runner.sha256`、Mac では `shasum -a 256 -c pile-in-runner.sha256` で検証します。展開して `agentroom-runner` に入り、実行ホストで `node runner.mjs doctor` を実行します。
3. ホストの準備が済んだら、Web で使い捨てのペアリングコードを生成します。コードは 5 分で失効します。ターミナルのプロンプトに貼り付けます。この例では Codex を自前ホストのオリジンにペアリングします。Pi には `--harness pi` を使い、アシスタントの組み合わせごとに異なる絶対状態ディレクトリを指定します。

   ```sh
   STATE_DIR="$HOME/.config/agentroom/runner-friends-codex"
   node runner.mjs doctor --state-dir "$STATE_DIR" --harness codex
   node runner.mjs pair --state-dir "$STATE_DIR" --origin 'https://friends.example.org' --harness codex
   node runner.mjs run --state-dir "$STATE_DIR"
   ```

4. 選んだホストがオンラインかつ準備完了になるまで待ちます。その行からチャットを開いてメッセージを送ります。実行ホストを切り替えるには、もう一方のデバイスのチャットを開きます。既存のジョブは元のホストに残ります。継続的な利用では、同じ PATH、アシスタント設定、状態ディレクトリのままプロセスを動かし続けます。デバイスを廃棄する前にペアリングを取り消してください。 [状態、キャンセル、取り消し](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#数据和运行状态)

## 4. 別のデバイスやアカウントから Agent を使う

iPhone で会話を続けるには、Mac と iPhone を同じ Friends サーバーの同じ検証済みアカウントでサインインさせます。iPhone の **Agents** で、入手元の Mac にある Agent を開いて、その Mac をオンラインのままにしてください。添付ファイルや承認などのペアリング機能を使う場合は、**設定 → ワークスペース** を開いて接続を要求し、入手元の Mac に表示される 6 桁の数字を入力します。 [iPhone のペアリング詳細](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it)

別のアカウントに利用させるには、対応している Agent のプロフィールで共有を開き、対象者とアクセス条件を設定して、認可済みのテストアカウントにリンクを渡します。受け取り側は発信元を確認し、招待を受け入れて、最初の質問を送ります。承認が必要な場合は、発信元で承認して実際の返信を読み返します。**My Agents** に Agent を表示すると、その一覧が公開されます。チャットへのアクセスとツールの承認は、それぞれ別の操作で管理します。共有を取り消したうえで、受け取り側がメッセージを送信できなくなったことを確認してください。 [Agent の共有と権限](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#配置-agent-分享名片)

## 5. 実際のメッセージと返信を検証する

テストごとに `pile-check-<random-marker>` のような新しい短いマーカーを使います。分離したテスト会話で作業し、Agent にはツールや外部書き込みを使わずにテキストだけを返すように依頼します。

| 確認項目 | 手順 | 合格条件 |
| --- | --- | --- |
| Friends のダイレクトチャット | 同じ Friends オリジンで、別々のブラウザセッションで A と B を登録します。A が B に招待またはフレンドコードを送り、B がアクセスを要求して、A が Requests で承認します。A が `<marker>-A` を送り、B が自分のセッションから `<marker>-B` を返信します | 両方のアカウントが受信メッセージを読み取れます。どちらかを再読み込みしても、元のダイレクトチャットに両方のメッセージが表示されます |
| Friends のグループ | A がグループを作って B を招待し、B が Requests で承認します。異なるマーカー 2 つを交換します。デバイス跨ぎの継続性を確認するには、同じアカウントで Mac または iPhone からそのグループを開きます | メンバーシップが一致し、両者が送ったメッセージと受け取ったメッセージを確認でき、もう一方のクライアントでも同じグループが開きます |
| Matrix | 2 つの Matrix アカウントでサインインし、必要なデバイスの検証を終えて、同じ暗号化部屋でそれぞれマーカーを送ります | もう一方のアカウントが復号して読み取れます。どちらも再読み込みしても読み取れます。2 つの異なるホームサーバーに分かれている場合は、フェデレーションを実際に跨いで検証してください |
| 各 Agent | 登録済みのAgentを開き、入手元とアカウントを確認してから、「`<marker>-agent` と 17 + 26 の和を返信してください。テキストだけにしてください。」と送ります | 入手元がマーカーと `43` を含む実際の最終返信を元の会話に返します。再読み込みまたは開き直しで、完了したターンを読み取れます。表示されている場合は実行 ID も照合してください |
| 実行ホストの選択 | 準備済みの 2 つの Runner、または名前で区別できる 2 つのノードに、異なるマーカーを送ります | 返信と受領記録が、それぞれ選択したホストのものになります |
| アクセスと復旧 | 認可されたゲストの会話を 1 つ検証します。その共有またはテスト用 Runner のペアリングを取り消し、古い権限では新しい作業を送信できないことを確認します。専用のテストノードでオフライン状態を確認します | 取り消し済み、オフライン、または確認が必要な状態が実際の状態と一致します。不明な結果は、元のチャットまたはタスク ID で調べてから次の一手を決めます |

切り分けは次の順に行います：**オリジンの HTTPS と匿名プローブ → 身元と権限 → ホストの準備状況 → 元のチャットまたはタスクの読み返し**。タイムアウトしたら、再送する前に受信側の状態、元の受領記録、発信元のタスクを確認してください。接続成功、入力欄の状態変化、対話デモ、合成テストは、それぞれ自分の層しか証明しません。

## セットアップを実行する Agent への指示

1. 運営者が意図している Friends のオリジン、クライアント、Agent、認可済みのテストアカウント 2 組、実行ホストを確認します。自前ホストの場合は、ドメイン、サービスユーザー、コードバージョン、データディレクトリ、利用できるサインイン方法を特定します。
2. 該当するデプロイ、登録、メッセージ確認を上の手順どおりに実行します。ログイン、コード、権限が必要なときは、通常のサインインフローで承認済みの資格情報を使用します。記録と成果物には資格情報や非公開の会話内容を含めないでください。アカウントやインフラの前提が欠けている項目はブロックとして記録し、独立に確認できる項目は先に完了します。
3. 経路ごとに **バージョンまたはコミット、オリジン、クライアント、実行ホスト、時刻、合格/不合格/ブロックの結果、安全に参照できるチャットまたはタスクの参照先** を報告します。実モデル、配信されたメール、テスト用の代替手段のどれを使ったかも記載してください。本番デプロイでは専用のテストチャットを残して構いません。一時的なインスタンスでは、作成したテストの共有とペアリングを取り消し、起動したプロセスを停止します。

リポジトリには、分離したアカウントとテストコードを使う [Friends のブラウザ送受信確認](https://github.com/getyak/pile-in/blob/main/dev/friends-main-chat-acceptance.mjs) と、分離したモデルと Runner を使う [Linux / WSL 2 の実モデル確認](https://github.com/getyak/pile-in/actions/workflows/agentroom-web-wsl.yml) があります。サービス、配信、実行の問題の切り分けに使い、自分のドメイン、サインイン、アカウントの受け入れは上の表で行ってください。

[ソースと Issue](https://github.com/getyak/pile-in) · [アーキテクチャと API の索引](https://github.com/getyak/pile-in/tree/main/docs) · [セキュリティ問題を報告](https://github.com/getyak/pile-in/security/policy)
