# Skills Authoring — the PracticePro skill registry guide

One-line architecture rule: **skills carry procedure only — law comes from the engines** (a skill names the deterministic engine or chat tool that owns every legal fact, figure, window and citation; it never states them itself).

This guide is the single reference for adding or editing a skill in
`src/agent-system/skillCatalogue.ts` (+ its `ai/skills/<key>/SKILL.md` copy).
It supersedes the orphaned `nigerian-litigation-drafting/` root pack (deleted in
the Skills Upgrade completion), whose two surviving facts were migrated here.

## 1. How to add a skill (the full loop)

1. **Spec entry** — add a `SkillSpec` to `SKILL_CATALOGUE` (`src/agent-system/skillCatalogue.ts`), keeping catalogue order stable (existing entries first; ties in matching break by catalogue order).
2. **SKILL.md copy** — run `node --experimental-strip-types scripts/regen-skill-md.ts`; it refuses to run when the catalogue fails validation, then regenerates every `ai/skills/<key>/SKILL.md` via `renderSkillMarkdown` (the drift pin `parse(render(spec)) === spec` holds by construction).
3. **Evals** — add a `SkillEvalSpec` to `SKILL_EVAL_SPECS` (`src/agent-system/skillEval.ts`): honesty anchors (`requiredAnchors`) and `forbiddenClaims`. The battery (`npm run eval:skills`) fails when an edit deletes the honesty contract.
4. **Golden fixture** — add an activation fixture to `tests/agent-system/fixtures/skillActivation.golden.json` (id, phase, agent, prompt, `mustMatch`/`mustNotMatch`). Prompts are preserved word-for-word; never weaken an existing fixture.
5. **Registry binding** — add the skill key to the right agent's `skills` array in `src/agent-system/registry.ts` (the §6.7 map below). A skill no agent binds is unreachable and fails the eval battery's binding-coverage check.
6. **Seed** — production rows come from `seedSkillDirectory` (Convex). The founder re-seeds from Settings → Agents & Knowledge → skill registry card after deploy; seeding is idempotent by `skillKey`.
7. **Gates** — `npm run test:agent-system`, `npm run check:agent-system`, `npm run eval:skills`, `node --experimental-strip-types scripts/skill-probe.ts` (fixtures), `npx tsc --noEmit`.

## 2. Skill structure and metadata conventions

- `skillKey` — stable lowercase snake_case slug; never renamed (it is the seed id and fixture reference).
- `name` / `description` / `changelog` / `outputContract.shape` — single-line fields (newlines are validator errors).
- `description` — one line, **≤ 120 characters** (§1.4). One purpose sentence, no marketing.
- `version` — bump on every content change; every bump states what changed in `changelog`.
- `status` — `experimental | tested | approved | deprecated`. `experimental` never loads in production chat (`PRODUCTION_SKILL_STATUSES`).
- `visibility: 'internal'` — back-end capability (e.g. `engineering_intelligence`): never in user-facing catalogue blocks, only activates via the explicit `includeInternal` opt-in for authorised callers.
- `domain`, `jurisdiction`, `product` — enum fields; `product: 'all'` skills serve both products.

## 3. Trigger-writing rules (§1.4/§1.5)

- Triggers are **lowercase words/phrases matched whole** against the PII-stripped topic hint; phrase semantics are exact (no stemming in matching).
- **No commas** inside a trigger; no newlines.
- **Single-token triggers whose stem is denylisted are rejected** — `GENERIC_SINGLE_TOKEN_DENYLIST = ['compliance','filing','deadline','motion','review','draft','document','matter','case','verify','check','court','notice','rent']` (compared via `stemToken`, so inflected variants hit the same rule). Use a phrase or a domain noun instead: `compliance check`, `deadline to file`, `filing window`, `verify citation`, `my deadlines`, `notice of motion`.
- Keep legitimate multi-word Nigerian legal phrases (`statement of claim`, `statute barred`, `garnishee proceedings`) — domain nouns that are not denylisted are fine.
- Task types come from the existing intent signals (`TASK_TYPE_SIGNALS`); a skill activates when its trigger matches AND any declared task type intersects the inferred multi-label set (`inferTaskTypesFromText`).

## 4. Procedure requirements (the §4.7 standard)

1. At most **8 steps**, each ≤ 2 sentences, imperative voice.
2. Step 1 is always "gather inputs" with the ask rule: ask at most ONE clarifying question, and only when a required input is missing and cannot be read from the matter/property record or the conversation; otherwise proceed and label assumptions.
3. A tool step names the tool and the parameters to fill, exactly as declared in `src/services/geminiService.ts`.
4. The last step produces the output shape and matches `outputContract.shape`.
5. State-independent wording: report what the engine or tool returns; never describe what is or is not wired.
6. Vocabulary: ALOA is Vega's assistant, ARIA is Atrium's; "non-lawyer", never "layman"; the firm's diary (My diary, Firm diary) in user-facing text.
7. Placeholders follow §6 below.
8. No legal specifics beyond what the cited engine returns.
9. Time-bound wording (`today`, `currently`, `for now`, `not yet`, `until the next phase`) and the literal `[DATE]` inside procedures/limitations/output shape are validator errors.

## 5. Agent and product binding principles (§6.7 map)

| Agent | Product | Skills |
|---|---|---|
| `aloa` | vega | court_rules_compliance, authority_verification, pleading_drafting, motions_and_applications, affidavit_drafting, written_address, legal_opinion, judgment_enforcement, contract_review, legal_research, document_qa, matter_intelligence, engineering_intelligence (internal) |
| `aria` | atrium | tenancy_compliance, portfolio_intelligence, contract_review, document_qa |
| `drafting` | komplete | pleading_drafting, motions_and_applications, affidavit_drafting, written_address, legal_opinion, document_qa |
| `research` | vega | authority_verification, legal_research |
| `aldia` | komplete | document_qa, contract_review |

