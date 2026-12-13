/**
 * actionCtxDbGuard — the 2026-12-13 production login outage, made impossible
 * to repeat silently.
 *
 * THE OUTAGE: the portal-isolation round (db51c8bf) taught verifyLogin to
 * resolve ALL matching user records and called findUserMatches(ctx, ...)
 * DIRECTLY on the ACTION context. Convex actions have NO ctx.db — it is
 * undefined — so findUserMatches' `ctx.db.query("users")` threw
 *   "Uncaught TypeError: Cannot read properties of undefined (reading 'query')"
 * and EVERY login in production failed (web modal + APK). Unit tests stayed
 * green because they assert on source text and mock ctx WITH a db property —
 * the runtime difference was invisible.
 *
 * TWO GUARDS (static, the repo's established pattern — see userResolution,
 * portalIsolation, proceedingsWriters):
 *   1. DIRECT: no `ctx.db` reference inside any `= action({...})` block in
 *      convex/*.ts (comments stripped). Actions must use ctx.runQuery /
 *      ctx.runMutation / ctx.runAction / ctx.scheduler.
 *   2. INDIRECT (the exact outage shape): findUserMatches — a helper that
 *      reads ctx.db — may only be CALLED from database contexts (query /
 *      mutation / internalQuery / internalMutation) or from its own
 *      definition, never from an action; and verifyLogin must resolve its
 *      records through the findUserMatchesForAuth internalQuery.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";

const repoRoot = join(__dirname, "..", "..");
const convexDir = join(repoRoot, "convex");

/** Every .ts file under convex/ except generated code and type-only stubs. */
function convexSourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith("_generated")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".ts")) out.push(p);
    }
  };
  walk(convexDir);
  return out;
}

/** Strip line + block comments so commented-out ctx.db never trips the guard. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

interface ActionBlock {
  file: string;      // path relative to repo root
  line: number;      // 1-based line of the `= action({` match
  name: string;      // exported function name (best effort)
  code: string;      // the balanced `{ ... }` body of action({...})
}

/** Extract every `= action({...})` block with a balanced-brace scan. */
function extractActionBlocks(file: string, srcRaw: string): ActionBlock[] {
  const src = stripComments(srcRaw);
  const blocks: ActionBlock[] = [];
  const re = /=\s*action\s*\(\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const open = m.index + m[0].length - 1; // index of the '{'
    let depth = 0;
    let j = open;
    while (j < src.length) {
      const c = src[j];
      if (c === "{") depth += 1;
      else if (c === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
      j += 1;
    }
    const body = src.slice(open, j + 1);
    const line = src.slice(0, m.index).split("\n").length;
    // head ends exactly AT the '=', so the name is the identifier at its tail.
    const head = src.slice(0, m.index);
    const nameMatch = head.match(/([A-Za-z_$][\w$]*)\s*$/);
    blocks.push({
      file: file.split(sep).join("/"),
      line,
      name: nameMatch ? nameMatch[1] : "<anonymous>",
      code: body,
    });
  }
  return blocks;
}


describe("GUARD 1 — no ctx.db inside any Convex action (actions have no ctx.db)", () => {
  it("every action block in convex/*.ts is free of ctx.db references", () => {
    const offenders: string[] = [];
    let actionCount = 0;
    for (const file of convexSourceFiles()) {
      const src = readFileSync(file, "utf-8");
      for (const block of extractActionBlocks(file, src)) {
        actionCount += 1;
        if (/\bctx\.db\b/.test(block.code)) {
          offenders.push(`${block.file}:${block.line} (${block.name})`);
        }
      }
    }
    // Sanity: the scanner must actually be finding actions (regression in
    // the scanner itself would silently empty this suite).
    expect(actionCount).toBeGreaterThan(10);
    expect(offenders, `Actions using ctx.db (use ctx.runQuery/runMutation instead): ${offenders.join(", ")}`).toEqual([]);
  });
});

describe("GUARD 2 — findUserMatches is never called with an action ctx (the outage shape)", () => {
  const myFunctions = readFileSync(join(convexDir, "myFunctions.ts"), "utf-8");

  it("every findUserMatches call site lives in a db context (query/mutation), not an action", () => {
    const offenders: string[] = [];
    for (const block of extractActionBlocks(join(convexDir, "myFunctions.ts"), myFunctions)) {
      if (/findUserMatches\s*\(/.test(block.code)) {
        offenders.push(`myFunctions.ts action ${block.name} (line ${block.line}) calls findUserMatches with an action ctx`);
      }
    }
    expect(offenders, offenders.join("; ")).toEqual([]);
  });

  it("verifyLogin resolves through the findUserMatchesForAuth internalQuery (runQuery), never a direct call", () => {
    const blocks = extractActionBlocks(join(convexDir, "myFunctions.ts"), myFunctions);
    const verifyLogin = blocks.find((b) => b.name === "verifyLogin");
    expect(verifyLogin, "verifyLogin action not found — scanner regression?").toBeDefined();
    const code = verifyLogin!.code;
    // The fix's shape: the action routes through the internalQuery…
    expect(code).toContain("ctx.runQuery(");
    expect(code).toContain("findUserMatchesForAuth");
    // …and never calls the db-context helper directly.
    expect(code).not.toMatch(/findUserMatches\s*\(\s*ctx/);
  });

  it("findUserMatchesForAuth exists as an internalQuery (server-only, list-shaped)", () => {
    expect(myFunctions).toContain("export const findUserMatchesForAuth = internalQuery(");
  });
});
