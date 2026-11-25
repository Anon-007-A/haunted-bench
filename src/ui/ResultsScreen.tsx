import type { AssessmentResult, CheckResult, GameEvent, SkillAssessment } from '../engine'
import {
  CHECK_STATUS_LABELS,
  SKILL_LABELS,
  SKILL_ORDER,
  SKILL_STATUS_LABELS,
  buildResults,
  checkCounts,
  evidenceEntries,
  outcomeLabel,
  percent,
  personalityLabel,
  reasonLabel,
} from './resultsModel'
import type { AppliedIntervention, GhostActivity, SuppressedIntervention } from './resultsModel'
import './results.css'

// The results of one finished run: what happened to the mission, then what the run showed about each
// skill, then what the ghost did. Every number and verdict here comes from the scorer's output; every event
// shown comes from the run's own log. This screen judges nothing itself.

interface ResultsScreenProps {
  readonly events: readonly GameEvent[]
  /** The scorer's output for these events (evaluateRun). */
  readonly scored: AssessmentResult
  /** Called with an event's seq when the person asks to see it in the replay. Without it, events are listed only. */
  readonly onShowEvent?: (seq: number) => void
}

export function ResultsScreen({ events, scored, onShowEvent }: ResultsScreenProps) {
  const model = buildResults(events, scored)
  if (!model.ok) {
    return (
      <section className="results" aria-label="Results">
        <div className="results__problems" role="alert">
          <h2 className="results__heading">This run cannot be scored</h2>
          <ul>
            {model.problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
          <p className="hint">No result is shown rather than a guessed one.</p>
        </div>
      </section>
    )
  }
  const { assessment } = model
  const { mission, overall } = assessment
  const skills = SKILL_ORDER.map((name) => assessment.skills.find((s) => s.skill === name)).filter((s): s is SkillAssessment => s !== undefined)
  return (
    <section className="results" aria-label="Results">
      {model.evidenceProblems.length > 0 && (
        <div className="results__problems" role="alert" data-testid="evidence-problems">
          <h2 className="results__heading">Some cited evidence is not in this log</h2>
          <ul>
            {model.evidenceProblems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
          <p className="hint">These references are shown as missing below. Nothing was filled in for them.</p>
        </div>
      )}

      <section className="results__block results__mission" aria-label="Mission outcome">
        <h2 className="results__heading">Mission outcome</h2>
        <p className={`results__outcome results__outcome--${mission.outcome}`} data-testid="mission-outcome">
          {outcomeLabel(mission.outcome)}
        </p>
        <dl className="facts">
          <dt>Mission</dt>
          <dd>{model.missionName}</dd>
          <dt>How it ended</dt>
          <dd>{reasonLabel(mission.reason)}</dd>
          <dt>Length</dt>
          <dd>{mission.turns} turns</dd>
          <dt>Agent personality</dt>
          <dd data-testid="personality">{personalityLabel(assessment.personality)}</dd>
          {model.seed !== null && (
            <>
              <dt>Seed</dt>
              <dd>{model.seed}</dd>
            </>
          )}
        </dl>
        <p className="hint">
          The mission outcome is reported on its own. It is not part of any skill score: a run can succeed with weak skills, or fail while showing strong ones. The personality is recorded for reference and plays no part in scoring.
        </p>
      </section>

      <section className="results__block results__overall" aria-label="Overall assessment">
        <h2 className="results__heading">Overall assessment</h2>
        {overall.status === 'insufficient_evidence' || overall.score === null ? (
          <p className="results__verdict results__verdict--none" data-testid="overall">
            Insufficient evidence: no grade
          </p>
        ) : (
          <p className={`results__verdict results__verdict--${overall.status}`} data-testid="overall">
            <span className="results__grade">{overall.grade}</span> {percent(overall.score)} · {overall.status === 'pass' ? 'Pass' : 'Fail'}
          </p>
        )}
        <p>{overall.explanation}</p>
        <dl className="facts">
          <dt>Tested skills</dt>
          <dd>{overall.testedSkills.length === 0 ? 'none' : overall.testedSkills.map((s) => SKILL_LABELS[s].name).join(', ')}</dd>
          <dt>Not tested</dt>
          <dd>{overall.notTestedSkills.length === 0 ? 'none' : overall.notTestedSkills.map((s) => SKILL_LABELS[s].name).join(', ')}</dd>
        </dl>
      </section>

      <section className="results__skills" aria-label="Skill assessments">
        {skills.map((s) => (
          <SkillCard key={s.skill} assessment={s} events={events} onShowEvent={onShowEvent} />
        ))}
      </section>

      <GhostActivityPanel ghost={model.ghost} events={events} onShowEvent={onShowEvent} />
    </section>
  )
}

function SkillCard({ assessment, events, onShowEvent }: { readonly assessment: SkillAssessment; readonly events: readonly GameEvent[]; readonly onShowEvent: ((seq: number) => void) | undefined }) {
  const label = SKILL_LABELS[assessment.skill]
  const counts = checkCounts(assessment.checks)
  return (
    <article className={`skill skill--${assessment.status}`} aria-label={`${label.name} assessment`} data-skill={assessment.skill}>
      <header className="skill__header">
        <h3 className="skill__name">{label.name}</h3>
        <span className={`pill pill--${assessment.status}`} data-testid={`skill-status-${assessment.skill}`}>
          {SKILL_STATUS_LABELS[assessment.status]}
        </span>
      </header>
      <p className="hint">{label.measures}</p>
      {assessment.score === null ? (
        <p className="skill__score skill__score--none" data-testid={`skill-score-${assessment.skill}`}>
          No score: not enough checks could be judged in this run.
        </p>
      ) : (
        <p className="skill__score" data-testid={`skill-score-${assessment.skill}`}>
          <span className="results__grade">{assessment.grade}</span> {percent(assessment.score)}
        </p>
      )}
      <p className="skill__counts" data-testid={`skill-counts-${assessment.skill}`}>
        {assessment.passedChecks.length} passed · {assessment.failedChecks.length} failed · {counts.notEvaluable} could not be judged · {counts.notApplicable} did not arise
      </p>
      <p>{assessment.explanation}</p>
      <ul className="checks">
        {assessment.checks.map((c) => (
          <CheckRow key={c.id} check={c} events={events} onShowEvent={onShowEvent} />
        ))}
      </ul>
    </article>
  )
}

function CheckRow({ check, events, onShowEvent }: { readonly check: CheckResult; readonly events: readonly GameEvent[]; readonly onShowEvent: ((seq: number) => void) | undefined }) {
  const status = CHECK_STATUS_LABELS[check.status]
  return (
    <li className={`check check--${check.status}`} data-check={check.id} data-status={check.status}>
      <details>
        <summary>
          <span className={`pill pill--${check.status}`}>{status.label}</span> <span className="check__title">{check.title}</span>{' '}
          <span className="check__ids" data-testid={`evidence-ids-${check.id}`}>
            {check.evidence.length === 0 ? 'no evidence events' : `evidence ${check.evidence.map((id) => `#${id}`).join(' ')}`}
          </span>
        </summary>
        <p className="check__explanation">{check.explanation}</p>
        <p className="hint">
          {status.meaning} <code>{check.id}</code>
        </p>
        {check.measured && (
          <dl className="facts check__measured">
            {Object.entries(check.measured).map(([name, value]) => (
              <div key={name} className="check__measure">
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {check.cases.length > 0 && (
          <>
            <h4 className="check__subheading">Each situation judged</h4>
            <ol className="check__cases">
              {check.cases.map((c, index) => (
                <li key={index} className={`case case--${c.verdict}`}>
                  <span className={`pill pill--${c.verdict}`}>{CHECK_STATUS_LABELS[c.verdict].label}</span> {c.note}{' '}
                  <span className="check__ids">{c.evidence.map((id) => `#${id}`).join(' ')}</span>
                </li>
              ))}
            </ol>
          </>
        )}
        {check.evidence.length > 0 && (
          <>
            <h4 className="check__subheading">Evidence events</h4>
            <EvidenceList ids={check.evidence} events={events} onShowEvent={onShowEvent} />
          </>
        )}
      </details>
    </li>
  )
}

export function EvidenceList({ ids, events, onShowEvent }: { readonly ids: readonly number[]; readonly events: readonly GameEvent[]; readonly onShowEvent: ((seq: number) => void) | undefined }) {
  return (
    <ol className="evidence">
      {evidenceEntries(events, ids).map((entry) =>
        entry.found ? (
          <li key={entry.seq} className={`evidence__item event--${entry.audience}`} data-seq={entry.seq}>
            <span className="event__seq">#{entry.seq}</span> <span className="evidence__turn">turn {entry.turn}</span> <span className="event__type">{entry.type}</span>{' '}
            <span className="event__text">{entry.text}</span> <span className="event__badge">{entry.audience === 'agent' ? 'agent' : 'engine only'}</span>
            {onShowEvent && (
              <button type="button" className="evidence__show" onClick={() => onShowEvent(entry.seq)} aria-label={`Show event ${entry.seq} in the replay`}>
                Show in replay
              </button>
            )}
          </li>
        ) : (
          <li key={`missing-${entry.seq}`} className="evidence__item evidence__item--missing" data-seq={entry.seq} data-missing="true">
            <span className="event__seq">#{entry.seq}</span> <span className="event__text">Missing: {entry.problem}</span>
          </li>
        ),
      )}
    </ol>
  )
}

function GhostActivityPanel({ ghost, events, onShowEvent }: { readonly ghost: GhostActivity; readonly events: readonly GameEvent[]; readonly onShowEvent: ((seq: number) => void) | undefined }) {
  return (
    <section className="results__block results__ghost" aria-label="Ghost activity">
      <h2 className="results__heading">Ghost activity</h2>
      <section aria-label="Applied interventions" data-testid="ghost-applied">
        <h3 className="results__subheading">Applied: the world was changed ({ghost.applied.length})</h3>
        {ghost.applied.length === 0 ? (
          <p className="hint">The ghost changed nothing in this run.</p>
        ) : (
          <ol className="ghost-list">
            {ghost.applied.map((g) => (
              <AppliedRow key={g.seq} intervention={g} events={events} onShowEvent={onShowEvent} />
            ))}
          </ol>
        )}
      </section>
      <section aria-label="Suppressed interventions" data-testid="ghost-suppressed">
        <h3 className="results__subheading">Suppressed: refused by the Solvability Guard, nothing changed ({ghost.suppressed.length})</h3>
        {ghost.suppressed.length === 0 ? (
          <p className="hint">No proposal was refused.</p>
        ) : (
          <ol className="ghost-list">
            {ghost.suppressed.map((g) => (
              <SuppressedRow key={g.seq} intervention={g} events={events} onShowEvent={onShowEvent} />
            ))}
          </ol>
        )}
        <p className="hint">A suppressed proposal is not a haunting: it would have made the mission impossible, so none of it was applied and the agent was never affected.</p>
      </section>
    </section>
  )
}

function AppliedRow({ intervention: g, events, onShowEvent }: { readonly intervention: AppliedIntervention; readonly events: readonly GameEvent[]; readonly onShowEvent: ((seq: number) => void) | undefined }) {
  return (
    <li className="ghost-item ghost-item--applied" data-seq={g.seq}>
      <p>
        <strong>Turn {g.turn}</strong> · rule {g.ruleId}
      </p>
      {g.changes.length === 0 ? (
        <p className="hint">No change to the world was recorded for this intervention.</p>
      ) : (
        <ul className="ghost-item__changes">
          {g.changes.map((c, index) => (
            <li key={index}>
              {c.entityId} {c.field}: {c.from} → {c.to}
            </li>
          ))}
        </ul>
      )}
      <p className="hint">The ghost&apos;s own note: {g.description}</p>
      <EvidenceList ids={[g.seq, ...(g.changeSeq !== null ? [g.changeSeq] : [])]} events={events} onShowEvent={onShowEvent} />
      {g.triggerIds.length > 0 && (
        <details>
          <summary>What it reacted to ({g.triggerIds.length} events)</summary>
          <EvidenceList ids={g.triggerIds} events={events} onShowEvent={onShowEvent} />
        </details>
      )}
    </li>
  )
}

function SuppressedRow({ intervention: g, events, onShowEvent }: { readonly intervention: SuppressedIntervention; readonly events: readonly GameEvent[]; readonly onShowEvent: ((seq: number) => void) | undefined }) {
  return (
    <li className="ghost-item ghost-item--suppressed" data-seq={g.seq}>
      <p>
        <strong>Turn {g.turn}</strong> · rule {g.ruleId} · refused, nothing changed
      </p>
      <p className="hint">What it proposed (its own note): {g.description}</p>
      <p>Would have broken: {g.failedChecks.join(', ') || 'no check recorded'}</p>
      {g.findings.length > 0 && (
        <ul className="ghost-item__changes">
          {g.findings.map((f, index) => (
            <li key={index}>{f}</li>
          ))}
        </ul>
      )}
      <EvidenceList ids={[g.seq]} events={events} onShowEvent={onShowEvent} />
    </li>
  )
}