ALOA stays the legal assistant; ARIA the estate/property assistant; drafting and research are distinct execution contexts; ALDIA keeps document quality control. `matter_intelligence` is never bound to ARIA (Phase 3 founder decision). Tool access is additionally gated by `ASSISTANT_ENGINE_ACCESS` (`src/constants/loadPrompts.ts`) — never invent a parallel permission system.

## 6. Placeholder conventions (the live drafting protocol — founder-baselined)

- Registry placeholders: use labels exactly as spelled in `PLACEHOLDER_REGISTRY` (`src/constants/placeholderRegistry.ts`) when one exists; unknown labels render as unresolvable pills (`getPlaceholderDef` → `undefined`, `resolveAutoFill` → `null`).
- The single `[DATE]` placeholder is the live drafting-protocol convention (`src/constants/aloaPrompts.ts` DATE PLACEHOLDER RULE — the fill modal provides a calendar picker). Never split dates into `[DAY]/[MONTH]/[YEAR]`.
- AST `[[LABEL]]` markers in literal text render as legal-placeholder pills (`src/legal/drafting/astToHtml.ts`); slots fill through `assemble.ts` (`fillSlot`, sources: voice/manual/matter/firm); `countPlaceholders` reports unresolved slots.
- Unverifiable citations use the exact pill form `[n: <proposition>]` (`CITATION_TO_VERIFY_PREFIX`, `src/legal/drafting/authorityLibrary.ts`) — and the four-level verdict vocabulary of `verify_citation`.
- **Never** reintroduce the rejected `{BLUE CONTEXT}` / `[ORANGE PLACEHOLDER]` two-colour syntax (validator-forbidden; it was the deleted pack's convention).

## 7. Validator requirements (§1.4 — hard errors, not warnings)

`validateSkillCatalogue` fails (and `npm run check:agent-system` / `regen-skill-md.ts` refuse to pass) on:
- a trigger containing `,` or a newline; a single-token trigger whose `stemToken` is denylisted;
- a limitation containing `|` (SKILL.md joins limitations with `' | '`) or a newline;
- a newline in any single-line field (name, description, changelog, output shape, tool names);
- a description over **120 characters**;
- the existing cross-reference rules (real tools, real folder keys, real QC profiles, real bindings, honest limitation present).

## 8. Budgets

- `SKILL_CATALOGUE_BUDGET_CHARS = 2600` — the always-present catalogue block per agent (identity + purpose only; the trigger list stays server-side).
- `SKILL_PROCEDURE_BUDGET_CHARS = 7000` — combined rendered procedures of the active set per turn; non-fitting skills are rejected whole (`over_budget`), never truncated mid-step.
- `MAX_ACTIVE_SKILLS = 3` — at most three skills co-activate; the rest are rejected `over_cap` (ranked by distinct-trigger matches, ties by catalogue order).

## 9. Status and approval lifecycle

`experimental → tested` requires the eval battery green (honesty anchors + forbidden claims) AND the skill's golden fixtures passing. `approved` requires founder sign-off and is **never set by the builder**. Promotion decisions are recorded in the changelog and `docs/skills-upgrade/DEFERRED.md`.

## 10. Nigerian jurisdiction and legal-authority safeguards

- No statute section, rule number, limitation period, notice period, fee, court list or amount may be written into a skill, test or doc from model memory. Engine-sourced law already inside a skill stays verbatim.
- Tenancy notice periods come only from `get_tenancy_notice_period` (Lagos encoded; every other state/FCT returns "not encoded — requires verification" and must be stated as such — DEF-004).
- Court windows exist only for the engine-encoded courts; unencoded courts return verify-notes that must be disclosed.
- Anything needing verified legal text goes to the DEFERRED register (`docs/skills-upgrade/DEFERRED.md`) — do not fill it from memory.

## 11. Recovered from the deleted orphaned pack (nigerian-litigation-drafting/)

**Litigation document types it covered** — cross-checked against the AST registry (`DOCUMENT_TYPE_CATEGORIES`, `src/legal/drafting/documentTypes.ts`); all of these exist as AST types today:
writ_of_summons, statement_of_claim, statement_of_defence, reply_to_statement_of_defence, reply_and_defence_to_counterclaim, statement_of_defence_and_counterclaim, counter_affidavit, further_and_better_affidavit, supporting_affidavit, motion_on_notice, motion_ex_parte, originating_summons, originating_motion, petition, written_address, final_written_address, notice_of_preliminary_objection, notice_of_appeal, garnishee_application.
Gap noted: the pack's "Notice of Intention to Defend" has **no AST type** — it is not a supported drafting type in PracticePro.
Skill coverage of the AST types is enforced by the drift/drift-guard tests (every type covered by triggers or listed in `UNCOVERED_DOCUMENT_TYPES` with a reason).

**The principle of maximum context extraction before asking**: mine the conversation and any supplied documents for parties, dates, amounts, procedural history and the user's corrections; make clearly-labelled legal inferences; ask at most ONE clarifying question and only when a genuinely required input cannot be read from the record — this is now formalised as §4.7 step 1 (the ask rule) plus the label-assumptions requirement. (The pack's two-colour `{BLUE}`/`[ORANGE]` output syntax was Claude-skills-specific and is NOT production syntax — see §6.)
