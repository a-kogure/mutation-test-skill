#!/usr/bin/env node
// Stryker の JSON レポート（mutation-testing-report-schema）を読み、
// スコアと「検知できなかったミュータント（Survived / NoCoverage）」を短いテキストで出力する。
//
// 使い方: node summarize-report.mjs [reports/mutation/mutation.json]
import { readFileSync } from "node:fs";

const MAX_SNIPPET = 160;
const MAX_TESTS = 5;

function truncate(text) {
  const oneLine = text.replace(/\s*\n\s*/g, " ⏎ ");
  return oneLine.length > MAX_SNIPPET ? `${oneLine.slice(0, MAX_SNIPPET)}…` : oneLine;
}

// location は行・列とも 1 始まり。end は排他的。
function originalText(sourceLines, { start, end }) {
  const lines = sourceLines.slice(start.line - 1, end.line);
  if (lines.length === 0) return "";
  lines[lines.length - 1] = lines.at(-1).slice(0, end.column - 1);
  lines[0] = lines[0].slice(start.column - 1);
  return lines.join("\n");
}

function collectTestNames(report) {
  const names = new Map();
  for (const file of Object.values(report.testFiles ?? {})) {
    for (const test of file.tests ?? []) names.set(test.id, test.name);
  }
  return names;
}

function main() {
  const reportPath = process.argv[2] ?? "reports/mutation/mutation.json";
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const testNames = collectTestNames(report);

  const counts = {};
  const sections = [];
  for (const [path, file] of Object.entries(report.files ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const sourceLines = (file.source ?? "").split("\n");
    const undetected = [];
    for (const mutant of file.mutants ?? []) {
      counts[mutant.status] = (counts[mutant.status] ?? 0) + 1;
      if (mutant.status === "Survived" || mutant.status === "NoCoverage") undetected.push(mutant);
    }
    if (undetected.length === 0) continue;
    undetected.sort(
      (a, b) =>
        a.location.start.line - b.location.start.line ||
        a.location.start.column - b.location.start.column,
    );

    const lines = [`## ${path}`];
    for (const mutant of undetected) {
      const { start } = mutant.location;
      const covering = (mutant.coveredBy ?? []).map((id) => testNames.get(id) ?? id);
      const shown = covering.slice(0, MAX_TESTS).map((name) => `"${name}"`).join(", ");
      const rest = covering.length > MAX_TESTS ? ` ほか ${covering.length - MAX_TESTS} 件` : "";
      lines.push(
        `- [id ${mutant.id}] L${start.line}:${start.column} ${mutant.mutatorName} — ${mutant.status}`,
        `    行:        ${truncate((sourceLines[start.line - 1] ?? "").trim())}`,
        `    元のコード: ${truncate(originalText(sourceLines, mutant.location))}`,
        `    変異後:    ${truncate(mutant.replacement ?? "(不明)")}`,
        `    通過テスト: ${covering.length > 0 ? shown + rest : "なし（この箇所を実行するテストが無い）"}`,
      );
    }
    sections.push(lines.join("\n"));
  }

  const count = (status) => counts[status] ?? 0;
  const detected = count("Killed") + count("Timeout");
  const undetectedTotal = count("Survived") + count("NoCoverage");
  const valid = detected + undetectedTotal;
  const score = valid === 0 ? "n/a" : `${((detected / valid) * 100).toFixed(2)}%`;
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

  console.log(`# ミューテーションテスト結果`);
  console.log(`スコア: ${score}（検知 ${detected} / 有効 ${valid}、全ミュータント ${total}）`);
  console.log(
    `内訳: ${Object.entries(counts).map(([status, n]) => `${status} ${n}`).join(", ") || "ミュータントなし"}`,
  );
  console.log("");
  if (sections.length === 0) {
    console.log("検知できなかったミュータントはありません。");
  } else {
    console.log(`# 検知できなかったミュータント（${undetectedTotal} 件）`);
    console.log(sections.join("\n\n"));
  }
}

try {
  main();
} catch (error) {
  console.error(`レポートを読めませんでした: ${error.message}`);
  process.exit(1);
}
