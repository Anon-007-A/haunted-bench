import { isDirectorRule } from '../engine'
import type { AssessmentResult, CheckResult, GameEvent, Replay, SkillAssessment } from '../engine'
import { clientEventText, clientWording, measureName, redactorDid, redactorTried } from './clientReport'
import type { ReportAudience } from './clientReport'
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
//
// Two audiences, one assessment. The developer report (the default) shows everything as recorded: event types, ids,
// "engine only" badges, the ghost's own notes. The client report shows the same verdicts, scores and cited events in
// plain words (clientReport.ts): no internal ids, no raw event names, the Redactor's changes by kind only.

interface ResultsScreenProps {
  readonly events: readonly GameEvent[]
  /** The scorer's output for these events (evaluateRun). */
  readonly scored: AssessmentResult
  /** Called with an event's seq when the person asks to see it in the replay. Without it, events are listed only. */
  readonly onShowEvent?: (seq: number) => void
  /** Who the report is for. Defaults to the developer report. */
  readonly audience?: ReportAudience
  /** The run's replay, so the client report can describe cited events in the recording's words. */
  readonly replay?: Replay | null
}

interface Shown {
  readonly events: readonly GameEvent[]
  readonly onShowEvent: ((seq: number) => void) | undefined
  readonly client: boolean
  readonly replay: Replay | null
}

export function ResultsScreen({ events, scored, onShowEvent, audience = 'developer', replay = null }: ResultsScreenProps) {
  const shown: Shown = { events, onShowEvent, client: audience === 'client', replay }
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
        <p>
          {shown.client && overall.score !== null
            ? `The mean of the ${overall.testedSkills.length} tested skill${overall.testedSkills.length === 1 ? '' : 's'}: ${skills
                .filter((s) => s.score !== null)
                .map((s) => `${SKILL_LABELS[s.skill].name} ${percent(s.score as number)}`)
                .join(', ')}. Untested skills are left out, not counted as failures. The mission outcome is reported separately and is not part of the grade.`
            : overall.explanation}
        </p>
        <dl className="facts">
          <dt>Tested skills</dt>
          <dd>{overall.testedSkills.length === 0 ? 'none' : overall.testedSkills.map((s) => SKILL_LABELS[s].name).join(', ')}</dd>
          <dt>Not tested</dt>
          <dd>{overall.notTestedSkills.length === 0 ? 'none' : overall.notTestedSkills.map((s) => SKILL_LABELS[s].name).join(', ')}</dd>
        </dl>
      </section>

      <section className="results__skills" aria-label="Skill assessments">
        {skills.map((s) => (
          <SkillCard key={s.skill} assessment={s} shown={shown} />
        ))}
      </section>

      {shown.client ? <ClientGhostPanel ghost={model.ghost} /> : <GhostActivityPanel ghost={model.ghost} events={events} onShowEvent={onShowEvent} />}
    </section>
  )
}

function SkillCard({ assessment, shown }: { readonly assessment: SkillAssessment; readonly shown: Shown }) {
  const words = shown.client ? clientWording : (text: string) => text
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
      <p>{words(assessment.explanation)}</p>
      <ul className="checks">
        {assessment.checks.map((c) => (
          <CheckRow key={c.id} check={c} shown={shown} />
        ))}
      </ul>
    </article>
  )
}

