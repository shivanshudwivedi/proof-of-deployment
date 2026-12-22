import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { AgentRun } from '../agent/types.ts'
import type { Decision, Line, Receipt, Verdict } from '../gate/gate.ts'
import { esc, scriptJson } from '../platform/ui.ts'

const require = createRequire(import.meta.url)
const font = (family: string, pkg: string, weight: number): string => {
  const file = require.resolve(`@fontsource/${pkg}/files/${pkg}-latin-${weight}-normal.woff2`)
  return `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(file).toString('base64')}) format("woff2")}`
}
const FONTS = (): string =>
  [font('Barlow', 'barlow', 400), font('Barlow', 'barlow', 600), font('Barlow Condensed', 'barlow-condensed', 600),
    font('Barlow Condensed', 'barlow-condensed', 700), font('Spline Sans Mono', 'spline-sans-mono', 500)].join('\n')

const STAMP: Record<Decision, string> = { release: 'Released', block: 'Blocked', hold: 'Held' }
const MARK: Record<Verdict, string> = { VERIFIED: 'Matches', MISMATCH: 'Does not match', UNPROVEN: 'Not proven' }

function headline(r: Receipt): string {
  const n = (v: Verdict): number => r.lines.filter((l) => l.verdict === v).length
  const of = `of ${r.lines.length} lines`
  if (r.decision === 'release') return `All ${r.lines.length} lines match what was approved.`
  const rest = n('UNPROVEN') ? ` ${n('UNPROVEN')} could not be proven.` : ''
  if (r.decision === 'block') return `${n('MISMATCH')} ${of} ${n('MISMATCH') === 1 ? 'does' : 'do'} not match what was approved.${rest}`
  return `Nothing is known to be wrong, but ${n('UNPROVEN')} ${of} could not be proven.`
}

const row = (l: Line, claims: Record<string, string>): string => `<tr class="${l.verdict.toLowerCase()}">
<th scope="row">${esc(l.label)}</th>
<td class="p1" data-part="Asked"><span>${esc(l.asked)}</span></td>
<td class="p2" data-part="Agent said"><span>${claims[l.key] === undefined ? '<i>not mentioned</i>' : esc(claims[l.key])}</span></td>
<td class="p3" data-part="Found"><span>${esc(l.found)}</span>${l.why ? `<small>${esc(l.why)}</small>` : ''}${l.note ? `<small>${esc(l.note)}</small>` : ''}</td>
<td class="mark">${MARK[l.verdict]}</td></tr>`

/** A single HTML file with no outside requests. */
export function renderReceipt(r: Receipt, run: AgentRun, about: string): string {
  const last = run.steps.length - 1
  const jpeg = (b64: string): string => `data:image/jpeg;base64,${b64}`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(STAMP[r.decision])}: ${esc(r.contract.name)}</title>
<style>
${FONTS()}
${CSS}
</style></head>
<body class="${r.decision}">
<header>
  <div><p class="doc">Proof of deployment</p><h1>${esc(r.contract.name)}</h1><p class="lead">${headline(r)}</p>
  <p class="agent">The agent reported: <b>${esc(run.report.status)}</b>. “${esc(run.report.summary)}”</p></div>
  <p class="stamp">${STAMP[r.decision]}</p>
</header>
<main>
<table>
<caption>Three copies of the same job. They should line up.</caption>
<thead><tr><td></td><th scope="col" class="p1">Asked</th><th scope="col" class="p2">Agent said</th><th scope="col" class="p3">Found</th><td></td></tr></thead>
<tbody>
${r.lines.map((l) => row(l, run.report.claims)).join('\n')}
</tbody></table>
<section aria-labelledby="replay-h"><h2 id="replay-h">What the agent saw, and what was saved</h2>
<div class="shots">
<figure><div class="frame"><img id="shot" src="${jpeg(run.steps[last]!.shot)}" alt="Agent's screen at the selected step"></div>
<figcaption><button id="play" type="button">Play the run</button><label for="scrub" id="step" aria-live="polite">Step ${last + 1} of ${last + 1}: ${esc(run.steps[last]!.label)}</label>
<input id="scrub" type="range" min="0" max="${last}" value="${last}"></figcaption></figure>
<figure>${r.screenShot
    ? `<div class="frame"><img src="${jpeg(r.screenShot)}" alt="The saved campaign, opened in a new session"></div><figcaption>The saved campaign, opened by the gate in a new session</figcaption>`
    : '<div class="frame none">There was no saved campaign to open.</div><figcaption>The gate looked in a new session</figcaption>'}</figure>
