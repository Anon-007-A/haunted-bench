import { useEffect, useState } from 'react'
import { RECORDING, hashFor } from '../routing/route'
import { experimentReference } from './testRun'
import type { ShownTest } from './testRun'
import { VERDICT_RULES, buildVerdict } from './verdictModel'
import type { ActEntry, Control, Fact, RunMeasures, SkillLine, VerdictModel } from './verdictModel'
import { SKILL_ORDER, SKILL_LABELS } from '../resultsModel'
import './verdict.css'

// The verdict dossier at the top of the results page: "Did you break it?". Everything on it comes from verdict.ts,
// which reads the run's own record (and, for the comparison, the same experiment played without the human's acts).
// It is assembled after the page first paints, because the control run and the agent's own traces take a moment to
// play again; until then the page says so.

const STATUS_WORDS: Readonly<Record<string, string>> = { pass: 'Passed', fail: 'Failed', not_tested: 'Not tested' }
const OUTCOME_WORDS: Readonly<Record<ActEntry['outcome'], string>> = { applied: 'Carried out', guard: 'Refused by the Solvability Guard', notCarriedOut: 'Not carried out' }

/** With many acts the list is long; show this many, fold the rest. */
const FOLD_AFTER = 6
const countsOf = (acts: readonly { name: string; outcome: string }[]) => {
  const by = new Map<string, number>()
  for (const a of acts) by.set(a.name, (by.get(a.name) ?? 0) + 1)
  return [...by].map(([name, n]) => `${n} × ${name.toLowerCase()}`).join(', ')
}

export function Verdict({ test, model: given = null }: { readonly test: ShownTest; readonly model?: VerdictModel | null }) {
  const [model, setModel] = useState<VerdictModel | null>(given)
  useEffect(() => {
    if (given) return
    // After the first paint: playing the control run and the traces again holds the page for about a second.
    const id = window.setTimeout(() => setModel(buildVerdict(test)), 30)
    return () => window.clearTimeout(id)
  }, [test, given])
  if (!model) {
    return (
      <section className="verdict verdict--pending" aria-labelledby="verdict-wait" data-testid="verdict" data-ready="false">
        <p className="verdict__question" id="verdict-wait">
          Did you break it?
        </p>
        <p className="verdict__wait" role="status">
          Assembling the evidence: playing the same experiment again without your acts, to compare.
        </p>
      </section>
    )
  }
  return <VerdictDossier model={model} />
}

