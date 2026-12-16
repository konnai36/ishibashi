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

## 本番アプリ v0.1（初期実装）

紹介サイトは従来どおり root index.html / compose.preview.yml。実際のアプリは app/ と compose.yml（本番）、compose.dev.yml（LAN試験用）に分離。

- [要件定義](docs/requirements.md)
- [OMVデプロイ・LINE設定・受入テスト](docs/deployment.md)
- [自動テスト](app/test/app.test.mjs)
- [GitHub Actions](.github/workflows/test.yml)

帰宅後は docs/deployment.md の手順1で開発モードを起動し、複数端末から試す。LINE本番設定前に動作確認可能。開発モードを外部公開しない。

本番コンテナは既定8895、開発は8896、紹介サイトは8894。各ポートは現地の空きを確認すること。

実装コードは登録済み。自動テスト実行結果・OMV実機・LINE実送信は確認後にリリース可否を判断する。
