#!/usr/bin/env node
// Claude Code の PreToolUse フック（Bash 用）。
// git commit の前に、ミューテーションテストが「いまの変更に対して」実行済みかを確認し、
// 未実行なら終了コード 2 でコミットをブロックして、mutation-test スキルの実行を促す。
//
// 実行済みの判定: Stryker のレポート（reports/mutation/mutation.json）が、
// 変更されたプロダクトコードとテストファイルのどれよりも新しいこと。
//
// 終了コード: 0 = 何もしない（コミットを通す） / 2 = ブロック
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPORT = "reports/mutation/mutation.json";
const TEST_FILE = /(?:\.(?:test|spec)\.[^./]+$)|(?:(?:^|\/)(?:__tests__|tests?)\/)/;
// git のグローバルオプション（-c x=y、-C path など）を挟んだ `git commit` に一致させる。
// `git log --grep commit` のような、commit がサブコマンドではないものには一致しない。
const GIT_COMMIT = /(?:^|[\s;&|(`])git(?:\s+-\S+(?:\s+[^\s-]\S*)?)*\s+commit(?:\s|$)/;

function block(reason) {
  console.error(
    [
      "コミットをブロックしました: " + reason,
      "mutation-test スキルを実行し、完了してからもう一度コミットしてください。",
    ].join("\n"),
  );
  process.exit(2);
}

function main() {
  const input = JSON.parse(readFileSync(0, "utf8") || "{}");
  const command = input.tool_input?.command ?? "";
  if (!GIT_COMMIT.test(command)) return;

  const projectDir = resolve(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());
  const hookDir = dirname(fileURLToPath(import.meta.url));
  const changedRanges = join(hookDir, "..", "skills", "mutation-test", "scripts", "changed-ranges.mjs");
  if (!existsSync(changedRanges)) {
    console.error(`changed-ranges.mjs が見つからないため、確認をスキップしました: ${changedRanges}`);
    return;
  }

  let changed;
  try {
    changed = JSON.parse(
      execFileSync("node", [changedRanges], { cwd: projectDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
    );
  } catch (error) {
    // 差分を求められない（git リポジトリではない等）ときは、コミットを止めない。
    console.error(`差分を求められなかったため、確認をスキップしました: ${error.message}`);
    return;
  }

  // ミューテーションテストの対象になるプロダクトコードの変更が無ければ、何も求めない。
  if (!changed.mutate) return;

  const reportPath = join(projectDir, REPORT);
  if (!existsSync(reportPath)) {
    block("プロダクトコードに変更がありますが、ミューテーションテストがまだ実行されていません。");
  }
  const reportTime = statSync(reportPath).mtimeMs;

  const watched = [
    ...changed.files.map((file) => file.path),
    ...changed.skipped.filter((path) => TEST_FILE.test(path)),
  ];
  const newer = watched.filter((path) => {
    const absolute = join(projectDir, path);
    return existsSync(absolute) && statSync(absolute).mtimeMs > reportTime;
  });
  if (newer.length > 0) {
    block(
      `前回のミューテーションテストのあとに変更されたファイルがあります（${newer.slice(0, 5).join(", ")}${newer.length > 5 ? " ほか" : ""}）。`,
    );
  }
}

try {
  main();
} catch (error) {
  // フック自体の不具合でコミットできなくなるのを避けるため、想定外のエラーでは止めない。
  console.error(`require-mutation-test: ${error.message}`);
  process.exit(0);
}
