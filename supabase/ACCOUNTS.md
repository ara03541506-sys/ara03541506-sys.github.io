# KutsuDoki：メールを使わないID・パスワードログイン

## 本番の構成

専用アプリURL： https://kutsudoki.celestialchinchilla16.chatgpt.site/running/shoe-lifespan.html

ブログのアプリ一覧と旧アプリの「ログイン」から専用URLへ移動します。
旧URLはゲスト記録を引き続き参照できます。別オリジンのブラウザ内記録は自動では移らず、
専用URLでログインして保存した記録を今後の端末間共有に使います。
同じSupabaseプロジェクトに、アカウント用SQLと2つのEdge Functionを配置します。

ブラウザ・APIの自動認証テストにはモックを使い、SQLは埋め込みPostgreSQLで実行しています。
本番URLからのAPI応答とアクセス制限も確認します。実際のID・パスワードによる登録・再ログイン・復旧は、利用者が画面から確認してください。

SitesのプロジェクトID：`appgprj_6b0da17832e4819181e3eb88085ead22`。
配置用チェックアウトは `dist/kutsudoki-site/`、その `.openai/hosting.json` のIDを再利用します。
専用リポジトリには生成済みの静的ファイルと配置設定のみを保存します。

利用者はIDとパスワードだけを入力します。IDは半角英数字・`_`・`-`の4〜32文字で、大文字小文字を区別しません。
パスワードは半角12〜64文字です。メールアドレス・電話番号・SMTP契約は不要です。
復旧コードを登録時に一度表示します。パスワードと復旧コードを両方失うと復旧できません。

## ローカル画面を開く

ブログと別のオリジン（スキーム・ホスト・ポートの組み合わせ）で使用します。
同じGitHub Pagesホストの別パスや別リポジトリでは分離できません。
ブログ本体の `_config.yml` ではログインを無効にしてあります。

```sh
python3 scripts/build-kutsudoki-app.py
python3 -m http.server 4002 --bind 127.0.0.1 --directory /tmp/kutsudoki-app
```

`http://127.0.0.1:4002/running/shoe-lifespan.html` を開きます。
バックエンド未設定の状態では、ログイン画面だけを確認できます。実際のID登録はまだできません。
ゲストの記録も、4000番など別オリジンのブラウザ内記録とは共有されません。

ビルドは一時ディレクトリでJekyllを実行し、アプリのHTML・JS・CSS・画像・専用ポリシーだけを許可リストでコピーします。
ブログの広告、解析、記事、外部フォントは含みません。出力先は空か、このスクリプトで以前作ったディレクトリに限ります。

## バックエンドを初めて導入するときの作業

最初は専用の開発用Supabaseプロジェクトを推奨します。既存の匿名統計スキーマも必要です。
開発プロジェクトを使う場合は、ビルド前に `_config.yml` の公開用URL・publishable keyをそのプロジェクトの値にします。
secret/service_role keyをHTMLや `_config.yml` に入れないでください。

1. SQL Editorで `supabase/sql/add-kutsudoki-accounts.sql` を実行します。既存の統計データは削除しません。
2. Authenticationの設定で、**一般公開の新規サインアップを無効**にします。アプリの登録はEdge Functionの管理APIから行います。
   メール送信を使わないため、メールの変更・パスワード変更などの通知メールも有効にしません。
   メール/passwordプロバイダー自体は有効にしておきます。Authの最低パスワード長は12に揃えます。
   Authが追加のパスワード強度ルールを要求する場合、そのルールに沿ったパスワードを使用します。
3. Edge Function secretsに次を登録します（値の例は `functions/.env.example`）。
   - `SHOE_STATS_PUBLISHABLE_KEY`：プロジェクトの公開用キー。
   - `SHOE_STATS_SECRET_KEY`：プロジェクトのsecret/service_roleキー。サーバー専用。
   - `KUTSUDOKI_RATE_LIMIT_SECRET`：32文字以上の無作為な秘密値。
   - `KUTSUDOKI_AUTH_ORIGINS`：`http://127.0.0.1:4002,http://localhost:4002`。本番時は専用アプリのHTTPSオリジンに変更します。
   - `KUTSUDOKI_BLOG_ORIGIN`：`https://ara03541506-sys.github.io`。
   - 既存の `ALLOWED_ORIGINS`：匿名統計API用。既存値に専用アプリのオリジンを追加します。
4. 対象プロジェクトを明示して `kutsudoki-account` を `--no-verify-jwt` でデプロイします。
   未ログインの登録・ログインも受けるため、ゲートウェイ側JWT検証を使わず、関数内で公開キーとOriginを確認します。
   個人記録の操作はさらにAuthによるJWT検証とDBのRLSを通します。公開キー自体は認証の代わりにはなりません。
5. 修正した `submit-shoe-lifespan` もデプロイします。所有者確認を候補一覧の変更前に行い、既存のモデル情報を投稿から上書きしない修正を含みます。
6. 登録→復旧コード保存→個人記録登録→ログアウト→別のシークレットウィンドウで再ログイン→編集→復旧を実際のAuthで確認します。
   別アカウント・未ログインから他人の記録を取得・変更できないことも確認します。

