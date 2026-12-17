import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const severities = ["Critical", "High", "Medium", "Low", "Info", "Unknown"];

function escapeText(value) {
  const entities = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "|": "&#124;",
    "`": "&#96;", "[": "&#91;", "]": "&#93;", "*": "&#42;",
    "_": "&#95;", "~": "&#126;", "\\": "&#92;",
  };
  return String(value ?? "Not provided")
    .replace(/[&<>|`[\]*_~\\]/g, (character) => entities[character])
    .replace(/\r\n|\r|\n/g, "<br>");
}

function severityOf(finding) {
  const value = finding.severity.trim().toLowerCase();
  return severities.find((severity) => severity.toLowerCase() === value) ?? "Unknown";
}

function locationOf(finding, repositoryUrl, commit) {
  const file = finding.repoPath || finding.filePath || finding.fileName;
  if (!file) return "Not provided";
  const line = Number.isInteger(finding.line) && finding.line > 0 ? finding.line : null;
  const label = escapeText(`${file}${line ? `:${line}` : ""}`);
  const segments = file.replace(/^\.\//, "").split("/");
  if (!repositoryUrl || !commit || file.startsWith("/") || file.includes("\\") || segments.includes("..")) {
    return label;
  }
  const path = segments.map((segment) => encodeURIComponent(segment)
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
  return `[${label}](${repositoryUrl}/blob/${commit}/${path}${line ? `#L${line}` : ""})`;
}

function findingsTable(findings, repositoryUrl, commit) {
  return [
    "| # | Severity | Check / policy | Resource | File : line | Description |",
    "| ---: | --- | --- | --- | --- | --- |",
    ...findings.map((finding, index) => {
      const policy = finding.policyId || finding.ruleId;
      const check = `${escapeText(finding.title)}${policy ? `<br>${escapeText(policy)}` : ""}`;
      return `| ${index + 1} | ${escapeText(finding.severity)} | ${check} | ${escapeText(finding.resource)} | ${locationOf(finding, repositoryUrl, commit)} | ${escapeText(finding.description)} |`;
    }),
  ].join("\n");
}

export function renderReport(report, context = {}) {
  if (!report || !Array.isArray(report.findings)) {
    throw new Error("Expected a FortiCNAPP report with a findings array.");
  }
  for (const [index, finding] of report.findings.entries()) {
    if (!finding || typeof finding.pass !== "boolean" ||
        typeof finding.severity !== "string" || !finding.severity.trim() ||
        (finding.isSuppressed !== undefined && typeof finding.isSuppressed !== "boolean")) {
      throw new Error(`Finding ${index + 1} has an invalid pass, severity, or suppression status.`);
    }
    for (const field of ["title", "description", "resource", "policyId", "ruleId", "repoPath", "filePath", "fileName"]) {
      if (finding[field] != null && typeof finding[field] !== "string") {
        throw new Error(`Finding ${index + 1} has an invalid ${field} field.`);
      }
    }
  }

  const repository = context.repository ?? report.gitRepoName;
  const commit = context.commit ?? report.gitCommit;
  const serverUrl = context.serverUrl ?? "https://github.com";
  if (repository && !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error("Invalid GitHub repository name.");
  }
  if (commit && !/^[a-f0-9]{7,40}$/i.test(commit)) {
    throw new Error("Invalid Git commit.");
  }
  const server = new URL(serverUrl);
  if (server.protocol !== "https:" || server.username || server.password) {
    throw new Error("The GitHub server must be an HTTPS URL without credentials.");
  }
  const repositoryUrl = repository ? `${server.origin}/${repository}` : null;
  const failed = report.findings.filter((finding) => !finding.pass && !finding.isSuppressed).sort((a, b) =>
    severities.indexOf(severityOf(a)) - severities.indexOf(severityOf(b)) ||
    (a.filePath ?? "").localeCompare(b.filePath ?? "") ||
    (a.line ?? 0) - (b.line ?? 0));
  const lines = [
    "# FortiCNAPP IaC scan report",
    "",
    "> Reporting only: findings do not block this pipeline. A green workflow is not a clean security assessment.",
    "",
    "| Scan context | Value |",
    "| --- | --- |",
    `| Repository | ${escapeText(repository)} |`,
    `| Commit | ${repositoryUrl && commit ? `[${commit.slice(0, 7)}](${repositoryUrl}/commit/${commit})` : escapeText(commit)} |`,
    `| Branch | ${escapeText(report.gitBranch)} |`,
    `| Completed (UTC) | ${escapeText(report.completedAt)} |`,
    "",
    "## Overview",
    "",
    `**Active failed findings: ${failed.length}**`,
    ...(failed.length ? [
      "",
      "## Severity breakdown",
      "",
      "| Severity | Failed findings |",
      "| --- | ---: |",
      ...severities.filter((severity) => failed.some((finding) => severityOf(finding) === severity))
        .map((severity) => `| ${severity} | ${failed.filter((finding) => severityOf(finding) === severity).length} |`),
    ] : []),
    "",
    `## Failed checks (${failed.length})`,
    "",
    failed.length ? findingsTable(failed, repositoryUrl, commit) :
      (report.findings.length ? "No active failed checks were reported." : "**No checks were reported. This is not evidence that the code is secure.**"),
  ];

  lines.push("", "---",
    "Full scanner output: download **results-push** from this workflow run's **Artifacts** section.",
    "Only failed, unsuppressed checks are shown. Severity counts include these findings only.",
    "");
  const markdown = lines.join("\n");
  if (Buffer.byteLength(markdown, "utf8") > 1_000_000) {
    throw new Error("The report exceeds GitHub's job-summary size limit. Download the full results-push artifact.");
  }
  return markdown;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  try {
    if (!summaryPath) throw new Error("GITHUB_STEP_SUMMARY is required.");
    if (!process.argv[2]) throw new Error("Provide the path to the FortiCNAPP IaC JSON report.");
    const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
    const markdown = renderReport(report, {
      repository: process.env.GITHUB_REPOSITORY,
      commit: process.env.GITHUB_SHA,
      serverUrl: process.env.GITHUB_SERVER_URL,
    });
    appendFileSync(summaryPath, markdown);
    console.log("Published the FortiCNAPP IaC report to the GitHub Actions summary.");
  } catch (error) {
    const message = error instanceof SyntaxError ? "The IaC report is not valid JSON." : error.message;
    if (summaryPath) {
      appendFileSync(summaryPath, `# FortiCNAPP IaC scan report\n\n**Report unavailable.** ${escapeText(message)}\n\nCheck the scan job logs. This must not be interpreted as a clean scan.\n`);
    }
    console.error(`IaC summary failed: ${message}`);
    process.exitCode = 1;
  }
}
