import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import agyBackend from "../plugins/cross-review/skills/cross-review/scripts/backends/agy.mjs";
import claudeBackend from "../plugins/cross-review/skills/cross-review/scripts/backends/claude.mjs";
import codexBackend from "../plugins/cross-review/skills/cross-review/scripts/backends/codex.mjs";
import { HOST_ENVIRONMENT, configReport, keepDecisions, onHostModel, parseDecisions, readConfig, researchConfig } from "../plugins/cross-review/skills/cross-review/scripts/runtime.mjs";

for (const name of [...HOST_ENVIRONMENT, "CROSS_REVIEW_DEPTH", "CROSS_REVIEW_AGY_AUTH"]) delete process.env[name];

const TEST_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REVIEW = path.resolve(TEST_ROOT, "../plugins/cross-review/skills/cross-review/scripts/cross-review.mjs");
const RESEARCH = path.resolve(TEST_ROOT, "../plugins/cross-review/skills/cross-research/scripts/cross-research.mjs");
const FAKES = Object.fromEntries(["codex", "claude", "agy"].map((name) => [name, path.resolve(TEST_ROOT, `fixtures/fake-${name}.mjs`)]));
const REVIEWERS = { codex: codexBackend, claude: claudeBackend, agy: agyBackend };
const ASTRA = { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh", speed: "ultrafast" };
const SOL = { agent: "codex", model: "gpt-6.2-sol", effort: "max", speed: "regular" };
const FABLE = { agent: "claude", model: "claude-fable-5-2", effort: "xhigh" };
const OPUS = { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" };
const NEON = { agent: "agy", model: "gemini-4-neon-xhigh" };

const SCRATCH = [];
function scratchDir(prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  SCRATCH.push(directory);
  return directory;
}
// Every run reads .cross-review.json from the home directory last, so the
// person running the tests must not choose their agents.
const HOME = scratchDir("cross-review-config-home-");
process.env.HOME = HOME;
test.before(() => {
  for (const fake of Object.values(FAKES)) fs.chmodSync(fake, 0o755);
});
test.after(() => {
  for (const directory of SCRATCH) fs.rmSync(directory, { recursive: true, force: true });
});

function command(binary, args, options = {}) {
  const result = spawnSync(binary, args, { cwd: options.cwd, env: options.env ?? process.env, encoding: "utf8", timeout: 120_000 });
  if (!options.allowFailure && result.status !== 0) throw new Error(`${binary} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result;
}

function createRepo(parent = scratchDir("cross-review-config-")) {
  const repo = path.join(parent, "repo");
  command("git", ["init", "-b", "main", repo]);
  command("git", ["-C", repo, "config", "user.email", "test@example.com"]);
  command("git", ["-C", repo, "config", "user.name", "Cross Review Test"]);
  fs.writeFileSync(path.join(repo, "example.txt"), "first\n", "utf8");
  command("git", ["-C", repo, "add", "example.txt"]);
  command("git", ["-C", repo, "commit", "-m", "initial"]);
  fs.writeFileSync(path.join(repo, "example.txt"), "changed\n", "utf8");
  return repo;
}

function writeConfig(directory, value) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, ".cross-review.json"), typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function calls(logPath) {
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).map(JSON.parse);
}

function environment(logDirectory, extra = {}) {
  return {
    ...process.env,
    CODEX_REVIEW_CODEX_BIN: FAKES.codex,
    CLAUDE_REVIEW_CLAUDE_BIN: FAKES.claude,
    CROSS_REVIEW_AGY_BIN: FAKES.agy,
    CROSS_REVIEW_AGY_AUTH: "login",
    FAKE_CODEX_LOG: path.join(logDirectory, "codex.jsonl"),
    FAKE_CLAUDE_LOG: path.join(logDirectory, "claude.jsonl"),
    FAKE_AGY_LOG: path.join(logDirectory, "agy.jsonl"),
    ...extra
  };
}

function review(repo, args, env) {
  return command(process.execPath, [REVIEW, "--dir", repo, ...args], { cwd: repo, env, allowFailure: true });
}

// The reviewer comes first on the command line.
function reviewWith(reviewer, repo, args, env) {
  return command(process.execPath, [REVIEW, reviewer, "--dir", repo, ...args], { cwd: repo, env, allowFailure: true });
}

const jobIds = (text) => [...text.matchAll(/review job: (review-[a-z0-9]+-[0-9a-f]{6})/g)].map((match) => match[1]);

test("the nearest file that sets a list wins, and the home directory comes last", () => {
  const top = scratchDir("cross-review-config-tree-");
  const repo = path.join(top, "work", "repo");
  const nested = path.join(repo, "packages", "app");
  fs.mkdirSync(nested, { recursive: true });
  const home = scratchDir("cross-review-config-elsewhere-");
  writeConfig(home, { review: [NEON], research: [SOL] });
  writeConfig(path.join(top, "work"), { review: [ASTRA] });
  writeConfig(repo, { research: [FABLE] });

  const found = readConfig(nested, REVIEWERS, home);
  assert.equal(found.review.file, path.join(top, "work", ".cross-review.json"));
  assert.deepEqual(found.review.entries, [{ ...ASTRA }]);
  assert.equal(found.research.file, path.join(repo, ".cross-review.json"));
  assert.deepEqual(found.research.entries, [{ ...FABLE, speed: null }]);

  // Outside the tree, only the home directory's file applies.
  const outside = readConfig(scratchDir("cross-review-config-outside-"), REVIEWERS, home);
  assert.equal(outside.review.file, path.join(home, ".cross-review.json"));
  assert.equal(outside.research.entries[0].model, "gpt-6.2-sol");
});

test("each skill reads only as far as its own list, so the other's mistake cannot fail it", () => {
  const home = scratchDir("cross-review-config-broken-home-");
  writeConfig(home, { research: [{ agent: "codex", speed: "warp" }] });
  const repo = scratchDir("cross-review-config-own-list-");
  writeConfig(repo, { review: [ASTRA] });
  assert.equal(readConfig(repo, REVIEWERS, home, ["review"]).review.entries[0].model, "gpt-6.2-astra");
  assert.throws(() => readConfig(repo, REVIEWERS, home, ["research"]), /Codex has no speed warp/);

  // A list a nearer file overrides is not checked either.
  writeConfig(home, { review: [{ agent: "claude", speed: "fast" }], research: [SOL] });
  assert.equal(readConfig(repo, REVIEWERS, home, ["research"]).research.entries[0].model, "gpt-6.2-sol");
  assert.equal(readConfig(repo, REVIEWERS, home).review.entries[0].model, "gpt-6.2-astra");
});

test("an empty list stops the search, so a repository can turn off a default above it", () => {
  const home = scratchDir("cross-review-config-home-default-");
  writeConfig(home, { review: [ASTRA], research: [SOL] });
  const repo = scratchDir("cross-review-config-empty-");
  writeConfig(repo, { review: [] });
  const found = readConfig(repo, REVIEWERS, home);
  assert.deepEqual(found.review.entries, []);
  assert.equal(found.research.file, path.join(home, ".cross-review.json"));
  // Research that follows an empty review list uses the default researchers, and config says so.
  writeConfig(home, { review: [] });
  assert.match(configReport(repo, REVIEWERS, home), /^Research: no file sets it, so research uses the review list, which is empty: a request that names no agent uses the default\.$/m);
});

test("a file that cannot be used fails, naming the file and the entry", () => {
  const cases = [
    ["{ \"review\": [", /could not be read as JSON/],
    [[], /must hold an object/],
    [{ reviews: [] }, /has "reviews"; it holds only "review" and "research"/],
    [{ review: { agent: "codex" } }, /"review" must be a list of agents/],
    [{ review: ["codex"] }, /review\[0\] must be an object/],
    [{ review: [{ agent: "codx" }] }, /review\[0\] needs "agent": one of codex, claude, agy; did you mean codex\?/],
    [{ review: [{ agent: ["codex"] }] }, /review\[0\] needs "agent": one of codex, claude, agy\./],
    [{ review: [{ agent: "codex", efort: "max" }] }, /review\[0\] has "efort"; an entry holds only agent, model, effort, speed/],
    [{ review: [{ agent: "codex", model: "gpt 6" }] }, /"gpt 6" is not a model name/],
    [{ review: [{ agent: "codex", model: "../escape" }] }, /"\.\.\/escape" is not a model name/],
    [{ review: [{ agent: "claude", effort: "ultra" }] }, /Claude has no effort ultra/],
    [{ review: [{ agent: "claude", speed: "fast" }] }, /Claude has no speed setting/],
    [{ research: [{ agent: "codex", speed: "warp" }] }, /research\[0\]: Codex has no speed warp; use regular, fast, ultrafast/],
    [{ review: [{ agent: "codex", model: "gpt-6.2-sol" }, { agent: "codex", model: "gpt-6.2-sol", effort: "high" }] }, /lists codex gpt-6\.2-sol twice under "review"/],
    [{ review: [{ agent: "codex" }, { agent: "codex" }] }, /lists codex with its default model twice/]
  ];
  for (const [value, message] of cases) {
    const directory = scratchDir("cross-review-config-bad-");
    writeConfig(directory, value);
    assert.throws(() => readConfig(directory, REVIEWERS, directory), (error) => message.test(error.message) && error.message.includes(path.join(directory, ".cross-review.json")), JSON.stringify(value));
  }
  // Research seats may repeat a model, since each is a seat of its own in one thread.
  const repeated = scratchDir("cross-review-config-seats-");
  writeConfig(repeated, { research: [SOL, SOL] });
  assert.equal(readConfig(repeated, REVIEWERS, repeated).research.entries.length, 2);
});

test("config shows each list, the file it came from, and whether Git keeps the file to you", () => {
  const repo = createRepo();
  writeConfig(repo, { review: [ASTRA, NEON] });
  const untracked = configReport(repo, REVIEWERS, HOME);
  assert.match(untracked, /^Review, from .*\.cross-review\.json:\n {2}codex --model gpt-6\.2-astra --effort xhigh --speed ultrafast\n {2}agy --model gemini-4-neon-xhigh$/m);
  assert.match(untracked, /^Research: no file sets it, so research uses the review list\.$/m);
  assert.match(untracked, /is untracked and not ignored, so a review of the working tree includes it/);

  fs.appendFileSync(path.join(repo, ".git", "info", "exclude"), ".cross-review.json\n", "utf8");
  assert.match(configReport(repo, REVIEWERS, HOME), /is ignored by Git, so it stays yours/);

  command("git", ["-C", repo, "add", "-f", ".cross-review.json"]);
  assert.match(configReport(repo, REVIEWERS, HOME), /is tracked, so everyone who clones the repository uses it/);

  for (const entry of [REVIEW, RESEARCH]) {
    const shown = command(process.execPath, [entry, "config", "--dir", repo], { cwd: repo });
    assert.match(shown.stdout, /codex --model gpt-6\.2-astra --effort xhigh --speed ultrafast/);
  }
  assert.match(review(repo, ["config", "extra"], process.env).stderr, /config does not accept review focus text/);
});

test("a review that names no reviewer runs each listed one in a conversation of its own", async () => {
  const repo = createRepo();
  writeConfig(repo, { review: [ASTRA, SOL, FABLE, NEON] });
  fs.appendFileSync(path.join(repo, ".git", "info", "exclude"), ".cross-review.json\n", "utf8");
  const logDirectory = scratchDir("cross-review-config-logs-");
  // Claude Code as the host: listing Claude is choosing a fresh Claude conversation.
  const env = environment(logDirectory, { CLAUDECODE: "1" });

  const started = review(repo, ["working", "--", "check the change"], env);
  assert.equal(started.status, 0, started.stderr || started.stdout);
  assert.match(started.stdout, /^Reviewers from .*\.cross-review\.json:$/m);
  for (const line of ["== codex --model gpt-6.2-astra --effort xhigh --speed ultrafast", "== codex --model gpt-6.2-sol --effort max --speed regular", "== claude --model claude-fable-5-2 --effort xhigh", "== agy --model gemini-4-neon-xhigh"]) {
    assert.ok(started.stdout.includes(line), `missing ${line}`);
  }
  const ids = jobIds(started.stdout);
  assert.equal(ids.length, 4);

  // A job ID finds its reviewer and model without either being named.
  const findings = [];
  for (const id of ids) {
    const result = review(repo, ["result", id, "--wait"], env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Status: completed$/m);
    findings.push(result.stdout.match(/F-[0-9a-f]{6}/)[0]);
  }
  const [astraFinding, , , neonFinding] = findings;
  const codex = calls(path.join(logDirectory, "codex.jsonl"));
  const tiers = codex.map((call) => call.args.filter((argument) => /^(service_tier|model_reasoning_effort)=/.test(argument)));
  assert.deepEqual(codex.map((call) => call.model).sort(), ["gpt-6.2-astra", "gpt-6.2-sol"]);
  assert.deepEqual(tiers[codex.findIndex((call) => call.model === "gpt-6.2-astra")], ['model_reasoning_effort="xhigh"', 'service_tier="ultrafast"']);
  assert.deepEqual(tiers[codex.findIndex((call) => call.model === "gpt-6.2-sol")], ['model_reasoning_effort="max"', 'service_tier="default"']);
  const [claude] = calls(path.join(logDirectory, "claude.jsonl"));
  assert.equal(claude.args[claude.args.indexOf("--model") + 1], "claude-fable-5-2");
  assert.equal(claude.args[claude.args.indexOf("--effort") + 1], "xhigh");
  assert.equal(calls(path.join(logDirectory, "agy.jsonl"))[0].model, "gemini-4-neon-xhigh");
  const models = path.join(repo, "tmp", "codex_reviews", "models");
  assert.deepEqual(fs.readdirSync(models).sort(), ["gpt-6.2-astra", "gpt-6.2-sol"]);

  // Each ledger picks its own ids, so a decision on an id two reviewers hold starts nothing.
  const solStore = path.join(repo, "tmp", "codex_reviews", "models", "gpt-6.2-sol");
  const solSession = path.join(solStore, fs.readdirSync(solStore).find((name) => /^\d{3}-/.test(name)), "session.json");
  const original = fs.readFileSync(solSession, "utf8");
  const shared = JSON.parse(original);
  shared.ledger.findings = Object.fromEntries(Object.values(shared.ledger.findings).map((finding) => [astraFinding, { ...finding, id: astraFinding }]));
  fs.writeFileSync(solSession, JSON.stringify(shared), "utf8");
  const ambiguous = review(repo, ["again", "--", `defer ${astraFinding}`], env);
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.stderr, new RegExp(`codex --model gpt-6\\.2-astra .* and codex --model gpt-6\\.2-sol .* each have a finding ${astraFinding}, so nothing was started`));
  fs.writeFileSync(solSession, original, "utf8");

  // Decisions are divided only from the text after --, which then holds the whole focus.
  for (const line of [
    ["again", `reject ${astraFinding}: intentional`, "--", "also check"],
    [`reject ${astraFinding}: intentional`],
    ["new", `reject ${astraFinding}: intentional`],
    ["again", "check the parser", "--", "reject F-ffffff: intentional"],
    ["again", "defer", "--", astraFinding],
    ["again", `${astraFinding}:`, "--", "reject"]
  ]) {
    const misplaced = review(repo, line, env);
    assert.equal(misplaced.status, 1, line.join(" "));
    assert.match(misplaced.stderr, /Put the decisions, and the rest of the focus with them, after --/);
  }
  // A new session has no findings to decide on.
  const fresh = review(repo, ["new", "--", `defer ${astraFinding}`], env);
  assert.equal(fresh.status, 1);
  assert.match(fresh.stderr, /A new session has no findings yet, so new takes no decisions/);
  assert.equal(calls(path.join(logDirectory, "codex.jsonl")).length, 2);
  // A decision on a finding no listed reviewer holds starts nothing.
  const unknown = review(repo, ["again", "--", "reject F-ffffff: not a finding"], env);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /No reviewer listed in .* has an active session on main with F-ffffff, so nothing was started\./);
  assert.equal(calls(path.join(logDirectory, "codex.jsonl")).length, 2);

  // again carries each reviewer on in its own conversation, with the decisions on its own findings.
  const feedback = `look again\nreject ${astraFinding}: intentional\naccept ${neonFinding}`;
  const again = review(repo, ["again", "--", feedback], env);
  assert.equal(again.status, 0, again.stderr || again.stdout);
  assert.equal(jobIds(again.stdout).length, 4);
  for (const id of jobIds(again.stdout)) assert.equal(review(repo, ["result", id, "--wait"], env).status, 0);
  const resumed = calls(path.join(logDirectory, "codex.jsonl")).slice(2);
  for (const call of resumed) {
    assert.equal(call.resumed, true);
    assert.equal(call.args[2], codex.find((first) => first.model === call.model).conversationId);
    assert.match(call.input, /look again/);
    assert.equal(call.input.includes(`accept ${neonFinding}`), false);
  }
  assert.ok(resumed.find((call) => call.model === "gpt-6.2-astra").input.includes(`reject ${astraFinding}: intentional`));
  assert.equal(resumed.find((call) => call.model === "gpt-6.2-sol").input.includes(astraFinding), false);
  const neonInput = calls(path.join(logDirectory, "agy.jsonl")).at(-1).input;
  assert.ok(neonInput.includes(`accept ${neonFinding}`));
  assert.equal(neonInput.includes(`reject ${astraFinding}`), false);
  const ledger = (store) => {
    const directory = path.join(repo, "tmp", store);
    const [task] = fs.readdirSync(directory).filter((name) => /^\d{3}-/.test(name));
    return JSON.parse(fs.readFileSync(path.join(directory, task, "session.json"), "utf8")).ledger.findings;
  };
  assert.equal(ledger("codex_reviews/models/gpt-6.2-astra")[astraFinding].disposition, "rejected");
  assert.equal(ledger("agy_reviews/models/gemini-4-neon-xhigh")[neonFinding].disposition, "accepted");
});

test("a review across the list refuses settings meant for one reviewer, and reports one that cannot run", () => {
  const repo = createRepo();
  writeConfig(repo, { review: [ASTRA, NEON] });
  const logDirectory = scratchDir("cross-review-config-logs-");
  const refused = review(repo, ["working", "--model", "gpt-6.2-sol"], environment(logDirectory));
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--model applies to one reviewer, and this line names none/);

  // Without the opt-in, agy refuses and the other reviewer still starts.
  const partial = review(repo, ["working"], environment(logDirectory, { CROSS_REVIEW_AGY_AUTH: "" }));
  assert.equal(partial.status, 1);
  assert.equal(jobIds(partial.stdout).length, 1);
  assert.match(partial.stdout, /== agy --model gemini-4-neon-xhigh\nCross Review error: .*CROSS_REVIEW_AGY_AUTH=login/);
  assert.match(review(repo, ["result", "review-0000000-abcdef"], environment(logDirectory)).stderr, /No review job review-0000000-abcdef in /);
});

test("a review that names no reviewer skips the listed one on the host's model", () => {
  const repo = createRepo();
  writeConfig(repo, { review: [FABLE, OPUS, ASTRA] });
  fs.appendFileSync(path.join(repo, ".git", "info", "exclude"), ".cross-review.json\n", "utf8");
  const logDirectory = scratchDir("cross-review-config-logs-");
  const env = environment(logDirectory, { CLAUDECODE: "1" });
  const claudeModels = () => calls(path.join(logDirectory, "claude.jsonl")).map((call) => call.args[call.args.indexOf("--model") + 1]);

  // Case and a bracketed variant, as of Claude Code's 1M-context models, still name the same model.
  const started = review(repo, ["--host-model", "Claude-Opus-5-5[1m]", "working"], env);
  assert.equal(started.status, 0, started.stderr || started.stdout);
  assert.ok(started.stdout.includes("== claude --model claude-opus-5-5 --effort xhigh\nSkipped, since the agent running this review uses this model."), started.stdout);
  const ids = jobIds(started.stdout);
  assert.equal(ids.length, 2);
  // The host model before a job ID is read as the option's value, so the ID still finds its reviewer.
  for (const id of ids) assert.equal(review(repo, ["result", "--host-model", "claude-opus-5-5", id, "--wait"], env).status, 0);
  assert.deepEqual(claudeModels(), ["claude-fable-5-2"]);
  assert.deepEqual(calls(path.join(logDirectory, "codex.jsonl")).map((call) => call.model), ["gpt-6.2-astra"]);

  // A decision on a finding the skipped reviewer holds starts nothing.
  const opus = reviewWith("claude", repo, ["--model", "claude-opus-5-5", "--allow-self", "working", "--wait"], env);
  assert.equal(opus.status, 0, opus.stderr);
  const opusFinding = opus.stdout.match(/F-[0-9a-f]{6}/)[0];
  const held = review(repo, ["--host-model", "claude-opus-5-5", "again", "--", `reject ${opusFinding}: intentional`], env);
  assert.equal(held.status, 1);
  assert.match(held.stderr, new RegExp(`claude --model claude-opus-5-5 --effort xhigh has the finding ${opusFinding}, but it runs the --host-model, so this line skips it and nothing was started\\. Name that reviewer, with its --model and --allow-self, to decide on it\\.`));
  assert.equal(claudeModels().length, 2);

  // A reset still reaches every listed reviewer.
  const reset = review(repo, ["--host-model", "claude-opus-5-5", "reset"], env);
  assert.equal(reset.status, 0, reset.stderr);
  assert.match(reset.stdout, /== claude --model claude-opus-5-5 --effort xhigh\nReset active \S+ review session for main\./);

  // When every listed reviewer is on the host's model, none starts.
  const lone = createRepo();
  writeConfig(lone, { review: [OPUS] });
  const refused = review(lone, ["--host-model", "claude-opus-5-5", "working"], env);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Every reviewer .*\.cross-review\.json lists runs claude-opus-5-5, the model of the agent running this, so none was started\. Name a reviewer, with --allow-self for the agent running this, to run one anyway\./);
  assert.match(review(lone, ["--host-model", "../opus", "working"], env).stderr, /--host-model \.\.\/opus is not a model name/);
  assert.equal(claudeModels().length, 2);

  // agy names its Claude models with their effort, so an agy host on Opus skips the Claude Opus entry too.
  const fromAgy = review(lone, ["--host-model", "claude-opus-5-5-high", "working"], { ...env, ANTIGRAVITY_AGENT: "1" });
  assert.equal(fromAgy.status, 1);
  assert.match(fromAgy.stderr, /Every reviewer .* lists runs claude-opus-5-5-high, the model of the agent running this, so none was started\. Name a reviewer to run one anyway\./);
  assert.equal(claudeModels().length, 2);

  // With no host the environment reveals, the name given still matches the same name listed.
  writeConfig(lone, { review: [NEON] });
  const unknownHost = { ...env };
  delete unknownHost.CLAUDECODE;
  const exact = review(lone, ["--host-model", "gemini-4-neon-xhigh", "working"], unknownHost);
  assert.equal(exact.status, 1);
  assert.match(exact.stderr, /Every reviewer .* lists runs gemini-4-neon-xhigh, the model of the agent running this, so none was started\. Name a reviewer to run one anyway\./);
  assert.deepEqual(calls(path.join(logDirectory, "agy.jsonl")), []);
});

test("an entry is on the host's model only when both name that model, at any effort", () => {
  assert.equal(onHostModel(OPUS, "claude-opus-5-5", REVIEWERS, "claude"), true);
  assert.equal(onHostModel({ ...OPUS, model: "claude-opus-5-5[1m]" }, "CLAUDE-OPUS-5-5", REVIEWERS, "claude"), true);
  assert.equal(onHostModel(OPUS, "claude-opus-5", REVIEWERS, "claude"), false);
  assert.equal(onHostModel(OPUS, null, REVIEWERS, "claude"), false);
  // An entry without a model runs the agent's own default, which could be any model.
  assert.equal(onHostModel({ agent: "claude", model: null }, "claude-opus-5-5", REVIEWERS, "claude"), false);
  // agy's model names end in their effort, so one model at two efforts matches...
  assert.equal(onHostModel(NEON, "gemini-4-neon-high", REVIEWERS, "agy"), true);
  assert.equal(onHostModel(NEON, "gemini-4-neon", REVIEWERS, "agy"), true);
  assert.equal(onHostModel(NEON, "gemini-4-argon-xhigh", REVIEWERS, "agy"), false);
  // ...whichever side agy names, since it also serves other companies' models.
  assert.equal(onHostModel(OPUS, "claude-opus-5-5-high", REVIEWERS, "agy"), true);
  assert.equal(onHostModel({ agent: "agy", model: "claude-opus-5-5-high" }, "claude-opus-5-5", REVIEWERS, "claude"), true);
  // Elsewhere a final word is part of the name.
  assert.equal(onHostModel({ agent: "codex", model: "gpt-6.2-high" }, "gpt-6.2", REVIEWERS, "codex"), false);
  assert.equal(onHostModel(OPUS, "claude-opus-5-5-high", REVIEWERS, "claude"), false);
  // Identical names always match, and a host the environment does not reveal is read by the entry's rules.
  assert.equal(onHostModel({ agent: "codex", model: "gemini-4-neon-xhigh" }, "gemini-4-neon-xhigh", REVIEWERS, "agy"), true);
  for (const hostModel of ["gemini-4-neon-xhigh", "GEMINI-4-NEON-XHIGH[1m]", "gemini-4-neon-high"]) {
    assert.equal(onHostModel(NEON, hostModel, REVIEWERS, null), true, hostModel);
  }
  assert.equal(onHostModel(OPUS, "claude-opus-5-5", REVIEWERS, null), true);
  assert.equal(onHostModel(OPUS, "claude-opus-5-5-high", REVIEWERS, null), false);
});

test("research checks a bare --model or --speed against what the file lists before skipping", () => {
  const repo = createRepo();
  const logDirectory = scratchDir("cross-review-config-logs-");
  const research = (env, args) => command(process.execPath, [RESEARCH, "--dir", repo, ...args], { cwd: repo, env, allowFailure: true });
  // From agy on Neon, skipping the agy seat would otherwise leave Claude alone to take a Gemini model.
  writeConfig(repo, { research: [NEON, FABLE] });
  const bare = research(environment(logDirectory, { ANTIGRAVITY_AGENT: "1" }), ["research", "--host-model", "gemini-4-neon-high", "--model", "gemini-4-neon-xhigh", "--", "Which runners shard?"]);
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /With more than one kind of researcher, say which one a model is for, as in --model agy=gemini-4-neon-xhigh\./);
  // From Codex on Sol, a bare --speed has no seat left to set, and the error says why.
  writeConfig(repo, { research: [SOL, FABLE] });
  const speed = research(environment(logDirectory, { CODEX_THREAD_ID: "host-thread" }), ["research", "--host-model", "gpt-6.2-sol", "--speed", "fast", "--", "Which runners shard?"]);
  assert.equal(speed.status, 1);
  assert.match(speed.stderr, /No researcher in this round has a speed setting, since the seats from the file that have one would run the --host-model and were skipped, so --speed fast has nothing to set\./);
  assert.deepEqual([...calls(path.join(logDirectory, "claude.jsonl")), ...calls(path.join(logDirectory, "codex.jsonl")), ...calls(path.join(logDirectory, "agy.jsonl"))], []);
});

test("research takes the nearest research list, or else the review list", () => {
  const home = scratchDir("cross-review-config-research-home-");
  const repo = scratchDir("cross-review-config-research-repo-");
  writeConfig(repo, { review: [ASTRA] });
  // A research list further up wins over a nearer review list.
  writeConfig(home, { research: [SOL] });
  assert.deepEqual(researchConfig(repo, REVIEWERS, home), { file: path.join(home, ".cross-review.json"), entries: [{ ...SOL }], list: "research" });
  // With no research list anywhere, the nearest review list serves.
  writeConfig(home, { review: [NEON] });
  assert.deepEqual(researchConfig(repo, REVIEWERS, home), { file: path.join(repo, ".cross-review.json"), entries: [{ ...ASTRA }], list: "review" });
  // An empty research list is set, so research uses the default researchers.
  writeConfig(repo, { review: [ASTRA], research: [] });
  assert.deepEqual(researchConfig(repo, REVIEWERS, home).entries, []);
  assert.equal(researchConfig(scratchDir("cross-review-config-none-"), REVIEWERS, scratchDir("cross-review-config-none-home-")), null);
});

test("research without a research list seats the reviewers, except the one on the host's model", () => {
  const repo = createRepo();
  writeConfig(repo, { review: [SOL, FABLE] });
  const logDirectory = scratchDir("cross-review-config-logs-");
  const env = environment(logDirectory, { CLAUDECODE: "1" });
  const research = (args) => command(process.execPath, [RESEARCH, "--dir", repo, ...args], { cwd: repo, env, allowFailure: true });
  const started = research(["research", "--host-model", "claude-fable-5-2", "--wait", "--", "Which test runners shard?"]);
  assert.equal(started.status, 0, started.stderr || started.stdout);
  assert.match(started.stdout, /^Seats from: .*\.cross-review\.json, its review list$/m);
  assert.match(started.stdout, /^Skipped claude --model claude-fable-5-2 --effort xhigh, since the agent running this uses that model and does its own research\.$/m);
  assert.deepEqual(calls(path.join(logDirectory, "codex.jsonl")).map((call) => call.model), ["gpt-6.2-sol"]);
  assert.deepEqual(calls(path.join(logDirectory, "claude.jsonl")), []);

  // A seat is skipped by the model it would run, so --model can move it off the host's model...
  const moved = research(["research", "--host-model", "claude-fable-5-2", "--model", "claude=claude-opus-5-5", "--wait", "--", "A second question?"]);
  assert.equal(moved.status, 0, moved.stderr || moved.stdout);
  assert.doesNotMatch(moved.stdout, /^Skipped/m);
  assert.deepEqual(calls(path.join(logDirectory, "claude.jsonl")).map((call) => call.args[call.args.indexOf("--model") + 1]), ["claude-opus-5-5"]);
  // ...or onto it, and an override for a kind whose every seat was skipped starts nothing.
  const onto = research(["research", "--host-model", "claude-opus-5-5", "--model", "claude=claude-opus-5-5", "--", "A third question?"]);
  assert.equal(onto.status, 1);
  assert.match(onto.stderr, /--model claude=claude-opus-5-5 is for claude, whose seats from the file would run the --host-model, so they were skipped and nothing was started\. Name researchers with --with to seat one anyway\./);
  assert.equal(calls(path.join(logDirectory, "claude.jsonl")).length, 1);

  writeConfig(repo, { review: [FABLE] });
  const refused = research(["research", "--host-model", "claude-fable-5-2", "--", "Another question?"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Every agent .*\.cross-review\.json lists for review would run claude-fable-5-2, the model of the agent running this, which does its own research, so no round was started\. Name researchers with --with\./);
  assert.match(research(["status", "--host-model", "bad model"]).stderr, /--host-model bad model is not a model name/);
});

test("an empty review list leaves the default reviewer in charge", () => {
  const repo = createRepo();
  writeConfig(path.dirname(repo), { review: [ASTRA, SOL] });
  writeConfig(repo, { review: [] });
  const logDirectory = scratchDir("cross-review-config-logs-");
  // From Claude Code the only other default reviewer is Codex, at its default model.
  const result = review(repo, ["working", "--wait"], environment(logDirectory, { CLAUDECODE: "1" }));
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /Reviewers from/);
  assert.equal(calls(path.join(logDirectory, "codex.jsonl"))[0].model, "codex-default");
});

test("research without --with seats the listed researchers with their settings", () => {
  const repo = createRepo();
  writeConfig(repo, { research: [SOL, { agent: "codex", model: "gpt-6.2-astra", speed: "fast" }, FABLE] });
  const logDirectory = scratchDir("cross-review-config-logs-");
  const env = environment(logDirectory);
  const started = command(process.execPath, [RESEARCH, "--dir", repo, "research", "--wait", "--", "Which test runners shard?"], { cwd: repo, env, allowFailure: true });
  assert.equal(started.status, 0, started.stderr || started.stdout);
  assert.match(started.stdout, /^Seats from: .*\.cross-review\.json$/m);
  assert.match(started.stdout, /^Codex, effort max, speed regular, full.*model gpt-6\.2-sol$/m);
  assert.match(started.stdout, /^Codex, effort max, speed fast, full.*model gpt-6\.2-astra$/m);
  // Seats run at once, so their calls arrive in either order.
  const codex = calls(path.join(logDirectory, "codex.jsonl"));
  const byModel = Object.fromEntries(codex.map((call) => [call.model, call]));
  assert.deepEqual(Object.keys(byModel).sort(), ["gpt-6.2-astra", "gpt-6.2-sol"]);
  assert.ok(byModel["gpt-6.2-sol"].args.includes('service_tier="default"'));
  assert.ok(byModel["gpt-6.2-astra"].args.includes('service_tier="priority"'));
  const [claude] = calls(path.join(logDirectory, "claude.jsonl"));
  assert.equal(claude.args[claude.args.indexOf("--model") + 1], "claude-fable-5-2");

  // What the command line names wins over the file.
  const named = command(process.execPath, [RESEARCH, "--dir", repo, "research", "--with", "claude", "--wait", "--", "Another question?"], { cwd: repo, env, allowFailure: true });
  assert.equal(named.status, 0, named.stderr);
  assert.doesNotMatch(named.stdout, /Seats from/);
  const overridden = command(process.execPath, [RESEARCH, "--dir", repo, "research", "--speed", "ultrafast", "--wait", "--", "A third?"], { cwd: repo, env, allowFailure: true });
  assert.equal(overridden.status, 0, overridden.stderr);
  assert.equal(calls(path.join(logDirectory, "codex.jsonl")).slice(2).filter((call) => call.args.includes('service_tier="ultrafast"')).length, 2);
});

test("models whose names differ only in punctuation or case keep separate conversations", () => {
  const repo = createRepo();
  const logDirectory = scratchDir("cross-review-config-logs-");
  const env = environment(logDirectory);
  for (const model of ["team/model", "team-model", "Team-Model"]) {
    const result = reviewWith("codex", repo, ["--model", model, "working", "--wait"], env);
    assert.equal(result.status, 0, result.stderr);
  }
  const [first, second, third] = calls(path.join(logDirectory, "codex.jsonl"));
  assert.equal(new Set([first, second, third].map((call) => call.conversationId)).size, 3);
  assert.ok(![second, third].some((call) => call.resumed));
  const lanes = fs.readdirSync(path.join(repo, "tmp", "codex_reviews", "models")).sort();
  assert.equal(lanes.length, 3);
  assert.ok(lanes.includes("team-model"));
  assert.ok(lanes.every((lane) => /^[a-z0-9][a-z0-9._-]*$/.test(lane)));
});

test("a model's directory that is a link is left alone", () => {
  const repo = createRepo();
  const env = environment(scratchDir("cross-review-config-logs-"));
  const elsewhere = scratchDir("cross-review-config-elsewhere-");
  const models = path.join(repo, "tmp", "codex_reviews", "models");
  fs.mkdirSync(models, { recursive: true });
  fs.symlinkSync(elsewhere, path.join(models, "linked"));
  const refused = reviewWith("codex", repo, ["--model", "linked", "working", "--wait"], env);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /models\/linked is not a real directory, so the runtime leaves it alone/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);

  // Nor is a models directory that is itself a link, or a file in its place.
  for (const replace of [() => fs.symlinkSync(elsewhere, models), () => fs.writeFileSync(models, "", "utf8")]) {
    fs.rmSync(models, { recursive: true, force: true });
    replace();
    assert.match(reviewWith("codex", repo, ["--model", "other", "working", "--wait"], env).stderr, /models is not a real directory/);
    assert.match(reviewWith("codex", repo, ["status"], env).stderr, /No Codex review jobs found for this repository/);
  }
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test("a session resumed by its ID keeps the model it began with", () => {
  const repo = createRepo();
  command("git", ["-C", repo, "commit", "-am", "change"]);
  const env = environment(scratchDir("cross-review-config-logs-"));
  const first = reviewWith("codex", repo, ["--model", "model-one", "commit", "HEAD", "--wait"], env);
  assert.equal(first.status, 0, first.stderr);
  const session = first.stdout.match(/^Session ID: (\S+)$/m)[1];
  const before = command("git", ["-C", repo, "rev-parse", "HEAD"]).stdout.trim();
  fs.writeFileSync(path.join(repo, "example.txt"), "again\n", "utf8");
  command("git", ["-C", repo, "commit", "-am", "more"]);
  const range = `${before}..HEAD`;
  const other = reviewWith("codex", repo, ["--model", "model-two", "--resume-session", session, "range", range, "--wait"], env);
  assert.notEqual(other.status, 0);
  assert.match(other.stderr, /belongs to model-one, so it cannot resume with model-two/);
  const resumed = reviewWith("codex", repo, ["--resume-session", session, "range", range, "--wait"], env);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(resumed.stdout, /^Model: model-one/m);
  assert.match(resumed.stdout, /^Session: resumed$/m);
});

// A reason without a colon runs up to the next decision, so it may gain or
// lose the period that ended it; the runtime's check allows that and no more.
const comparable = (list) => list.map((decision) => ({ ...decision, text: decision.text.replace(/[.\s]+$/, "") }));

test("dividing decisions keeps each one's reason and the boundary before the next", () => {
  const text = [
    "accept F-111111: fixed; defer F-222222. reject F-333333",
    "reject F-111111 and F-222222 because intentional. accept F-333333: agreed",
    "accept F-111111 because ok. defer F-222222. reject F-333333",
    "accept F-111111 because fixed.",
    "defer F-222222.",
    "accept F-111111 because fixed. defer F-222222.",
    "accept F-111111. defer F-222222. Check the retry."
  ].join("\n");
  const owners = [["F-111111", "F-333333"], ["F-222222"]];
  const decisions = parseDecisions(text);
  for (const owned of owners) {
    const kept = keepDecisions(text, (id) => owned.includes(id));
    assert.deepEqual(comparable(parseDecisions(kept)), comparable(decisions.filter((decision) => owned.includes(decision.id))), kept);
  }
  assert.equal(keepDecisions(text, () => true), text);
  // Free text keeps its own punctuation; a reason without a colon runs on to the next decision, so it ends a line here.
  assert.equal(keepDecisions("Looks good. reject F-111111: noise\nThanks.", () => false), "Looks good.\nThanks.");
});

// mulberry32, so a failure names the seed that reproduces it.
function generator(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("decisions written in any of the grammar's forms divide between reviewers as written", () => {
  const random = generator(1);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const ids = ["F-111111", "F-222222", "F-333333", "F-444444"];
  const decision = () => `${pick(["reject", "accept", "defer", "reopen"])} ${random() < 0.2 ? `${pick(ids)} and ${pick(ids)}` : pick(ids)}${pick(["", ": fixed", ": it is intentional", " because noise", " because v1.2 changed", ", agreed"])}`;
  const sentence = () => pick(["Check the retry", "Looks good", "Please look again", "Thanks"]);
  for (let run = 0; run < 3000; run += 1) {
    const parts = Array.from({ length: 1 + Math.floor(random() * 4) }, () => (random() < 0.25 ? sentence() : decision()));
    const text = run % 2
      ? parts.map((part) => `${random() < 0.3 ? "- " : ""}${part}${random() < 0.3 ? "." : ""}`).join("\n")
      : parts.map((part, index) => `${part}${index < parts.length - 1 ? pick([". ", "; ", "\n", ".\n"]) : pick(["", "."])}`).join("");
    const owner = new Map(ids.map((id) => [id, random() < 0.5]));
    for (const side of [true, false]) {
      const kept = keepDecisions(text, (id) => owner.get(id) === side);
      const expected = parseDecisions(text).filter((entry) => owner.get(entry.id) === side);
      assert.deepEqual(comparable(parseDecisions(kept)), comparable(expected), `run ${run}: ${JSON.stringify(text)} became ${JSON.stringify(kept)}`);
    }
  }
});