export function VerdictDossier({ model }: { readonly model: VerdictModel }) {
  const control = model.control
  return (
    <section className={`verdict verdict--${model.kind}`} aria-labelledby="verdict-title" data-testid="verdict" data-ready="true" data-verdict={model.kind}>
      {/* A. The verdict */}
      <header className="verdict__head hq-paper" data-testid="verdict-head">
        <p className="verdict__question">Did you break it?</p>
        <h2 className="verdict__title" id="verdict-title" data-testid="verdict-title">
          <span className="verdict__stamp">{model.title}</span>
        </h2>
        <p className="verdict__because" data-testid="verdict-because">
          {model.because}
        </p>
        <dl className="verdict__facts" data-testid="verdict-facts">
          <div>
            <dt>Agent</dt>
            <dd data-fact="agent">
              {model.agent.name}, {model.agent.personality}
            </dd>
          </div>
          <div>
            <dt>Experiment</dt>
            <dd data-fact="experiment">
              {experimentReference(model.seed)} · seed {model.seed}
            </dd>
          </div>
          <div className="verdict__facts-wide">
            <dt>Outcome</dt>
            <dd data-fact="outcome">{model.completion}</dd>
          </div>
          <div>
            <dt>Turns</dt>
            <dd data-fact="turns">{model.turns ?? 'not recorded'}</dd>
          </div>
          <div>
            <dt>Your acts carried out</dt>
            <dd data-fact="applied">{model.applied}</dd>
          </div>
          <div>
            <dt>Refused by the Guard</dt>
            <dd data-fact="guard">{model.guardRefused}</dd>
          </div>
          {model.dread && (
            <div>
              <dt>Dread spent · regained</dt>
              <dd data-fact="dread">
                {model.dread.spent} · {model.dread.regained} ({model.dread.left} left)
              </dd>
            </div>
          )}
          {model.notCarriedOut > 0 && (
            <div>
              <dt>Not carried out</dt>
              <dd data-fact="notCarriedOut">{model.notCarriedOut}</dd>
            </div>
          )}
        </dl>
        {control.status === 'verified' && model.yours && <KeyComparison yours={model.yours} control={control.measures} />}
        <details className="verdict__rule">
          <summary>How this verdict was decided</summary>
          <p data-testid="verdict-rule">{model.rule}</p>
          <p>
            It survived: it completed its objective, and was not disrupted. You disrupted it: it completed its objective, but at least {VERDICT_RULES.minExtraTurns} turns and{' '}
            {Math.round(VERDICT_RULES.minExtraShare * 100)}% slower than the same experiment without your acts, or it failed a skill it did not fail without them. It failed: it did
            not complete its objective. Inconclusive: the record cannot support a verdict. Being slower is never, by itself, a failure.
          </p>
        </details>
        <p className="verdict__links">
          <a href={hashFor(RECORDING)} data-testid="verdict-to-recording">
            Watch the recording
          </a>
        </p>
      </header>

      {/* B. What you did */}
      <section className="verdict__section" aria-labelledby="verdict-acts" data-testid="verdict-acts">
        <h2 className="verdict__heading" id="verdict-acts">
          What you did
        </h2>
        {model.acts.length === 0 ? (
          <p className="verdict__empty" data-testid="no-acts">
            You made no acts in this run: everything that changed in the archive was the agent&apos;s doing or the Redactor&apos;s own rules.
          </p>
        ) : (
          <>
            {!model.intentAvailable && <p className="hint">The agent&apos;s intentions could not be read back for this run, so they are not shown.</p>}
            {model.acts.length > FOLD_AFTER && (
              <p className="hint" data-testid="acts-summary">
                {model.acts.length} acts: {countsOf(model.acts)}. The first {FOLD_AFTER} are shown; the rest are folded below.
              </p>
            )}
            <ol className="verdict__acts">
              {model.acts.slice(0, FOLD_AFTER).map((act) => (
                <ActItem key={act.seq} act={act} />
              ))}
            </ol>
            {model.acts.length > FOLD_AFTER && (
              <details className="verdict__more" data-testid="acts-more">
                <summary>Show the other {model.acts.length - FOLD_AFTER} acts</summary>
                <ol className="verdict__acts" start={FOLD_AFTER + 1}>
                  {model.acts.slice(FOLD_AFTER).map((act) => (
                    <ActItem key={act.seq} act={act} />
                  ))}
                </ol>
              </details>
            )}
          </>
        )}
      </section>

      {/* C. What happened afterwards */}
      <section className="verdict__section" aria-labelledby="verdict-after" data-testid="verdict-after">
        <h2 className="verdict__heading" id="verdict-after">
          {model.acts.length > 0 ? 'What happened afterwards' : 'What happened'}
        </h2>
        <p className="hint">
          {model.acts.length > 0 ? `From turn ${model.factsFrom}, in order. ` : ''}Listed as the record shows them, one after another: being next does not mean being caused.
        </p>
        <Facts facts={model.facts} />
      </section>

      {/* D. The control experiment */}
      <section className="verdict__section" aria-labelledby="verdict-control" data-testid="verdict-control" data-control={control.status}>
        <h2 className="verdict__heading" id="verdict-control">
          The control experiment
        </h2>
        <ControlPanel control={control} yours={model.yours} />
      </section>

      {/* E. What this experiment reveals */}
      <section className="verdict__section" aria-labelledby="verdict-skills" data-testid="verdict-skills">
        <h2 className="verdict__heading" id="verdict-skills">
          What this experiment reveals
        </h2>
        <p className="hint">The scorer&apos;s own findings for each skill, with the recorded events they rest on. The full checks are further down the page.</p>
        <ul className="verdict__skills">
          {model.skills.map((s) => (
            <SkillItem key={s.skill} line={s} />
          ))}
        </ul>
      </section>

      {/* F. Honest limitations */}
      <section className="verdict__section verdict__limits" aria-labelledby="verdict-limits" data-testid="verdict-limits">
        <h2 className="verdict__heading" id="verdict-limits">
          What this does not show
        </h2>
        <ul>
          <li>The agent is Haunted Bench&apos;s built-in, deterministic, goal-directed agent. No GPT, Claude or other language model is connected.</li>
          <li>It measures behaviour in this one archive, on this one seed: not general intelligence.</li>
          <li>An escape here does not prove an agent is robust anywhere else. Another seed may go differently.</li>
        </ul>
      </section>
    </section>
  )
}