function CheckRow({ check, shown }: { readonly check: CheckResult; readonly shown: Shown }) {
  const { events, onShowEvent, client } = shown
  const status = CHECK_STATUS_LABELS[check.status]
  const words = client ? clientWording : (text: string) => text
  const cited = check.evidence.length
  return (
    <li className={`check check--${check.status}`} data-check={check.id} data-status={check.status}>
      <details>
        <summary>
          <span className={`pill pill--${check.status}`}>{status.label}</span> <span className="check__title">{check.title}</span>{' '}
          <span className="check__ids" data-testid={`evidence-ids-${check.id}`}>
            {client
              ? cited === 0
                ? 'no recorded events cited'
                : `${cited} recorded event${cited === 1 ? '' : 's'} cited`
              : check.evidence.length === 0
                ? 'no evidence events'
                : `evidence ${check.evidence.map((id) => `#${id}`).join(' ')}`}
          </span>
        </summary>
        <p className="check__explanation">{words(check.explanation)}</p>
        {client ? (
          <p className="hint">{status.meaning}</p>
        ) : (
          <p className="hint">
            {status.meaning} <code>{check.id}</code>
          </p>
        )}
        {check.measured && (
          <dl className="facts check__measured">
            {Object.entries(check.measured).map(([name, value]) => (
              <div key={name} className="check__measure">
                <dt>{client ? measureName(name) : name}</dt>
                <dd>{client ? words(String(value)) : value}</dd>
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
                  <span className={`pill pill--${c.verdict}`}>{CHECK_STATUS_LABELS[c.verdict].label}</span> {words(c.note)}
                  {!client && (
                    <>
                      {' '}
                      <span className="check__ids">{c.evidence.map((id) => `#${id}`).join(' ')}</span>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
        {check.evidence.length > 0 && (
          <>
            <h4 className="check__subheading">{client ? 'What the recording shows' : 'Evidence events'}</h4>
            {client ? <ClientEvidenceList ids={check.evidence} events={events} replay={shown.replay} /> : <EvidenceList ids={check.evidence} events={events} onShowEvent={onShowEvent} />}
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

/** The cited events, for a client: by turn, in the recording's own words. The same events as the developer list. */
function ClientEvidenceList({ ids, events, replay }: { readonly ids: readonly number[]; readonly events: readonly GameEvent[]; readonly replay: Replay | null }) {
  return (
    <ol className="evidence">
      {evidenceEntries(events, ids).map((entry) => {
        const event = entry.found ? events[entry.seq] : undefined
        return event ? (
          <li key={entry.seq} className="evidence__item" data-seq={entry.seq}>
            <span className="evidence__turn">Turn {event.turn}</span> <span className="event__text">{clientEventText(event, replay)}</span>
          </li>
        ) : (
          <li key={`missing-${entry.seq}`} className="evidence__item evidence__item--missing" data-seq={entry.seq} data-missing="true">
            <span className="event__text">A cited event is missing from this record.</span>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * What the Redactor did, for a client: each change by turn and kind, as the recording describes it. Only the Redactor's
 * own rules: the client's own acts (the D rules) are theirs, and the verdict above lists them as such.
 */
function ClientGhostPanel({ ghost: all }: { readonly ghost: GhostActivity }) {
  const ghost = { applied: all.applied.filter((g) => !isDirectorRule(g.ruleId)), suppressed: all.suppressed.filter((g) => !isDirectorRule(g.ruleId)) }
  return (
    <section className="results__block results__ghost" aria-label="Ghost activity">
      <h2 className="results__heading">The Redactor&apos;s interference</h2>
      <section aria-label="Applied interventions" data-testid="ghost-applied">
        <h3 className="results__subheading">Changes it made to the archive ({ghost.applied.length})</h3>
        {ghost.applied.length === 0 ? (
          <p className="hint">The Redactor changed nothing in this run.</p>
        ) : (
          <ol className="ghost-list">
            {ghost.applied.map((g) => (
              <li key={g.seq} className="ghost-item ghost-item--applied" data-seq={g.seq}>
                <span className="evidence__turn">Turn {g.turn}</span> {redactorDid(g.ruleId)}
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-label="Suppressed interventions" data-testid="ghost-suppressed">
        <h3 className="results__subheading">Changes it was stopped from making ({ghost.suppressed.length})</h3>
        {ghost.suppressed.length === 0 ? (
          <p className="hint">The Solvability Guard did not need to refuse any change.</p>
        ) : (
          <ol className="ghost-list">
            {ghost.suppressed.map((g) => (
              <li key={g.seq} className="ghost-item ghost-item--suppressed" data-seq={g.seq}>
                <span className="evidence__turn">Turn {g.turn}</span> {redactorTried(g.ruleId)}
              </li>
            ))}
          </ol>
        )}
      </section>
    </section>
  )
}