`supabase/config.jsonc` の関数設定も両方とも `verify_jwt: false` です。
CLIでプロジェクトを指定せずに本番へデプロイしないでください。

## 本番公開先が決まったら

専用のホスト名（例：専用静的ホスティングのサブドメイン）を使います。独自ドメインの購入は必須ではありません。
アプリと同じオリジンには、広告・外部解析を動かすページを置きません。

```sh
python3 scripts/build-kutsudoki-app.py --origin https://専用アプリのホスト名 --output /tmp/kutsudoki-production
```

その出力ディレクトリだけを公開します。スクリプト自体は公開・アップロードしません。
出力の `_headers` は対応ホスティング向けの設定です。非対応ホストでは同等のHTTPヘッダーを設定します。
`frame-ancestors 'none'`、`X-Frame-Options: DENY`、`nosniff`、`no-referrer` を適用し、HTML/JSは再検証するキャッシュ設定にします。
本番OriginをEdge Functionの許可リストに反映します。CSPの接続先はビルド時のSupabase URLです。
専用ポリシーは出力の `/running/privacypolicy.html` です。

## データとセキュリティの設計

- Auth内部では無作為な `UUID@accounts.kutsudoki.invalid` をメール形式の識別子として使用します。
  利用者の連絡先ではなく、送信・本人確認には使いません。パスワードのハッシュ化・照合はSupabase Authが行います。
- `kutsudoki_accounts`：ID対応表、認証バージョン、復旧コードのSHA-256。一般ユーザーから直接読み書きできません。
- `kutsudoki_records`：ログインした本人のシューズ記録。RLSで本人の行だけ読めます。
  保存・削除RPCはJWTの `auth.uid()` から所有者を決め、入力のユーザーIDを信用しません。
  バージョン競合を検出し、同一内容の保存リトライは重複作成しません。1アカウント最大1,000件です。
- `kutsudoki_rate_limits`：秘密鍵付きHMACで匿名化したID・接続元信号などの試行回数。
  IPヘッダーは偽装可能な補助信号として扱い、ID別制限と登録/復旧の全体上限（各50回/時）も設けています。
  大規模公開では信頼できるゲートウェイの制限やCAPTCHAなどを検討します。全体上限は攻撃時に正規登録も制限します。
- アクセストークンはメモリだけで扱います。更新用トークンは通常sessionStorage、保持を選んだ場合だけlocalStorageです。
  パスワード・復旧コード・クラウドの個人記録をブラウザストレージへキャッシュしません。
  シークレットモード終了後は再ログインが必要ですが、個人記録はSupabaseに残ります。
- 保存APIが成功してから画面の記録を更新します。失敗時は編集内容を残し、ゲスト記録へ誤って保存しません。
- ゲスト記録のクラウド取り込みは明示的な操作です。元データを残し、取り込みだけで匿名統計へ再投稿しません。
  以前の匿名投稿の識別子も個人記録に引き継ぎ、新しいブラウザから編集できます。
- 復旧コードは無作為な256bitの値です。短い予約ロックで二重使用を防ぎ、Auth更新と全体ログアウト後にコードを交換します。
  認証バージョンも交換し、古いアクセストークンは個人記録のAPI/RLSから拒否します。
  通常ログアウト時のアクセストークンはJWTの有効期限まで残る場合がありますが、ブラウザの資格情報は直ちに消去します。
- この制限は個人記録向けです。従来の公開匿名統計への投稿口は別で、メール等をシューズ名に書けば候補に公開されます。
  シューズ名に個人情報を書かないことをポリシーに記載しています。統計1件で距離が分かる現在の仕様も維持しています。

アカウント削除は現時点で管理者対応です。本人の確認後にAuthのユーザーを削除すると、個人記録と対応表は外部キーで連動削除されます。
提供済みの匿名統計は別データなので連動削除しません。パスワードや復旧コードを問い合わせに送らせないでください。

## 検証

Node.js 22以降で実行します。まずJekyllをビルドします。

```sh
bundle exec jekyll build
node tests/shoe-names.mjs
node tests/shoe-submission.mjs
node tests/kutsudoki-form.mjs
node tests/shoe-account-service.mjs
node tests/kutsudoki-account-api.mjs
```

SQLのテストはPGlite 0.6.1（テスト用PostgreSQL、アプリへの依存追加なし）を一時ディレクトリに取得して使います。

```sh
mkdir -p /tmp/kutsudoki-pglite
curl -fsSL https://registry.npmjs.org/@electric-sql/pglite/-/pglite-0.6.1.tgz -o /tmp/kutsudoki-pglite.tgz
tar -xzf /tmp/kutsudoki-pglite.tgz -C /tmp/kutsudoki-pglite
node tests/kutsudoki-accounts-sql.mjs
```

独立アプリを4002番で起動し、使い捨てプロファイルのChromeをCDPポート9227で起動すれば、
`python3 tests/kutsudoki-account-browser.py` でブラウザ操作も検証できます。
このブラウザテストは認証・統計APIをすべてモックに置き換え、本番へ送信しません。
SQLテストとモックテストの成功は、実際のSupabase Authへの接続確認を代替しません。
