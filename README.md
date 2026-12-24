# Proof of deployment

A computer-use agent says "Campaign built and saved." Is it?

This is a gate that finds out. It guards the three moments where a job like this goes wrong:

| Moment | What goes wrong | What this does |
|---|---|---|
| **Before the agent starts** | A request in the brief never makes it into the instructions | Matches every phrase of the brief to a line of the contract, and stops if one has none |
| **When the agent says it is done** | The screen says "Saved" and something else was stored | Reads the result back through two channels the agent did not use, and compares every line |
| **When it goes live** | Someone edits the campaign after the check | Launches only the exact revision that was checked |

If a line is wrong, the job is blocked. If a line cannot be checked, it is held, not passed.

![A receipt. The agent reported the campaign complete. The gate found the employee filter saved as "is 1000+" instead of ">= 1000", which reaches nobody, so it blocked the job.](docs/example/receipt.png)

In this run the screen said "Saved", and the agent believed it. The platform had stored a filter that matches nobody.

You can download [this receipt](docs/example/receipt.html) and open it to step through the agent's run. The [technical requirements](docs/TRD.md) cover the design in depth.

## Try it

You need Node 20.11 or later. No API keys.

```bash
npm install
npm run setup     # downloads a browser for Playwright
npm run demo      # runs one job and writes a receipt to out/
```

Pick how the platform misbehaves with `--scenario`:

```bash
npm run demo -- --scenario silent_save_failure
npm run demo -- --scenario duplicate_on_retry                  # clicks twice, makes two campaigns
npm run demo -- --scenario duplicate_on_retry --retry probe    # looks first, makes one
npm run demo -- --scenario none --edit-before-launch           # someone edits it after the check
npm run demo -- --agent model --scenario unexpected_activation # Claude drives the browser
npm run preflight                                              # a contract that forgot something
```

| Command | What it does | Model? |
|---|---|---|
| `npm run demo` | One job, one receipt | No |
| `npm run preflight` | Compares a written brief with a contract | Yes |
| `npm run platform` | Starts the simulated platform so you can click around | No |
| `npm run fuzz` | Damages 20,000 correct campaigns at random and looks for any the gate lets through, about 10 seconds | No |
| `npm run bench` | 17 scenarios with three briefs each, about 30 seconds | No |
| `npm run bench:models` | The same, with Claude as the agent and as two judges, about 8 minutes and $1.60 | Yes |
| `npm run bench:preflight` | The preflight against 144 broken contracts, about a minute and $0.02 | Yes |
| `npm test` | 63 tests | No |

`npx tsx src/cli.ts --help` lists every option and scenario.

