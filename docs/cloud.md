# クラウドの設定と運用範囲

Mac 用のローカル環境と、Cloudflare Workers / D1 へ配備する構成を含む。外部サービスに接続するためのアカウントやトークンは同梱しない。ブラウザに URL を登録しても権限は付与されない。

## 費用を発生させないための条件

2026年12月24日時点の公開資料を確認。接続前に対象アカウントの利用プランと残量を確認する。

| サービス | 確認項目 |
| --- | --- |
| [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) | 1日10万リクエスト、1回あたり CPU 10 ms。静的配信でも Worker を先に通す構成なので、リクエストと認証の負荷をプレビューで測定する。 |
| [D1 の料金](https://developers.cloudflare.com/d1/platform/pricing/) と [制限](https://developers.cloudflare.com/d1/platform/limits/) | Free は1日500万行読み取り、10万行書き込み、合計5 GB、1 DB 500 MB、Time Travel は7日間。索引・履歴・キャッシュの増加も監視する。 |
| [Cloudflare Access](https://www.cloudflare.com/plans/zero-trust-services/) | 個人用の Free プランと本人限定のポリシーを選択する。 |
| [Google Drive API](https://developers.google.com/workspace/drive/api/guides/quotas) | Standard Tier を維持する。Scaled Tier には切り替えない。残容量、他のアプリと共有する使用量、適用中の上限を確認する。 |
| [Figma](https://developers.figma.com/docs/rest-api/rate-limits/) | Starter のファイル内容取得には月数回程度の厳しい制限がある。ファイルを開いたときに取得し、同一の登録 URL のファイル内容は7日間キャッシュする。 |

有料プランの有効化、R2 の作成、従量課金への自動移行は実装していない。無料枠はサービス側で強制される構成を使う。アプリは契約の有料・無料を自動判定できない。上限や契約が不明な環境には接続しない。Drive の空き容量不足、認証・利用制限、D1 への書き込み失敗時はキューに変更を残す。外部サービス側で上限を確認し、解消後に「設定 → 同期 → 再試行」を使う。

## プレビューの準備

1. 対象アカウントと権限が確定したら、プレビュー専用の D1、Access アプリ、Drive 専用フォルダを分けて用意する。本番と同じ DB、フォルダ、API トークンを流用しない。ローカル版は外部トークンを読み込まない。
2. wrangler.jsonc を作業用にコピーし、D1 のサンプル ID を正しい ID に差し替える。現在は workers.dev と preview URLs を無効化している。新しいドメイン購入は不要。既存の Access 配下のホストまたは Access で保護した workers.dev の公開先を明示的に選ぶ。公開先の設定と本人限定ポリシーが揃うまで公開しない。
3. Access の自ホストアプリで公開先の `/auth/enter` と `/api/*` を同じポリシーで保護する。招待するメールアドレスだけを Allow に登録する。HTTP Only と Binding Cookie を有効にし、Cookie のパスをホスト全体にする。[Access の Workers 設定](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
4. Worker の SITE_ORIGIN に外部 URL のオリジン、ACCESS_TEAM にチーム名、ACCESS_AUD にアプリの AUD、WORKSPACE に環境固有のワークスペース ID を設定する。OWNER_EMAIL は初期所有者のメールアドレスとして Worker Secret に保存する。D1 の workspaces に対応する ID と表示名を登録する。
5. Google と GitHub でサインインするには、それぞれログイン専用の OAuth アプリを作成し、Access のログインプロバイダーに追加する。両方のコールバックに `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback` を使う。[Google の設定](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/) · [GitHub の設定](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/github/)
6. PUBLIC_SIGNUP=yes で公開登録を有効にする。本人確認済みのメールアドレスごとに個人のワークスペースを作成する。GITHUB_OWNER_ID または OWNER_EMAIL で指定する既存所有者は従来のワークスペースを使う。個人ワークスペースに既存所有者の GitHub App 資格情報は引き継がれない。
7. Secret は Worker の Secrets または wrangler secret put の対話入力を使う。プレビューと本番で設定ファイル、D1、Access アプリ、Drive の OAuth クライアントを分離する。

```sh
pnpm check
pnpm exec wrangler d1 migrations apply DB --local --config wrangler.preview.jsonc
pnpm exec wrangler deploy --dry-run --config wrangler.preview.jsonc
# 下記は対象と権限の確認後だけ実行
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.preview.jsonc
pnpm exec wrangler deploy --config wrangler.preview.jsonc
```

## Google・メール認証

Firebase Authentication の Spark プランで Google とメール／パスワードを有効にし、workers.dev の本番ホストを承認済みドメインへ追加する。Web アプリの FIREBASE_API_KEY、FIREBASE_APP_ID、FIREBASE_PROJECT_ID を Worker に設定する。Firebase の公開設定は認証画面に渡す。Worker は Firebase が署名した ID トークンを発行元・対象・有効期限・確認済みメールとともに検証してセッションを発行する。パスワードの保存と再設定は Firebase が管理する。

## 接続ごとの条件

連携用の設定はログインから独立している。Worker Secret の INTEGRATION_KEY は32バイトの乱数を base64url で表した値。D1 内の資格情報と Drive の転送セッションを暗号化する。鍵を失うと再接続が必要になるため、更新前に既存データと接続を保全する。

| 接続先 | 初回の登録 |
| --- | --- |
| GitHub | GitHub App を登録し、Setup URL を `<origin>/api/integrations/github/callback` に設定する。GITHUB_APP_SLUG、GITHUB_APP_ID、GITHUB_APP_PRIVATE_KEY、GITHUB_INSTALL_ACCOUNT を設定する。秘密鍵は PKCS#8 PEM を使う。利用するリポジトリだけを App に許可し、必要な読み取り権限を付与する。[GitHub App のインストールトークン](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) |
| Figma | OAuth アプリに `<origin>/api/integrations/figma/callback` を登録し、FIGMA_CLIENT_ID と FIGMA_CLIENT_SECRET を設定する。ファイルは file_content:read、プロジェクト候補は下記の構成で追加する。[Figma OAuth](https://developers.figma.com/docs/rest-api/oauth-apps/) |
| Cloudflare | [Cloudflare OAuth クライアント](https://developers.cloudflare.com/fundamentals/oauth/) に `<origin>/api/integrations/cloudflare/callback` を登録する。対象 Cloudflare アカウントの ID、クライアント ID、シークレットを CLOUDFLARE_OAUTH_ACCOUNT、CLOUDFLARE_OAUTH_CLIENT_ID、CLOUDFLARE_OAUTH_CLIENT_SECRET に設定する。所有者は「接続」で読み取り権限を認可する。 |
| Google Drive | 専用の OAuth アプリに `<origin>/api/integrations/drive/callback` を登録する。DRIVE_CLIENT_ID と DRIVE_CLIENT_SECRET を設定し、Google 側の Standard Tier を確認して DRIVE_TIER を standard に設定する。drive.file の同意後に専用フォルダを作成する。[Drive の権限](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) · [再開可能な転送](https://developers.google.com/workspace/drive/api/guides/manage-uploads) |

接続・再接続・解除は所有者が「設定 → 連携」で操作する。解除後、プロジェクト内の参照と Drive 上のファイルは保持される。Drive は前回と同じアカウントで再接続する。OAuth アプリ側で権限自体を取り消す場合は各サービスで管理する。

プロジェクトに複数のリポジトリ・Cloudflare サービス・Figma ファイルを登録できる。外部操作の許可対象を限定する場合は Worker の ALLOWED_TARGETS に github:所有者/リポジトリ、pages:プロジェクト名、worker:サービス名、figma:登録URL をカンマ区切りで指定する。外部書き込みは初期状態で無効。ALLOW_ACTIONS=yes の環境で十分な権限がある場合は、確認付き GitHub マージと Pages の再デプロイが利用できる。

## 復旧と未検証事項

Mac の日次世代保存はローカル専用。クラウド版では D1 Time Travel と手動 ZIP のほかに、独立した日次退避、自動世代管理、大規模データの移行・復元試験が残る。Time Travel で DB だけを戻しても Drive 側の欠損は直らない。復元時は新しい環境へ隔離し、古いカーソルと競合しないよう replica.generation を更新して、未送信分も別途保全する。テスト環境で実際のプラン、CPU 時間、API 権限、消費量、監査、復旧経路を確認するまで本番利用を前提としない。


### プロジェクトから連携する

「連携 → 連携先を追加」で接続済みサービスの候補を選ぶ。対象を登録しても共有範囲やサービス側の権限は変えない。公開アプリでは外部データの取得・対象選択はワークスペース所有者だけが行える。

- **GitHub**: 元のワークスペースで専用GitHub Appが構成済みなら、選択インストールしたリポジトリが候補になる。PR・Issue・ブランチ・コミットの読み取りには必要なRepository permissionsのみ与える。マージは別途明示的に外部操作を有効にした場合だけ。個人ワークスペース、およびApp未設定の構成では、既存のGITHUB_LOGIN_CLIENT_ID/SECRETとINTEGRATION_KEYで公開リポジトリの読取専用連携ができる。本人が「連携する」からGitHubを許可する。ログインだけでは連携しない。OAuthコールバックは既存の `/auth/github/callback`、認可要求はログインと別のstate・PKCE・workspaceに紐づく。アプリはprivateリポジトリと外部書き込みを許可しない。
- **Figma**: [Folders API](https://developers.figma.com/docs/rest-api/folders-endpoints/) の仕様上、チームIDは自動取得できない。公開OAuthはプロジェクト（folder）一覧の列挙不可。運営者が `FIGMA_PROJECT_IDS` に編集対象の数値IDを登録し、OAuthアプリに `folder_metadata:read` を許可する。Plotは利用者の権限で名前と件数を取得できたプロジェクトのみを候補にする。専用チームのprivate OAuthは `FIGMA_TEAM_IDS`（カンマ区切り）と `folders:read` を指定すると、そのチームで閲覧可能なプロジェクトを選べ、ファイルも確認できる。スコープを増やした後は既存の接続を再認可する。ファイル用の旧連携は保持する。
- **Google Drive**: Drive OAuthクライアント、Drive API、Standard Tierを設定して `drive.file` に同意する。Plotに個別に許可したファイルだけを一覧に表示。既存ファイルの初回選択は同じCloudプロジェクトでGoogle Picker APIを有効にし、許可済みJavaScriptオリジンに本番オリジンを登録する。公開可能なブラウザ用キーを本番オリジン/Picker APIに制限し `DRIVE_PICKER_API_KEY`、そのプロジェクト番号を `DRIVE_PROJECT_NUMBER` に設定する。サーバー側のrefresh/access tokenやclient_secretはクライアントに転送しない。ブラウザの短寿命認可はGoogleのPickerだけで使う。選択後、サーバーがworkspaceの接続でそのIDを再確認する。[Google Picker](https://developers.google.com/workspace/drive/picker/guides/overview)
- **Cloudflare**: 同意した対象アカウントのPagesプロジェクト・Workersを候補表示。読み取り連携を許可しても再デプロイ権限は増えない。

サービスの機密設定や外部アカウントの同意はリポジトリには含まない。設定に表示される「接続済み」は保存された接続を表し、アクセスの失効や外部サービスの障害は対象の読み込み時に区別して表示する。

### 連携ビューとメモ

- GitHub の一覧ではPRごとのチェック・レビューを取得せず、PRを開いたときにだけ取得する。マージ前の最新状態照合は維持する。
- Pages候補は先頭10件を直ちに表示し、次ページは利用者が要求したときに取得する。画面内の読み取り結果はアカウント別に最大60秒間メモリに保持する。
- FigmaのファイルURL直接連携では `file_content:read` でレイヤーツリーを取得し、選択したノードのみ画像として描画する。登録済みフォルダからファイルを開く場合は `folders:read` が必要。レイヤーは初期取得で深さ5・最大2500項目に制限し、7日間キャッシュする。画像URLは1日キャッシュし、Figmaのエクスポート先から読み取り専用で取得する。更新操作はFigmaのAPI利用枠を消費する。
- メモには標準、プレーン、リッチ、Markdown、ボードの形式を追加。既存のキャンバス項目は既存ボードとして維持し、新規ボードの要素は新しいボードに紐付ける。D1の既存JSON形式と同期処理を利用するため追加マイグレーションは不要。
