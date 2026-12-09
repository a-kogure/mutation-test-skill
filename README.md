# mutation-test-skill

Claude Code に、差分に対するミューテーションテスト（[Stryker](https://stryker-mutator.io/)）を実行させ、検知できなかったミュータントを潰すテストを追加させるための設定一式です。個人の検証結果として公開しています。

## 入っているもの

| ファイル | 役割 |
|----------|------|
| `.claude/skills/mutation-test/SKILL.md` | スキル本体。実行 → 結果の確認 → テストの追加 → 再実行の手順 |
| `.claude/skills/mutation-test/scripts/changed-ranges.mjs` | git の差分から、Stryker の `--mutate` に渡す対象範囲を求める |
| `.claude/skills/mutation-test/scripts/summarize-report.mjs` | Stryker の JSON レポートから、スコアと検知できなかったミュータントだけを抜き出す |
| `.claude/agents/mutation-runner.md` | Stryker の実行とレポートの解析だけを行うサブエージェント |
| `.claude/hooks/require-mutation-test.mjs` | `git commit` の前に、いまの変更に対してミューテーションテストが実行済みかを確認するフック |
| `.claude/settings.json` | 上のフックを登録する設定 |
| `.claude/rules/testing.md` | テストを書くときの方針 |

## 使い方

1. 対象のプロジェクトに Stryker を導入し、`npx stryker run` が動く状態にします。
2. このリポジトリの `.claude/` を、対象のプロジェクトのルートにコピーします。すでに `.claude/settings.json` がある場合は上書きせず、`hooks` の定義を手で統合してください。
3. Claude Code で `/mutation-test` を実行するか、「ミューテーションテストをして」と依頼します。

対象は、デフォルトブランチとの差分と未コミットの変更（新規ファイルを含む）です。レポートは `reports/mutation/mutation.json` に出力されます。HTML レポートは出力されません。

## 注意事項

- **コミットがブロックされます。** フックを有効にすると、プロダクトコードに変更があり、かつその変更よりあとにミューテーションテストを実行していない場合、Claude Code からの `git commit` が止まります。不要なら `.claude/settings.json` の `hooks` を外してください。
- **動作を確認した環境は限られています。** Node.js 22、Stryker 10、Vitest 5 の TypeScript プロジェクトでのみ確認しています。ほかのテストランナーや構成では未確認です。
- **実行には時間とトークンを使います。** 差分が大きいと Stryker の実行時間が長くなり、サブエージェントの呼び出しも増えます。

## 免責事項

このリポジトリは個人の検証結果を共有するもので、現状のまま（AS IS）提供します。動作の保証やサポートはありません。利用によって生じたいかなる損害についても、作者は責任を負いません。導入する前に、各ファイルの内容を確認してください。

## ライセンス

[MIT License](./LICENSE)
