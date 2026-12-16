# ishibashi
いしばし

合同会社おかゆの企画紹介・操作デモ。2026-12-16時点で本番アプリは未実装。

## 紹介サイト

`index.html` は単独で動作するHTMLです。ダウンロードしてブラウザで開くか、OMV上で以下の方法で配信してください。デモはブラウザ内だけで動作し、LINEログイン・送信・永続化は行いません。

## OMVでのプレビュー

空きポートを確認した上で実行します。

```sh
git clone https://github.com/konnai36/ishibashi.git
cd ishibashi
docker compose -f compose.preview.yml up -d
```

既定ポートは8894。変更例:

```sh
ISHIBASHI_PREVIEW_PORT=8895 docker compose -f compose.preview.yml up -d
```

LAN上で `http://<OMVのIP>:8894` を開きます。外部共有時は既存Cloudflare Tunnelの公開ホスト名を設定し、メンバー限定にしたい場合はCloudflare Access等を別途設定してください。noindexはアクセス制御ではありません。

## 本番計画

OMV Docker / Node.js / SQLite / LINE Login / LINE Messaging API。紹介サイトは本番とは別の静的デモです。認証情報・招待パスワード・実際のメンバー情報は公開リポジトリに置きません。
