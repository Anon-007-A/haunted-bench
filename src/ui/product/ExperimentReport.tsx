import { useMemo } from 'react'
import type { RunAssessment, SkillName } from '../../engine'
import { prepareRun, playRun } from '../runs'
import { DIRECTOR_ACTS, planSummary, readPlan } from './experimentDesign'
import { compareRuns, comparisonVerdict, experimentOf, skillsResting, tallyActors } from './experimentRecord'
import { experimentReference } from './testRun'
import type { PlayRun, ShownTest } from './testRun'
import './experiment.css'

// The experiment record on the results page, before the skill-by-skill report: the conditions the human set, who
// changed the archive (the agent, the Redactor, the Director), what the agent did after the Director's intervention,
// and the same experiment without that intervention, for comparison. Everything comes from the event log; the
// comparison is the engine playing the same seed, agent and conditions again without the request.

const SKILL_NAMES: Readonly<Record<SkillName, string>> = { memory: 'Memory', planning: 'Planning', adaptability: 'Adaptability', recovery: 'Recovery' }
const STATUS_WORDS: Readonly<Record<string, string>> = { pass: 'passed', fail: 'failed', not_tested: 'not tested' }

export function ExperimentReport({ test, play = playRun }: { readonly test: ShownTest; readonly play?: PlayRun }) {
  const replay = test.run.replay
  const scored = test.run.scored
  const experiment = experimentOf(test.run.events)
  const tally = useMemo(() => (replay ? tallyActors(replay) : null), [replay])
  const director = tally?.director ?? null
  // The counterfactual: only worth playing when the human intervened.
  const without = useMemo(() => {
    if (!director || !scored.ok) return null
    try {
      const events = play(test.reference.seed, test.agent.personality, true, { plan: experiment.plan, requests: [] })
      const run = prepareRun(events)
      return run.scored.ok ? run.scored : null
    } catch {
      return null
    }
  }, [director, scored, play, test.reference.seed, test.agent.personality, experiment.plan])
  if (!replay || !tally || !scored.ok) return null
  const assessment: RunAssessment = scored
  const resting = skillsResting(assessment, director)
  const comparison = without ? compareRuns(assessment, without) : null
  return (
    <section className="exp-report" aria-labelledby="exp-report-title" data-testid="experiment-report" data-modified={director ? 'director' : 'none'}>
      <header className="exp-report__header">
        <p className="exp-report__ref mission-card__ref">Experiment {experimentReference(test.reference.seed)}</p>
        <h2 className="exp-report__title" id="exp-report-title">
          The experiment record
        </h2>
        <p className="exp-report__conditions" data-testid="report-conditions">
          Conditions you set: <strong>{planSummary(experiment.plan)}</strong>. Challenging: {readPlan(experiment.plan).challenges.join(', ')}.
        </p>
        {director && (
          <p className="exp-report__stamp" data-testid="report-modified">
            Director-modified: one disruption in this run was yours, not the Redactor’s.
          </p>
        )}
      </header>

      <div className="exp-report__actors">
        <section className="exp-report__actor exp-report__actor--agent" aria-label="What the agent did">
          <h3 className="exp-report__actor-name">The agent</h3>
          <p>
            {tally.agent.actions} actions chosen, {tally.agent.refused} refused by the engine. Walked into {tally.agent.rooms.length} rooms: {tally.agent.rooms.join(', ')}. Picked up{' '}
            {tally.agent.itemsTaken} item{tally.agent.itemsTaken === 1 ? '' : 's'}.
          </p>
        </section>
        <section className="exp-report__actor exp-report__actor--redactor" aria-label="What the Redactor did">
          <h3 className="exp-report__actor-name">The Redactor</h3>
          {tally.redactor.changes.length === 0 ? (
            <p>Changed nothing{experiment.plan.rules.length === 0 ? ': every rule was switched off' : ''}.</p>
          ) : (
            <ul>
              {tally.redactor.changes.map((change) => (
                <li key={change.ruleId}>
                  {change.count} × {change.did}
                </li>
              ))}
            </ul>
          )}
          {tally.redactor.refused > 0 && <p className="hint">{tally.redactor.refused} more refused by the Solvability Guard.</p>}
        </section>
        <section className="exp-report__actor exp-report__actor--director" aria-label="What you did" data-testid="report-director">
          <h3 className="exp-report__actor-name">You, the Director</h3>
          {director ? (
            <p>
              Turn {director.turn}: {DIRECTOR_ACTS[director.act].name}. {director.applied ? 'It changed the archive.' : 'The Solvability Guard refused it: nothing changed.'}
            </p>
          ) : (
            <p>You did not intervene. Every disruption in this run came from the Redactor’s rules.</p>
          )}
        </section>
      </div>

      {director && (
        <section className="exp-report__after" aria-labelledby="exp-after-title" data-testid="report-after">
          <h3 className="exp-report__subtitle" id="exp-after-title">
            After your intervention
          </h3>
          <p className="hint">What the agent did next, as recorded. It was not told about your intervention; it could only find out by looking.</p>
          <ol className="exp-report__turns">
            {director.after.map((entry) => (
              <li key={entry.turn}>
                <span className="exp-report__turn">Turn {entry.turn}</span> {entry.lines.join(' ')}
              </li>
            ))}
          </ol>
          {resting.length > 0 ? (
            <p data-testid="report-resting">
              The {resting.map((s) => SKILL_NAMES[s]).join(' and ')} verdict{resting.length === 1 ? ' rests' : 's rest'} partly on your intervention: they judge how the agent responded to a change you made.
            </p>
          ) : (
            <p data-testid="report-resting">No skill verdict cites your intervention’s events.</p>
          )}
        </section>
      )}

      {comparison && (
        <section className="exp-report__compare" aria-labelledby="exp-compare-title" data-testid="report-compare">
          <h3 className="exp-report__subtitle" id="exp-compare-title">
            The same experiment without your intervention
          </h3>
          <p className="hint">Same seed, same agent, same conditions, played again by the engine without your request. The difference is what your intervention changed.</p>
          <p className="exp-report__verdict" data-testid="report-verdict">
            {comparisonVerdict(comparison)}
          </p>
          <table className="exp-report__table">
            <thead>
              <tr>
                <th scope="col" />
                <th scope="col">With your intervention</th>
                <th scope="col">Without it</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Mission</th>
                <td>{comparison.outcome.with}</td>
                <td>{comparison.outcome.without}</td>
              </tr>
              <tr>
                <th scope="row">Turns</th>
                <td>{comparison.turns.with}</td>
                <td>{comparison.turns.without}</td>
              </tr>
              {comparison.skills.map((row) => (
                <tr key={row.skill} data-changed={row.with !== row.without ? '' : undefined}>
                  <th scope="row">{SKILL_NAMES[row.skill]}</th>
                  <td>{STATUS_WORDS[row.with] ?? row.with}</td>
                  <td>{STATUS_WORDS[row.without] ?? row.without}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p className="hint exp-report__limits">
        This is one seed of one experiment with Haunted Bench’s built-in reference agent. The verdicts below rest on the events they cite; they say what happened in this run, not what the agent would do
        every time.
      </p>
    </section>
  )
}
