import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { renderReport } from "../scripts/render-iac-report.mjs";

const finding = {
  pass: false,
  isSuppressed: false,
  severity: "High",
  title: "Restrict public API access",
  description: "Restrict the endpoint to approved networks.",
  policyId: "example-policy",
  resource: "aws_eks_cluster.lab",
  repoPath: "main.tf",
  line: 101,
};
const context = { repository: "example/lab", commit: "a".repeat(40) };

test("separates active failures from passed and suppressed checks, sorted by severity", () => {
  const markdown = renderReport({
    findings: [
      { ...finding, title: "Low failure", severity: "Low" },
      { ...finding, title: "Critical pass", severity: "Critical", pass: true },
      { ...finding, title: "Suppressed high", isSuppressed: true },
      { ...finding, title: "High failure" },
    ],
  }, context);
  assert.match(markdown, /\| 4 \| 2 \| 1 \| 1 \|/);
  assert.match(markdown, /\| Critical \| 0 \| 1 \| 0 \| 1 \|/);
  assert.match(markdown, /\| High \| 1 \| 0 \| 1 \| 2 \|/);
  const failures = markdown.split("## Failed checks (2)")[1].split("<details>")[0];
  assert.ok(failures.indexOf("High failure") < failures.indexOf("Low failure"));
  assert.doesNotMatch(failures, /Critical pass|Suppressed high/);
  assert.ok(markdown.includes(`/blob/${context.commit}/main.tf#L101`));
  assert.match(markdown, /<summary>Passed checks \(1\)<\/summary>/);
  assert.match(markdown, /<summary>Suppressed checks \(1\)<\/summary>/);
});

test("escapes scanner-supplied Markdown and HTML and avoids links outside the repository", () => {
  const markdown = renderReport({ findings: [{
    ...finding,
    title: "Check | [click](https://example.invalid) <script>",
    description: "First line\nSecond | line",
    repoPath: "../outside.tf",
  }] }, context);
  assert.match(markdown, /Check &#124; &#91;click&#93;/);
  assert.match(markdown, /&lt;script&gt;/);
  assert.match(markdown, /First line<br>Second &#124; line/);
  assert.doesNotMatch(markdown, /\/blob\/.*outside\.tf/);
  const specialPath = renderReport({ findings: [{ ...finding, repoPath: "a (copy).tf" }] }, context);
  assert.ok(specialPath.includes("/a%20%28copy%29.tf#L101"));
});

test("distinguishes no checks from no failed checks and rejects invalid finding status", () => {
  assert.match(renderReport({ findings: [] }), /No checks were reported/);
  assert.match(renderReport({ findings: [{ ...finding, pass: true }] }), /No active failed checks/);
  assert.throws(() => renderReport({}), /findings array/);
  assert.throws(() => renderReport({ findings: [{ ...finding, pass: "false" }] }), /invalid pass/);
  assert.match(renderReport({ findings: [{ ...finding, severity: "Unrated" }] }), /\| Unknown \| 1 \|/);
});

test("missing and malformed reports fail with an explicit summary rather than a clean result", () => {
  const directory = mkdtempSync(join(tmpdir(), "iac-summary-test-"));
  try {
    for (const [name, content] of [["missing", null], ["malformed", "{invalid"]]) {
      const report = join(directory, `${name}.json`);
      const summary = join(directory, `${name}.md`);
      if (content !== null) writeFileSync(report, content);
      const result = spawnSync(process.execPath, ["scripts/render-iac-report.mjs", report], {
        encoding: "utf8",
        env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
      });
      assert.equal(result.status, 1);
      assert.match(readFileSync(summary, "utf8"), /Report unavailable/);
      assert.match(result.stderr, /IaC summary failed/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