Model runs go through the [Claude Code](https://claude.com/claude-code) command line and use your own account. The rest runs offline.

## How it works

```mermaid
flowchart LR
  B[Brief] --> F{Preflight}
  C[Contract] --> F
  F -- clear --> A[Agent]
  A -- clicks --> D[(Marketing platform)]
  D -- "read-only API" --> G{Gate}
  D -- "new browser session" --> G
  G -- "release, with a permit" --> L[Launch]
  L -- "only if unchanged" --> D
```

**Preflight.** A model lists every request in the brief, quoting the exact words. It never sees the contract, so it cannot talk itself into agreeing with it. Plain code then compares the two. Requests that no contract line can hold, like "send it Tuesday", are listed so that a person remembers them.

![The brief as it appears on the receipt. Phrases with a contract line are underlined. "I want to read it before anything goes out" and "we'll send it Tuesday at 9am" are highlighted, because nothing checks them.](docs/example/brief.png)

**Gate.** Every line gets a verdict: `VERIFIED` when both channels match the contract, `MISMATCH` when it is wrong, `UNPROVEN` when a source is down, out of date, or disagrees with the other. All verified means release. Any mismatch means block. Anything else means hold. No model is involved, and the agent's own report is printed but never used.

**Launch.** A released job gets a signed permit for one revision. If anyone edits the campaign after the check, even in the final instant, the launch is refused.

**Retries are safe too.** If "Create" times out, clicking again may make a second campaign. The agent writes down its intent, looks for its own reference, and only tries again if nothing is there. This also works after a crash.

## Results

### Does it beat simpler checks?

Claude Haiku 5.5 did the work in 51 runs, and an independent oracle decided what really happened. 27 campaigns ended up wrong and 24 ended up right.

| Checker | Wrong campaigns stopped | Correct campaigns rejected | Correct campaigns held for a person | Median time | Model cost per check |
|---|---|---|---|---|---|
| Agent's own report | 15 of 27 | 0 of 24 | 0 | none | none |
| Sonnet 5.6 judge, shown the agent's last screen | 18 of 27 | 0 of 24 | 0 | 4.9 s | $0.013 |
| Sonnet 5.6 judge, shown a new session | 21 of 27 | 0 of 24 | 0 | 4.4 s | $0.013 |
| **Gate** | 24 of 27 | 0 of 24 | 6 | 0.6 s | none |

**The agent vouched for 12 wrong campaigns.** When saving a draft also set it live, it reported a draft that was not activated in all three runs, while the campaign was live.

**Where you look matters more than who looks.** The same judge with the same instructions did better just by seeing a new session instead of the agent's screen. It then matched the gate everywhere except one scenario: creating the campaign quietly deleted someone else's. No screenshot of the new campaign can show that.

**The gate holds 6 correct campaigns** because the API was down or out of date in those runs. It could not prove they were right, and says so.

**Its 3 misses are all `contract_gap`**, where the contract itself forgot a filter. That is the preflight's job. The judge shown the agent's screen stopped these, because it noticed a filter the contract did not mention.

### Does the preflight catch a bad contract?

Haiku read each brief three times, and each reading was compared with 16 contracts that had one mistake each.

| Briefs | Broken contracts caught | Good contracts questioned | Requests nothing can check, found |
|---|---|---|---|
| 9 used during development | 432 of 432 | 1 of 27 | 27 of 27 |
| 3 written afterwards, scored once | 141 of 144 | 3 of 9 | 9 of 9 |

The second row is the one to trust. Every miss and every false question in it is about the campaign's name, not about who gets the email. The mistake behind `contract_gap` was caught in all 36 readings, at under a tenth of a cent each.

### Is there damage nobody thought of?

The fuzzer damages correct campaigns at random. Its first run let **1,257 of 13,561** wrong campaigns past version 0.1.0 of the gate, which had passed every scenario I wrote by hand. It had two bugs: it did not notice deleted campaigns, and it ignored doubled spaces that the platform does not. With both fixed, a fresh set of 20,000 cases had **0 of 13,521** get through.

The gate also refused 197 of 6,479 campaigns that would reach the right people today. In those the filters differ from the contract and happen to give the same list, such as `is 40` instead of `<= 40`. Tomorrow they might not.

Every row is saved in [docs/results](docs/results), and the TRD covers [the method](docs/TRD.md#8-evaluation). The scenario table is one run with three briefs each, so small differences mean little.

## What this does not show

- **I wrote the faults, the briefs and the gate.** High scores show the design works as intended. They do not say how often real agents fail, or how many real failures this would catch.
- **The platform is simulated.** Connecting a real one means writing a reader for it. The TRD [lists the steps](docs/TRD.md#10-moving-to-a-real-platform).
- **The launch guard needs help from the platform**: a revision number, and a way to say "only if unchanged". The agent's login must also not be allowed to launch.
- **Nothing here catches what the person never wrote down.**
- **The optional Jev note is tested only against a stand-in server**, not the live service.

## Layout

| Folder | Contents |
|---|---|
| `src/contract.ts` | What was approved, as checkable lines |
| `src/preflight/` | Comparing the brief with the contract |
| `src/gate/` | Reading back, comparing, deciding, launching |
| `src/agent/` | Scripted agent, Claude agent, safe retry |
| `src/receipt/` | The receipt page |
| `src/platform/` | Simulated platform and its faults |
| `src/bench/` | Scenarios, independent oracle, fuzzer, scoring |
| `src/model/` | Claude judge, optional Jev note |
| `docs/` | TRD, example receipt, saved results |

## License

[MIT](LICENSE)
