#!/usr/bin/env node
// git の差分から「変更・新規作成されたプロダクトコードの行範囲」を求め、
// Stryker の --mutate にそのまま渡せる文字列を JSON で出力する。
//
// 使い方: node changed-ranges.mjs [--base <ref>]
//   --base を省略すると、デフォルトブランチとの merge-base を自動で探す。
//   デフォルトブランチ上にいる場合は未コミットの変更だけが対象になる。
//
// 終了コード: 0 = 成功（対象 0 件も含む） / 2 = git リポジトリではない / 1 = その他のエラー
import { execFileSync } from "node:child_process";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const CODE_EXT = /\.(?:[cm]?[jt]sx?|vue|svelte)$/;
const NOT_PRODUCT = [
  /\.d\.[cm]?ts$/,
  /\.(?:test|spec|stories|e2e|bench)\.[^./]+$/,
  /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|tests?|e2e|node_modules|dist|build|coverage|reports)\//,
  /(?:^|\/)[^/]+\.config\.[^./]+$/,
  // ドットで始まるファイル・ディレクトリ配下（.claude/ .github/ .storybook/ など）
  /(?:^|\/)\.[^/]+(?:\/|$)/,
];

function git(args) {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 512 * 1024 * 1024,
    }).replace(/\n$/, "");
  } catch {
    return null;
  }
}

function resolveBase(explicit) {
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!head) {
    return { ref: EMPTY_TREE, description: "コミットがまだ無いため全ファイルが対象" };
  }
  if (explicit) {
    if (!git(["rev-parse", "--verify", "--quiet", `${explicit}^{commit}`])) {
      throw new Error(`base に指定された ${explicit} が見つかりません`);
    }
    const mergeBase = git(["merge-base", explicit, "HEAD"]);
    return { ref: mergeBase ?? explicit, description: `${explicit} との差分 + 未コミットの変更` };
  }
  const originHead = git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const candidates = [originHead, "origin/main", "origin/master", "main", "master"].filter(Boolean);
  for (const candidate of candidates) {
    if (!git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`])) continue;
    const mergeBase = git(["merge-base", candidate, "HEAD"]);
    if (mergeBase && mergeBase !== head) {
      return { ref: mergeBase, description: `${candidate} との差分 + 未コミットの変更` };
    }
  }
  return { ref: head, description: "未コミットの変更のみ（HEAD との差分）" };
}

function isProductCode(path) {
  return CODE_EXT.test(path) && !NOT_PRODUCT.some((pattern) => pattern.test(path));
}

// --unified=0 の diff から「追加・変更された行範囲」をファイルごとに集める。
// ハンク本文の行数を数えて読み飛ばすことで、本文中の "+++ " 等をヘッダーと誤認しない。
function parseDiff(diff) {
  const files = new Map();
  let current = null;
  let isNew = false;
  let bodyLines = 0;
  for (const line of diff.split("\n")) {
    if (bodyLines > 0) {
      if (!line.startsWith("\\")) bodyLines--;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      current = null;
      isNew = false;
    } else if (line.startsWith("--- ")) {
      isNew = line.startsWith("--- /dev/null");
    } else if (line.startsWith("+++ ")) {
      const target = line.slice(4).replace(/\t$/, "");
      current = target === "/dev/null" ? null : target.replace(/^b\//, "");
      if (current) files.set(current, { status: isNew ? "added" : "modified", ranges: [] });
    } else if (line.startsWith("@@ ")) {
      const match = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!match) continue;
      const oldCount = match[1] === undefined ? 1 : Number(match[1]);
      const start = Number(match[2]);
      const newCount = match[3] === undefined ? 1 : Number(match[3]);
      bodyLines = oldCount + newCount;
      if (current && newCount > 0) files.get(current).ranges.push([start, start + newCount - 1]);
    }
  }
  return files;
}

function mergeRanges(ranges) {
  const merged = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function main() {
  const args = process.argv.slice(2);
  const baseIndex = args.indexOf("--base");
  const explicitBase = baseIndex >= 0 ? args[baseIndex + 1] : undefined;

  if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") {
    console.error("git リポジトリではないため差分を求められません。対象ファイルを明示してください。");
    process.exit(2);
  }

  const base = resolveBase(explicitBase);
  const diff = git([
    "diff", "--unified=0", "--no-color", "--no-ext-diff", "--relative",
    "-M", "--diff-filter=AMR", base.ref, "--",
  ]);
  if (diff === null) throw new Error("git diff に失敗しました");

  const changed = parseDiff(diff);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]) ?? "";
  for (const path of untracked.split("\n").filter(Boolean)) {
    changed.set(path, { status: "added", ranges: [] });
  }

  const files = [];
  const skipped = [];
  for (const [path, info] of [...changed].sort(([a], [b]) => a.localeCompare(b))) {
    if (!isProductCode(path)) {
      skipped.push(path);
    } else if (info.status === "added") {
      files.push({ path, status: "added", ranges: null });
    } else if (info.ranges.length > 0) {
      files.push({ path, status: "modified", ranges: mergeRanges(info.ranges) });
    }
  }

  const mutate = files
    .flatMap((file) =>
      file.ranges ? file.ranges.map(([start, end]) => `${file.path}:${start}-${end}`) : [file.path],
    )
    .join(",");

  console.log(JSON.stringify({ base: base.description, files, skipped, mutate }, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