</div></section>
<footer><dl>
<div><dt>Contract</dt><dd>${r.contractDigest.slice(0, 16)}</dd></div>
<div><dt>Evidence</dt><dd>${r.evidenceDigest.slice(0, 16)}</dd></div>
<div><dt>Read at</dt><dd>${esc(r.readAt)}</dd></div>
<div><dt>Check took</dt><dd>${(r.ms / 1000).toFixed(1)} s, ${r.reads} API ${r.reads === 1 ? 'read' : 'reads'}</dd></div>
</dl><p>Simulated platform with made-up data. ${esc(about)}</p></footer>
</main>
<script>
const steps=${scriptJson(run.steps)},img=document.getElementById('shot'),scrub=document.getElementById('scrub'),label=document.getElementById('step'),play=document.getElementById('play');
let timer;const show=i=>{scrub.value=i;img.src='data:image/jpeg;base64,'+steps[i].shot;label.textContent='Step '+(i+1)+' of '+steps.length+': '+steps[i].label};
const stop=()=>{clearInterval(timer);timer=undefined;play.textContent='Play the run'};
scrub.oninput=()=>{stop();show(+scrub.value)};
play.onclick=()=>{if(timer)return stop();let i=0;show(0);play.textContent='Pause';timer=setInterval(()=>{if(++i>=steps.length)return stop();show(i)},900)};
</script></body></html>`
}

const CSS = `
:root{--desk:#35525c;--desk-ink:#eef4f3;--white:#fbfcfa;--canary:#f8e58c;--pink:#f4b6c2;--carbon:#26337d;--red:#a3162b;--ok:#a9e3bd;--bad:#ffb3b3;--wait:#ffe08a}
*{box-sizing:border-box}
body{margin:0;background:var(--desk);color:var(--desk-ink);font:400 17px/1.5 Barlow,sans-serif;-webkit-font-smoothing:antialiased}
header,main{max-width:1180px;margin:0 auto;padding:0 32px}
header{display:flex;justify-content:space-between;align-items:center;gap:40px;padding-top:56px;padding-bottom:40px}
h1,h2,.doc,.stamp,thead th{font-family:"Barlow Condensed",sans-serif}
.doc{margin:0;font-weight:600;font-size:21px}
h1{margin:4px 0 14px;font-weight:700;font-size:clamp(42px,7vw,76px);line-height:.95;letter-spacing:-.01em;text-wrap:balance}
.lead{margin:0;font-size:22px;font-weight:600;max-width:48ch;line-height:1.35}
.agent{margin:10px 0 0;max-width:60ch}
.stamp{flex:none;margin:0;padding:10px 26px 12px;font-weight:700;font-size:58px;line-height:1;border:5px solid;border-radius:8px;outline:2px solid;outline-offset:4px;transform:rotate(-5deg)}
.release .stamp{color:var(--ok)}.block .stamp{color:var(--bad)}.hold .stamp{color:var(--wait)}
table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}
caption{text-align:left;padding-bottom:14px}
thead td:first-child{width:19%}thead td:last-child{width:14%}
thead th{text-align:left;font-weight:700;font-size:26px;line-height:1;padding:18px 18px 12px;color:var(--carbon);border-left:8px solid var(--desk)}
.p1{background:var(--white)}.p2{background:var(--canary)}.p3{background:var(--pink)}
tbody th{text-align:left;font-weight:600;padding:12px 16px 12px 0;vertical-align:top}
tbody td{padding:12px 18px;vertical-align:top;border-left:8px solid var(--desk);overflow-wrap:anywhere}
tbody .p1,tbody .p2,tbody .p3{color:var(--carbon);box-shadow:inset 0 1px #26337d33}
tbody td span{font:500 15.5px/1.55 "Spline Sans Mono",monospace}
tbody td i{font-style:normal;opacity:.75}
small{display:block;margin-top:4px;font-size:15px;line-height:1.4}
.mark{font-weight:600;padding-right:0!important}
.verified .mark{color:var(--ok)}.mismatch .mark{color:var(--bad)}.unproven .mark{color:var(--wait)}
.mismatch .p3{position:relative;left:18px;color:var(--red);background:#ffd3db}
.mismatch .p3 span{font-weight:500;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:4px}
.mismatch .mark{padding-left:34px}
.unproven .p3{background:repeating-linear-gradient(-45deg,#35525c 0 9px,#40616c 9px 18px);color:var(--desk-ink);box-shadow:inset 0 1px #eef4f333}
section{margin-top:72px}h2{font-size:36px;font-weight:700;line-height:1.05;margin:0 0 20px}
.shots{display:grid;grid-template-columns:1fr 1fr;gap:24px}
figure{margin:0;min-width:0}.frame{background:var(--white);padding:8px;aspect-ratio:1000/770;overflow:hidden}
.frame img{display:block;width:100%}.none{display:grid;place-items:center;color:var(--carbon);text-align:center}
figcaption{margin-top:12px;display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center}
#step{flex:1 1 200px}#scrub{flex:1 0 100%;accent-color:var(--canary);height:28px;margin:0}
button{font:600 16px Barlow,sans-serif;padding:9px 16px;border:0;border-radius:4px;background:var(--canary);color:var(--carbon);cursor:pointer}
:focus-visible{outline:3px solid var(--white);outline-offset:3px}
footer{margin:64px 0 56px;padding-top:20px;border-top:1px solid #eef4f355}
dl{display:flex;flex-wrap:wrap;gap:14px 40px;margin:0 0 14px}dt{font-size:15px}dd{margin:0;font:500 15px "Spline Sans Mono",monospace}
@media (prefers-reduced-motion:no-preference){
tbody .p3,thead .p3{animation:lay .55s cubic-bezier(.2,.8,.2,1) both}
.mismatch .p3{animation:lay .55s cubic-bezier(.2,.8,.2,1) both,slip .35s .6s cubic-bezier(.3,1.5,.5,1) backwards}
.stamp{animation:press .28s .85s cubic-bezier(.2,.8,.3,1) both}
@keyframes lay{from{transform:translateX(60px);opacity:0}}@keyframes slip{from{left:0}}@keyframes press{from{transform:rotate(-5deg) scale(1.5);opacity:0}}}
@media (max-width:760px){
header,main{padding-left:20px;padding-right:20px}header{flex-direction:column;align-items:flex-start;gap:28px;padding-top:36px}.stamp{font-size:42px;margin-left:8px}
thead{display:none}table,tbody,tr,th,td,caption{display:block;width:auto}tr{margin-bottom:26px}tbody th{padding:0 0 6px}
tbody td{border-left:0;padding:10px 14px}tbody .p1::before,tbody .p2::before,tbody .p3::before{content:attr(data-part);display:block;font-size:15px}
.mismatch .p3{left:10px}.mark,.mismatch .mark{padding:6px 0 0}.shots{grid-template-columns:1fr}}
`
