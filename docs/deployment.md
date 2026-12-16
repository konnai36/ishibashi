# OMV デプロイ手順

2026-12-16 / v0.1 初期実装

## 0. 注意

既存の紹介サイト (index.html / compose.preview.yml) は別サービスとして残す。
本番・開発・紹介は別 Compose プロジェクト名で起動する。
OMV に直接接続していないため、実際のパス・空きポートは現地で確認する。
Docker の既存サービスやボリュームは削除しないこと。

## 1. OMVにSSHして確認

```sh
docker version
docker compose version
docker ps --format 'table {{.Names}}\t{{.Ports}}'
ss -lnt | grep -E ':(8894|8895|8896)\b' || true
```

任意の既存Dockerプロジェクト保存ディレクトリへ移動し、以下を実行（既に clone 済みならそのディレクトリで git pull --ff-only）。

```sh
git clone https://github.com/konnai36/ishibashi.git
cd ishibashi
cp .env.dev.example .env.dev
chmod 600 .env.dev
openssl rand -hex 24
vi .env.dev
```

.env.dev は BASE_URL=http://OMVのLAN IP:8896、DEV_BIND_ADDRESS=OMVのLAN IP、DEV_LOGIN_KEY=生成したランダムキー、INITIAL_ROOM_PASSWORD=テスト用招待パスワード を設定。LANテストのみ。127.0.0.1のままならSSHポートフォワードでアクセスできる。ポートを変更した場合はBASE_URLも合わせる。

```sh
docker compose --env-file .env.dev -p ishibashi-dev -f compose.dev.yml up -d --build
docker compose --env-file .env.dev -p ishibashi-dev -f compose.dev.yml ps
docker compose --env-file .env.dev -p ishibashi-dev -f compose.dev.yml logs --tail=80
```

ブラウザで BASE_URL/app/ を開く。開発モードを外部公開しない。
2台または別ブラウザプロファイルで alice / bob 等のテストID、共通の開発キーを使用。
admin というテストIDは開発環境でのみ管理者になる。
テスト用の架空名を使い、実在人物の情報を入力しない。

## 2. 自動テスト

Node.js 22.13以上（22系推奨）で次を実行する。外部ライブラリ不要。

```sh
cd app
npm test
cd ..
```

ホストにNodeがない場合（Dockerで実行、テストはメモリDBのみ）:

```sh
docker run --rm -v "$PWD/app:/work:ro" -w /work node:22-bookworm-slim npm test
```

## 3. LINE Developersの設定（本番）

- LINE Loginチャネル（Web）を作成。コールバックURLは https://ishibashi.okayu-llc.jp/auth/callback。
- 同一プロバイダー配下でLINE公式アカウントのMessaging APIを設定し、LINE Loginチャネルに公式アカウントをリンク。
- LINE LoginのチャネルID・チャネルシークレットと、Messaging APIのチャネルアクセストークン・チャネルシークレットは別物。
- 友だち追加URL（https://lin.ee/... など）、管理者自身のLINEユーザーIDを取得する。
- Webhook URL: https://ishibashi.okayu-llc.jp/webhook/line 。本番起動後にVerifyを行い、Webhookを有効化。友だち追加/ブロックイベントを署名検証して処理する。
- LINE Loginチャネルを必要な公開状態にする。LINE公式アカウントの送信上限・料金を確認。
- 実際の送信は友だち追加済みのウォッチャーに限る。送信APIの成功は配信到達を保証しない。

公式資料:
https://developers.line.biz/ja/docs/line-login/integrate-line-login/
https://developers.line.biz/ja/docs/line-login/link-a-bot/
https://developers.line.biz/ja/docs/messaging-api/getting-user-ids/
https://developers.line.biz/ja/docs/messaging-api/retrying-api-request/

## 4. 本番起動

```sh
cp .env.example .env
chmod 600 .env
vi .env
```

BASE_URLは公開HTTPSオリジン。INITIAL_ROOM_PASSWORDには合意した初期招待パスワードを手入力。
LINE_CHANNEL_ID、LINE_CHANNEL_SECRET、LINE_BOT_TOKEN、LINE_BOT_SECRET、LINE_FRIEND_URL、ADMIN_LINE_IDSを設定。
ADMIN_LINE_IDSはカンマ区切り。LINEの内部ユーザーIDを使用（表示名ではない）。
INITIAL_ROOM_PASSWORDは初回DB作成時のみ適用。以後は管理画面から変更する。

```sh
docker compose -p ishibashi-prod up -d --build
docker compose -p ishibashi-prod ps
docker compose -p ishibashi-prod logs --tail=80
curl -fsS http://127.0.0.1:8895/health
```

本番は既定でホストの127.0.0.1:8895へバインド。ホスト上でcloudflaredが動くならCloudflare Tunnelの公開ホスト名を HTTP http://127.0.0.1:8895 に向ける。
cloudflaredが別Dockerコンテナの場合、127.0.0.1はそのコンテナ自身を指すため使えない。既存の構成を確認して共有Dockerネットワークに接続するか、BIND_ADDRESSをOMVのLAN IPに設定し、Tunnelの接続先を http://OMVのLAN IP:8895 とする。ホスト/ファイアウォールでアクセス元を必要範囲に制限。
ルーターのポート開放は不要。公開アプリで開発モードを使わない。
公開ホストのLINE callbackとwebhookが到達できる必要がある。Cloudflare Accessを設定する場合、LINE webhookを妨げないようにする（署名検証あり）。

## 5. 受入テスト

- [ ] 2名のLINEログイン、初回招待認証、再入室時パスワード不要
- [ ] 非メンバーがAPI経由でも履歴を見られない
- [ ] 入室表示、90秒の期限切れ、30分以内の再入室通知抑制
- [ ] 4状態・補足コメント、他端末に反映、同じ値は再記録しない
- [ ] ウォッチON/OFF、友だち追加とブロック、本人に通知しない
- [ ] コメント投稿、本人削除、他人削除拒否、過去ログ
- [ ] 午前0時JSTリセット、停止中の日付変更後も起動時に追いつく
- [ ] 管理画面・利用停止・パスワード変更・送信エラー
- [ ] コンテナ再起動後にデータ保持
- [ ] iPhone/AndroidのLINE内ブラウザ、Safari/Chromeで実機確認
- [ ] 石橋本人の同意、メンバーへの公開範囲説明

## 6. 更新とバックアップ

```sh
git pull --ff-only
docker compose -p ishibashi-prod up -d --build
```

SQLiteを稼働中にコピーする場合はWALを無視した単純なcpを避ける。
以下はSQLiteオンラインバックアップの例（ホスト上の権限で保護された場所に保管）。

```sh
umask 077
docker compose -p ishibashi-prod exec -T app node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; const db=new DatabaseSync('/app/data/ishibashi.db'); db.exec(\"VACUUM INTO '/tmp/ishibashi-backup.db'\"); db.close();"
docker compose -p ishibashi-prod cp app:/tmp/ishibashi-backup.db "./ishibashi-backup-$(date +%Y%m%d-%H%M%S).db"
docker compose -p ishibashi-prod exec -T app rm -f /tmp/ishibashi-backup.db
```

同一プロジェクトを維持。docker compose down -v はデータを消すため使用しない。
個人情報削除要求には管理者が対応し、必要ならDB・バックアップを含む削除手順を別途実施する。画面上の削除は論理削除。

## 7. 制約

初期実装は単一コンテナ稼働を前提とする。LINE本番APIとOMV実機の確認は別途必須。