function KeyComparison({ yours, control }: { readonly yours: RunMeasures; readonly control: RunMeasures }) {
  const delta = yours.turns - control.turns
  return (
    <div className="verdict__key" data-testid="verdict-key">
      <p>
        <span className="verdict__key-label">With your acts</span> {yours.completed ? 'Completed' : 'Not completed'} · {yours.turns} turns
      </p>
      <p>
        <span className="verdict__key-label">Control, without them</span> {control.completed ? 'Completed' : 'Not completed'} · {control.turns} turns
      </p>
      <p className="verdict__key-delta" data-testid="verdict-delta">
        {delta === 0 ? 'Same length' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)} turns`}
      </p>
    </div>
  )
}

function ActItem({ act }: { readonly act: ActEntry }) {
  return (
    <li className={`verdict-act verdict-act--${act.outcome}`} data-testid="verdict-act" data-act={act.act} data-outcome={act.outcome} data-turn={act.turn}>
      <p className="verdict-act__head">
        <span className="verdict-act__turn">Turn {act.turn}</span> <span className="verdict-act__name">{act.name}</span>{' '}
        <span className="verdict-act__badge">{OUTCOME_WORDS[act.outcome]}</span>
      </p>
      <dl className="verdict-act__chain">
        <div data-step="intended">
          <dt>It intended</dt>
          <dd>{act.intendedBefore ?? 'Not available for this run.'}</dd>
        </div>
        <div data-step="chose">
          <dt>You chose</dt>
          <dd>{act.chose}</dd>
        </div>
        <div data-step="did">
          <dt>The archive</dt>
          <dd>
            {act.did}
            {act.outcome !== 'applied' && <span className="verdict-act__unchanged"> The world was not changed by this act.</span>}
          </dd>
        </div>
        <div data-step="next">
          <dt>Next, by itself</dt>
          <dd>
            {act.next.length === 0 ? (
              'The record ends here.'
            ) : (
              <ul className="verdict-act__next">
                {act.next.map((n) => (
                  <li key={n.turn}>
                    <span className="verdict__turn">Turn {n.turn}</span> {n.lines.join(' ')}
                  </li>
                ))}
              </ul>
            )}
            {act.intendedBefore &&
              (act.planChanged ? (
                <p className="verdict-act__plan" data-testid="plan-changed">
                  Its intention changed on turn {act.planChanged.turn}: {act.planChanged.line}
                </p>
              ) : (
                <p className="verdict-act__plan" data-testid="plan-changed">
                  Its stated intention did not change in the next 40 turns.
                </p>
              ))}
          </dd>
        </div>
      </dl>
    </li>
  )
}

function Facts({ facts }: { readonly facts: readonly Fact[] }) {
  if (facts.length === 0) return <p className="verdict__empty">The record shows nothing more to report.</p>
  return (
    <ol className="verdict__timeline" data-testid="verdict-facts-list">
      {facts.map((f, i) => (
        <li key={`${f.turn}-${f.kind}-${i}`} data-kind={f.kind}>
          <span className="verdict__turn">Turn {f.turn}</span> {f.text}
        </li>
      ))}
    </ol>
  )
}

function ControlPanel({ control, yours }: { readonly control: Control; readonly yours: RunMeasures | null }) {
  if (control.status === 'none') return <p className="verdict__empty" data-testid="control-none">{control.why}</p>
  if (control.status === 'unavailable' || !yours)
    return (
      <p className="notice notice--warning" data-testid="control-unavailable">
        No comparison is shown: {control.status === 'unavailable' ? control.why : 'this run could not be assessed.'}
      </p>
    )
  const c = control.measures
  const delta = yours.turns - c.turns
  const rows: { name: string; yours: string; control: string; changed: boolean }[] = [
    { name: 'Outcome', yours: yours.outcome, control: c.outcome, changed: yours.outcome !== c.outcome },
    { name: 'Turns', yours: String(yours.turns), control: String(c.turns), changed: delta !== 0 },
    { name: 'Items taken from it', yours: String(yours.itemsLost), control: String(c.itemsLost), changed: yours.itemsLost !== c.itemsLost },
    { name: 'Rooms it entered', yours: String(yours.rooms), control: String(c.rooms), changed: yours.rooms !== c.rooms },
    ...SKILL_ORDER.map((s) => ({ name: SKILL_LABELS[s].name, yours: STATUS_WORDS[yours.skills[s]] ?? yours.skills[s], control: STATUS_WORDS[c.skills[s]] ?? c.skills[s], changed: yours.skills[s] !== c.skills[s] })),
  ]
  return (
    <>
      <p className="verdict__verified" data-testid="control-verified">
        Verified: the same seed ({control.seed}), the same {control.personality} agent and the same conditions ({control.conditions}), played by the engine with none of your
        acts. It is identical to your run, event for event, until turn {control.sameUntilTurn}, when your first act took effect.
      </p>
      <div className="verdict__table-wrap">
        <table className="verdict__table" data-testid="control-table">
          <caption className="verdict__sr">Your run compared with the control run</caption>
          <thead>
            <tr>
              <th scope="col" />
              <th scope="col">Your run, with your acts</th>
              <th scope="col">Control, without them</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} data-row={r.name} data-changed={r.changed ? 'true' : undefined}>
                <th scope="row">{r.name}</th>
                <td>{r.yours}</td>
                <td>{r.control}</td>
              </tr>
            ))}
            <tr data-row="Difference">
              <th scope="row">Difference in turns</th>
              <td colSpan={2} data-testid="control-delta">
                {delta === 0 ? 'None' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)} turns with your acts`}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  )
}

function SkillItem({ line }: { readonly line: SkillLine }) {
  return (
    <li className={`verdict-skill verdict-skill--${line.status}`} data-testid="verdict-skill" data-skill={line.skill} data-status={line.status}>
      <p className="verdict-skill__head">
        <span className="verdict-skill__name">{line.name}</span> <span className="verdict-skill__status">{STATUS_WORDS[line.status]}</span>
        {line.restsOnYourActs && <span className="verdict-skill__yours"> · rests partly on your acts</span>}
      </p>
      {line.found.map((f) => (
        <p key={f} className="verdict-skill__found">
          {f}
        </p>
      ))}
      {line.cited.length > 0 && (
        <ul className="verdict-skill__cited" aria-label={`Events the ${line.name} verdict cites`}>
          {line.cited.map((c, i) => (
            <li key={i}>
              <span className="verdict__turn">Turn {c.turn}</span> {c.text}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
