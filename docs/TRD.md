# Technical requirements: proof-of-deployment gate

| | |
|---|---|
| Status | Working prototype against a simulated platform |
| Version | 0.2.0, December 2026 |
| Code | [`src/`](../src), tests in [`test/`](../test) |

## 1. Problem

A computer-use agent builds a campaign by clicking through a marketing tool. When it finishes, it says so. That report comes from the same screen, session and assumptions that produced any mistake, so it is weakest exactly when something went wrong.

Published work points the same way. In [CURA](https://arxiv.org/abs/2608.27808), 64 of 71 failed computer-use runs ended with the agent claiming success. In [a study of false success](https://arxiv.org/abs/2606.09863), no model judge scored above 0.65 AUROC on one benchmark, where 0.5 is a coin flip.

The cost is lopsided. Checking a draft again takes seconds. An email sent to the wrong list cannot be recalled.

## 2. Goals

1. No job is marked done unless the destination was read back and matches what a person approved.
2. "We could not check" is its own outcome, never a pass.
3. A reviewer can see in under a minute what was asked, what the agent said, and what is there.
4. A retry after a timeout or crash does not create a second campaign.
5. A requirement left out of the contract is noticed before the agent starts.
6. Only the exact state that was checked can go live.

### Out of scope

- Judging whether the brief, copy or design is any good.
- Repairing what the agent got wrong. The receipt says what to fix; something else acts on it.
- Working with real platforms. Section 10 covers what that takes.

## 3. Terms

| Term | Meaning |
|---|---|
| Brief | Everything the person wants |
| Contract | The part of the brief written as checkable lines, fixed before the agent starts |
| Reference | A unique marker stored on the campaign, so it can be found again |
| Channel | An independent way to read the destination. Here: the read API, and a new browser session |
| Receipt | The gate's output: one verdict per line, one decision overall |
| Preflight | Comparing the brief with the contract, before the agent starts |
| Permit | Signed permission to launch one campaign at one revision |

## 4. Requirements

| ID | Requirement | Checked by |
|---|---|---|
| F1 | The gate takes no input from the agent's report | `GateInput` has no such field |
| F2 | Each contract line gets `VERIFIED`, `MISMATCH` or `UNPROVEN`, with a reason unless verified | `gate.test.ts` |
| F3 | `release` needs every line verified. Any mismatch means `block`. Otherwise `hold` | `gate.test.ts` |
| F4 | Data read from before the agent finished counts as no data | "holds on data from before the agent finished" |
| F5 | If the two channels disagree on a line, it is `UNPROVEN` | "holds when the API and the screen disagree" |
| F6 | Slow saves are waited for, up to a deadline | "waits for a slow save" |
| F7 | Formatting differences pass; differences in meaning do not | `compare.test.ts` |
| F8 | Filters nobody asked for are reported | "a filter nobody asked for is reported" |
| F9 | Changes the agent made to other campaigns are reported; other people's are not | "blames the agent only for its own changes elsewhere" |
| F10 | A create with an unknown outcome is looked up before it is tried again, including after a restart | `create-once.test.ts` |
| F11 | A model may comment on a mismatch but never change a verdict | "a model note never changes the verdict" |
| F12 | Every request in the brief is matched to a contract line, or reported as missing, different or uncheckable | `preflight.test.ts` |
| F13 | A contract line nobody asked for is questioned | "a contract line nobody was heard asking for" |
| F14 | A campaign that disappeared during the run means `hold` | "a campaign that disappeared is held" |
| F15 | A launch is refused if the campaign changed after the check, up to the final instant | "refuses when the edit lands after the last look" |
| F16 | A permit cannot be forged, altered, moved to another contract or used late | "a permit cannot be forged" |
| N1 | The gate's API credential cannot write | "the read credential cannot write" |
| N2 | The receipt is one file, makes no network requests, and escapes agent text | "the receipt needs no network" |
| N3 | No model call is needed to reach a decision | `gate.ts` calls none; `triage` is optional |
| N4 | No wrong campaign is released in 4,000 random cases | `fuzz.test.ts` |

## 5. Architecture

```mermaid
flowchart LR
  B[Brief] --> F{Preflight}
  C[Contract] --> F
  F -- "gap found" --> P[Person]
  F -- clear --> A[Agent]
  A -- "clicks, own session" --> D[(Destination)]
  D -- "read API, read-only key" --> G{Gate}
  D -- "new browser session" --> G
  G -- "block or hold" --> P
  G -- "release, with a permit" --> L[Launch]
  L -- "only if unchanged" --> D
```

The agent's own report is printed on the receipt. The gate has no input for it.

| Module | Job |
|---|---|
| `contract.ts` | Contract schema, field types, stable digests |
| `preflight/preflight.ts` | Reads the brief with a model, compares with plain code |
| `gate/launch.ts` | Permits and the guarded launch |
| `agent/create-once.ts` | Journal and safe retry |
| `agent/scripted.ts` | Fixed agent that believes the screen. Repeatable, no model |
| `agent/model.ts` | Claude reads the page as text and chooses actions |
| `gate/readers.ts` | The two channels |
| `gate/compare.ts` | Typed comparison, no I/O |
| `gate/gate.ts` | Polling, line verdicts, decision |
| `model/` | Claude judge used in the benchmark, optional Jev note |
| `receipt/render.ts` | The receipt page |
| `platform/` | Simulated platform and its faults |
| `bench/` | Scenarios, independent oracle, fuzzer, preflight benchmark, scoring |

## 6. Design

### 6.1 Contract

```json
{
  "ref": "q1-maritime",
  "name": "Q1 maritime outreach",
  "subject": "Fewer empty miles this quarter",
  "status": "draft",
  "filters": [{ "field": "# Employees", "op": ">=", "value": "1000" }],
  "audience": { "min": 10, "max": 60 }
}
```

The audience range matters more than it looks. It checks the *effect* of the filters rather than their text, so it can catch a filter that is saved exactly as asked and still matches nobody.

A contract allows one filter per field, so every filter has its own line. Its SHA-256 digest is printed on the receipt, which lets an approval be tied to an exact version.

### 6.2 Preflight

The gate can only check what the contract says, so a forgotten requirement would pass straight through. The preflight closes that gap in two separate steps:

1. **A model reads the brief** and lists each request, quoting the exact words. It is never shown the contract, so it cannot be led into agreeing with it.
2. **Plain code compares** that list with the contract, using the gate's own rules for values. It also checks that each quote really appears in the brief.

| Finding | Meaning | Stops the job |
|---|---|---|
| `covered` | Both say the same | No |
| `missing` | The brief asks, the contract is silent | Yes |
| `different` | They disagree | Yes |
| `unasked` | The contract says it, and nobody was heard asking | Yes |
| `uncheckable` | A real request that no contract line can hold, such as "send it Tuesday" | No, but it is shown |

`uncheckable` matters as much as the rest. It tells the person which of their requests nothing will verify.

The model's answer format has a separate shape for each kind of request. An earlier version had one shape with optional fields, and the model sometimes put a number in the wrong one.

An unmentioned name or draft status is not questioned. An unmentioned launch is.

### 6.3 Gate

1. Before the agent starts, read all campaigns through the API and keep the answer.
2. When the agent stops, note the time.
3. Read the API every 150 ms until every line matches or 2.5 s pass. Ignore answers dated before step 2.
4. Open the campaign in a new browser session and read the form.
5. Decide each line:

| API | Screen | Verdict |
|---|---|---|
| Unreachable or out of date | Anything | `UNPROVEN` |
| Matches | Matches | `VERIFIED` |
| Does not match | Does not match | `MISMATCH` |
| One matches, the other does not | | `UNPROVEN` |
| Matches | Unreadable | `UNPROVEN` |
| Does not match | Unreadable | `MISMATCH` |

Audience size and changes to other campaigns appear only in the API, so those two lines rest on one channel.

Polling stops on the first full match, so correct work is confirmed quickly and wrong work costs the whole deadline.

### 6.4 Comparing values

Every field has a type. In a number field, `1,000` equals `1000`, but `1000+` is not a number and fails with an explanation. Filter text ignores case and outer spaces. Copy people will read ignores outer spaces only. Filter order is ignored.

A doubled space *inside* a value counts as a difference, because it can stop a filter from matching anyone. Differences a reader could not see are spelled out on the receipt, for example `mi[U+200B]les`.

### 6.5 Changes elsewhere

The first and last API readings are compared for every campaign except this one. A difference counts against the agent only if the platform says the agent made the last edit. This depends on the agent having its own login.

A campaign that disappeared is held rather than blocked. The API does not say who deleted it, so a person has to look.

### 6.6 Safe retry

```mermaid
stateDiagram-v2
  [*] --> Intended: write intent to journal
  Intended --> Created: reply received
  Intended --> InDoubt: timeout or crash
  InDoubt --> Created: found by reference
  InDoubt --> Intended: not found, try again
  InDoubt --> [*]: cannot look, stop
```

If the lookup itself fails, the agent stops. Clicking again without knowing is how duplicates happen.

### 6.7 Launch

A check goes out of date the moment it finishes. Someone can edit the campaign between the check and the launch, and the wrong version goes out with a clean receipt.

A released job gets a permit: the campaign, its revision number, the contract digest and an expiry 15 minutes later, signed with a key the agent does not have. To launch:

1. Check the signature, the contract and the expiry.
2. Read the campaign again. Refuse if the revision moved, and say who moved it. Refuse if the audience has drifted out of range, which can happen without anyone editing the campaign.
3. Ask the platform to launch *only if* the revision is still the same (`If-Match`). An edit that lands after step 2 is caught here.
4. Read back that it is live. If that cannot be confirmed, say so and do not try again.

```mermaid
sequenceDiagram
  participant G as Gate
  participant L as Launch
  participant D as Destination
  G->>L: permit for revision 2
  L->>D: read campaign
  D-->>L: still revision 2
  Note over D: a coworker edits, now revision 3
  L->>D: launch if revision is 2
  D-->>L: refused, revision is 3
```

Step 3 needs the platform's help. Without it, steps 1 and 2 shrink the gap to a fraction of a second but cannot remove it.

### 6.8 Where models are used

A model reads the brief in the preflight. After that, the gate decides without one. If a key for [Jev](https://docs.typesafe.ai) is set, a mismatched filter gets a short opinion on whether the difference is only formatting. It is a comment for the reviewer and cannot turn a mismatch into a pass.

## 7. Faults

The simulated platform can misbehave in ways that leave "Saved" on the agent's screen. `npx tsx src/cli.ts --help` lists them all.

| Group | Scenarios | Right answer |
|---|---|---|
| Harmless differences | `none`, `reordered_filters`, `normalized_values`, `slow_commit`, `coworker_edit` | release |
| Real failures | `quota_eviction`, `silent_save_failure`, `wrong_operator`, `dropped_filter`, `duplicate_on_retry`, `session_expired`, `wrong_target`, `unexpected_activation`, `engine_divergence` | block or hold |
| Missing evidence | `stale_read`, `read_api_down` | hold |
| Known blind spot | `contract_gap` | block, but the gate releases it |

## 8. Evaluation

Four measurements, each answering a different question. Results are in the [README](../README.md#results).

| Measurement | Question | Size |
|---|---|---|
| Scenarios | Does the gate beat simpler checks when an agent really clicks through a browser? | 17 scenarios with 3 briefs |
| Fuzzer | Is there a kind of damage I did not think of? | 20,000 random cases |
| Preflight | Are contract mistakes caught before the run? | 9 briefs read 3 times, each against 16 broken contracts |
| Preflight, unseen | Does that hold for briefs I did not develop with? | 3 briefs read 3 times, scored once |

**Truth comes from a separate oracle.** It looks inside the platform's memory and compares the actual list of recipients with the intended one. It shares no comparison code with the gate, so a bug in the gate's comparison cannot hide itself.

**Two model judges separate judgement from evidence.** Both use the same model and instructions. One sees the agent's final screen, the other a screenshot from a new session.

**The fuzzer builds a random contract and a correct campaign, then damages it** in one or two of 30 ways: dropped filters, lookalike letters, hidden characters, misplaced commas, deleted neighbours and so on. Some changes are harmless. Only the oracle says which. Any case can be replayed from its number.

It found two real bugs in version 0.1.0, which had passed every hand-written scenario:

- Campaigns deleted during the run went unnoticed. The oracle had missed this too.
- Doubled spaces were ignored, although the platform treats them as different text.

Together they let 1,257 of 13,561 wrong campaigns through. Both are fixed, and `quota_eviction` was added as a scenario.

**The agent gets at most 25 turns.** Version 0.1.0 allowed 10, which cut off 19 of 48 runs and counted them as "incomplete".

**One earlier model run was thrown out.** The platform's estimate button ignored unsaved edits without saying so, and the agent could report before seeing its last click take effect. Both made the agent and the judges look worse than they are, so I fixed them and ran everything again.

**What this cannot show.** I wrote the scenarios, the kinds of damage and the briefs, so a high catch rate shows that the design does what it says. It does not estimate how often real agents fail or what share of real failures it would catch. That needs recorded failures from a real platform.

## 9. Security

- The agent never receives the read key, the launch key or the key that signs permits. The read key has no write routes.
- **The agent can still press Activate on screen.** A permit only means something if the agent's own login is not allowed to launch. That is a setting on the real platform.
- The preflight sends the brief to the model provider.
- Agent text is treated as untrusted: escaped in the receipt and never passed to the gate.
- The gate's screen check needs a login that can open the editor. On a real platform it should be a view-only user. Here the simulated platform has only one kind of login.
- Permits are signed. Receipts are not: their digests show whether a receipt and its stored evidence belong together, but anyone who can edit both can make them match.
- The Claude client turns off all tools, settings and MCP servers.
- The Jev note sends the field name and both filter values to another company. It is off unless a key is set.

## 10. Moving to a real platform

| Step | Notes |
|---|---|
| Write a reader | Implement `Readers` for one platform. HubSpot documents [access to campaigns, email drafts and segments](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server), and points unattended jobs to its REST API |
| Find a freshness signal | The simulated API dates its answers. Where a platform does not, compare the object's own "last updated" time with the agent's last action |
| Store the reference | Use a field, a naming rule or a folder, whichever the customer accepts |
| Check for conditional updates | The launch needs a revision number and a way to say "only if unchanged". Where that is missing, take away other people's edit rights during the launch window, or accept a small gap |
| Run in shadow | Record decisions without enforcing them, and compare with what people find |
| Enforce | Start with the lines that had no false alarms |

## 11. Alternatives considered

| Option | Why not |
|---|---|
| Ask the agent to double-check itself | It reuses the session and assumptions that failed. Still worth doing as a first pass |
| A model judge as the gate | With a screenshot from a new session it tied the gate on this benchmark, so it is a real option where no read API exists. It costs a model call per check, can vary between runs, and cannot tell when its evidence is out of date |
| API only | Misses cases where the API and the editor disagree |
| Build through the API and skip the screen | Better where it is available. It still needs a read-back, because a success reply is also only a claim |

## 12. Known limits

1. **The gate only checks what the contract says.** The preflight catches most omissions first, but it relies on a model reading the brief correctly, and it cannot catch what the person never wrote down.
2. **The preflight sometimes asks when nothing is wrong.** On unseen briefs it questioned 3 of 9 good contracts, all over the campaign name.
3. **Attribution uses the last editor.** If a person edits the same campaign after the agent did, the agent's change is hidden.
4. **Safe retry assumes a finished create can be found.** If a platform takes seconds to list new campaigns, the lookup needs a wait or a second try.
5. **A save slower than 2.5 s is reported as a mismatch.** The deadline should be set per platform.

## 13. Open questions

- Which real failures matter most? The fault list should be replaced with ones from production.
- Should a `hold` go to a person straight away, or retry for some minutes first?
- The preflight already reads the brief into contract lines. Should it draft the contract too? That would be quicker, but one misreading would then sit on both sides of the comparison.
