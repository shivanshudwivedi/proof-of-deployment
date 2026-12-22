# Proof of deployment

A computer-use agent says "Campaign built and saved." Is it?

This is a gate that finds out. It compares what a person approved with what is actually saved in the destination, line by line, and never asks the agent. If a line is wrong, the job is blocked. If a line cannot be checked, it is held, not passed.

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
npm run demo -- --agent model --scenario unexpected_activation # Claude drives the browser
```

| Command | What it does |
|---|---|
| `npm run demo` | One job, one receipt. Add `--exit-code` to exit 1 when blocked and 2 when held |
| `npm run platform` | Starts the simulated platform so you can click around |
| `npm run bench` | All 16 scenarios with three briefs each, about 30 seconds |
| `npm run bench:models` | The same, with Claude as the agent and as two judges. About 7 minutes, and about $1.50 of usage |
| `npm test` | 43 tests |
| `npx tsx src/cli.ts --help` | Every option and scenario |

Model runs go through the [Claude Code](https://claude.com/claude-code) command line and use your own account. The rest runs offline.

## How it works

```mermaid
flowchart LR
  P[Person approves] --> C[Contract]
  C --> A[Agent]
  C --> G[Gate]
  A -- clicks --> D[(Marketing platform)]
  D -- "read-only API" --> G
  D -- "new browser session" --> G
  G --> R["Release, block or hold"]
```

1. **Agree on the contract first.** Name, subject, status, each filter and the expected audience size are fixed before the agent starts.
2. **Let the agent work** in its own browser session.
3. **Read the result back twice**, through a read-only API and through a new browser session. Slow saves get 2.5 seconds to land.
4. **Give every line a verdict.** `VERIFIED` when both sources match the contract. `MISMATCH` when it is wrong. `UNPROVEN` when a source is down, out of date, or disagrees with the other.
5. **Decide.** All verified means release. Any mismatch means block. Anything else means hold.

The agent's report appears on the receipt for comparison, but the gate has no input for it. No model is involved in the decision either.

**Retries are safe too.** If "Create" times out, clicking again may make a second campaign. The agent writes down its intent, looks for its own reference number, and only tries again if nothing is there. This also works after a crash.

## Results

Claude Haiku 5.5 did the work in 48 runs, and an independent oracle decided what really happened. 26 campaigns ended up wrong and 22 ended up right.

| Checker | Wrong campaigns stopped | Correct campaigns rejected | Correct campaigns held for a person | Median time | Model cost per check |
|---|---|---|---|---|---|
| Agent's own report | 20 of 26 | 7 of 22 | 0 | none | none |
| Sonnet 5.6 judge, shown the agent's last screen | 19 of 26 | 0 of 22 | 0 | 5.0 s | $0.013 |
| Sonnet 5.6 judge, shown a new session | 23 of 26 | 0 of 22 | 0 | 4.3 s | $0.012 |
| **Gate** | 23 of 26 | 0 of 22 | 6 | 2.6 s | none |

**Where you look matters more than who looks.** The same judge with the same instructions went from 19 to 23 just by seeing a new session instead of the agent's screen. That ties the gate.

**So why not use the judge?** The gate costs nothing per check, gives the same answer for the same evidence, and names the exact line that is wrong. It also admits when it cannot be sure, which is where its 6 holds come from: in those runs the API was down or out of date. The judge saw only the screen, so it had no way to know.

**The agent was sometimes confidently wrong.** When saving a draft also set it live, it reported "remains in draft and was not activated" or similar in all three runs, while the campaign was live.

**All 3 misses are the known blind spot**, `contract_gap`. The judge shown the agent's screen did stop those, because it noticed a filter the contract did not mention.

How to read the first row: 19 of the 48 runs hit a 10-turn limit before the agent reported, and those count as "incomplete". That explains all 7 rejections and 12 of the 20 stops. In the runs it finished, the agent spotted 8 of 14 wrong campaigns itself, every time because the audience estimate was outside the approved range. The scripted agent, which believes every "Saved" message, claimed success on all 27 of its wrong campaigns. The gate stopped 24 of those.

This is one run with three briefs per scenario, so small differences mean little. Every row is saved in [docs/results](docs/results), and the TRD covers [the method](docs/TRD.md#8-evaluation).

## What this does not show

- **I wrote both the faults and the gate.** A high score shows the design works as intended. It does not say how often real agents fail, or how many real failures this would catch.
- **The platform is simulated.** Connecting a real one means writing a reader for it. The TRD [lists the steps](docs/TRD.md#10-moving-to-a-real-platform).
- **The gate checks the contract, not the intent.** If a requirement never made it into the contract and the platform loses it, the gate will release the job. `contract_gap` is in the benchmark to keep that visible.
- **It is a snapshot.** A real system should check again just before launch.
- **The optional Jev note is tested only against a stand-in server**, not the live service.

## Layout

| Folder | Contents |
|---|---|
| `src/contract.ts` | What was approved, as checkable lines |
| `src/gate/` | Reading back, comparing, deciding |
| `src/agent/` | Scripted agent, Claude agent, safe retry |
| `src/receipt/` | The receipt page |
| `src/platform/` | Simulated platform and its faults |
| `src/bench/` | Scenarios, independent oracle, scoring |
| `src/model/` | Claude judge, optional Jev note |
| `docs/` | TRD, example receipt, saved results |

## License

[MIT](LICENSE)
