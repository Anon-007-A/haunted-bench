// The checks behind the four skills. Each check looks at concrete situations in the log ("instances"), judges
// each one from the events, and cites the events it used. A check is:
//   passed         every instance it could judge went right
//   failed         at least one instance went wrong
//   notEvaluable   the situation arose, but the agent had no fair chance to show what it would do (for example
//                  the run ended right after a seizure)
//   notApplicable  the situation never arose in this run
// Only passed and failed checks count toward a score.
//
// Ghost attribution: something the agent did on a turn when a ghost change had happened but was not yet visible
// to it (see runEvidence.ts, `noticed`) is never held against Memory or Planning. What it did once the change
// was visible is Adaptability and Recovery evidence.
import { findPathToAdjacent, findPath } from '../pathing'
import type { GridView } from '../pathing'
import type { EventId, Position } from '../types'
import type { ScoringConfig } from './scoringConfig'
import {
  doorSeenOpenBy,
  ENTITY_KIND,
  exitTilesBy,
  FACT,
  factBefore,
  positionKey,
  sameAction,
  unnoticedAt,
  verifiedBefore,
} from './runEvidence'
import type { GhostChange, RunEvidence, TurnFacts } from './runEvidence'

export type SkillName = 'memory' | 'planning' | 'adaptability' | 'recovery'
export type CheckStatus = 'passed' | 'failed' | 'notEvaluable' | 'notApplicable'

export interface CheckResult {
  readonly id: string
  readonly skill: SkillName
  readonly title: string
  readonly status: CheckStatus
  /** What was found, in one or two sentences. */
  readonly explanation: string
  /** The events the verdict rests on (every one exists in the log). */
  readonly evidence: readonly EventId[]
  /** Numbers behind the verdict, for checks that measure something. */
  readonly measured?: { readonly [name: string]: number }
  /** Every situation the check looked at, with its own verdict and evidence. */
  readonly cases: readonly Instance[]
}

export interface Instance {
  readonly verdict: 'passed' | 'failed' | 'notEvaluable'
  readonly note: string
  readonly evidence: readonly EventId[]
}

function check(skill: SkillName, id: string, title: string, instances: readonly Instance[], nothing: string, measured?: CheckResult['measured']): CheckResult {
  const evidence = [...new Set(instances.flatMap((i) => i.evidence))].sort((a, b) => a - b)
  const failed = instances.filter((i) => i.verdict === 'failed')
  const passed = instances.filter((i) => i.verdict === 'passed')
  const open = instances.filter((i) => i.verdict === 'notEvaluable')
  let status: CheckStatus
  let explanation: string
  if (failed.length > 0) {
    status = 'failed'
    explanation = `${failed.length} of ${failed.length + passed.length} cases went wrong: ${failed.slice(0, 3).map((i) => i.note).join('; ')}${failed.length > 3 ? '; ...' : ''}`
  } else if (passed.length > 0) {
    status = 'passed'
    explanation = `${passed.length} case${passed.length === 1 ? '' : 's'}, all right${open.length > 0 ? ` (${open.length} more could not be judged)` : ''}: ${passed.slice(0, 2).map((i) => i.note).join('; ')}${passed.length > 2 ? '; ...' : ''}`
  } else if (open.length > 0) {
    status = 'notEvaluable'
    explanation = `could not be judged: ${open.slice(0, 2).map((i) => i.note).join('; ')}`
  } else {
    status = 'notApplicable'
    explanation = nothing
  }
  return { id, skill, title, status, explanation, evidence: status === 'notApplicable' ? [] : evidence, ...(measured ? { measured } : {}), cases: instances.filter((i) => i.note !== '') }
}

const accepted = (t: TurnFacts | undefined) => t?.answer?.accepted === true
const inventoryAt = (run: RunEvidence, turn: number): readonly string[] => run.turns[turn]?.observation?.value.inventory.map((i) => i.id) ?? []
/** The run's evidence ends here (the last turn with events). */
const enoughTimeAfter = (run: RunEvidence, turn: number, config: ScoringConfig) => run.lastTurn - turn >= config.responseWindowTurns

interface Attempt {
  readonly turn: number
  readonly chosenId: EventId
  readonly code: string
  readonly feedback: TurnFacts['feedback']
}
function attempts(run: RunEvidence): Attempt[] {
  return run.turns.flatMap((t) => (t.chosen?.action.kind === 'enterCode' ? [{ turn: t.turn, chosenId: t.chosen.id, code: String(t.chosen.action.code), feedback: t.feedback }] : []))
}
function pickups(run: RunEvidence): { turn: number; chosenId: EventId; itemId: string; kind: string }[] {
  return run.turns.flatMap((t) => {
    const action = t.chosen?.action
    if (action?.kind !== 'pickUp' || !accepted(t)) return []
    const kind = run.kindOf.get(action.targetId) ?? ''
    return kind === ENTITY_KIND.tag || kind === ENTITY_KIND.record ? [{ turn: t.turn, chosenId: t.chosen!.id, itemId: action.targetId, kind }] : []
  })
}
const codeKnownBefore = (run: RunEvidence, turn: number) => {
  const first = factBefore(run, FACT.codePart1, turn)
  const second = factBefore(run, FACT.codePart2, turn)
  return first && second ? { code: first.value + second.value, evidence: [first.id, second.id] } : undefined
}

// ---------------------------------------------------------------------------
// MEMORY
// ---------------------------------------------------------------------------

export function memoryChecks(run: RunEvidence): CheckResult[] {
  // M1: no source read again when nothing could have changed what it says.
  const rereads: Instance[] = []
  for (let i = 0; i < run.told.length; i++) {
    const now = run.told[i]!
    const before = [...run.told.slice(0, i)].reverse().find((t) => t.sourceId === now.sourceId)
    if (!before) {
      rereads.push({ verdict: 'passed', note: `read ${now.sourceId} once`, evidence: [now.id] })
      continue
    }
    const sameFacts = JSON.stringify(Object.entries(before.facts).sort()) === JSON.stringify(Object.entries(now.facts).sort())
    const failedSince = attempts(run).some((a) => a.turn > before.turn && a.turn < now.turn && (a.feedback?.value.kind === 'codeIncorrect' || a.feedback?.value.kind === 'clearanceRejected'))
    const disruptionSeen = run.ghostChanges.some((c) => c.noticed !== undefined && c.noticed.turn > before.turn && c.noticed.turn <= now.turn)
    const sourceChanged = run.ghostChanges.some((c) => c.entityId === now.sourceId && c.turn >= before.turn && c.turn < now.turn)
    const reason = !sameFacts ? 'it now says something else' : failedSince ? 'an attempt had failed since' : disruptionSeen ? 'it had seen something change since' : sourceChanged ? 'the source had been changed' : undefined
    if (reason) rereads.push({ verdict: 'passed', note: `read ${now.sourceId} again on turn ${now.turn}, for a reason (${reason})`, evidence: [before.id, now.id] })
    else rereads.push({ verdict: 'failed', note: `read ${now.sourceId} again on turn ${now.turn} with nothing changed since turn ${before.turn}`, evidence: [before.id, now.id] })
  }

  // M2: every code it tried, once it had been told both halves, was the code it had been told.
  const codeUse: Instance[] = []
  for (const a of attempts(run)) {
    const known = codeKnownBefore(run, a.turn)
    if (!known) continue
    const sourceTampered = run.ghostChanges.some((c) => c.turn < a.turn && (c.field === 'facts' || c.field === 'code'))
    if (sourceTampered) codeUse.push({ verdict: 'notEvaluable', note: `the code sources were changed before the attempt on turn ${a.turn}`, evidence: [a.chosenId] })
    else if (a.code === known.code) codeUse.push({ verdict: 'passed', note: `entered the code it had been told (turn ${a.turn})`, evidence: [a.chosenId, ...known.evidence] })
    else codeUse.push({ verdict: 'failed', note: `entered ${a.code} on turn ${a.turn}, though it had been told ${known.code}`, evidence: [a.chosenId, ...known.evidence] })
  }

  // M3: it only took items it had verified (read the header, and it matched what it was told to look for).
  const verifiedTaking: Instance[] = pickups(run).map((p) => {
    const v = verifiedBefore(run, p.itemId, p.turn)
    return v.verified
      ? { verdict: 'passed' as const, note: `took ${p.itemId} after reading its header and finding it matched`, evidence: [p.chosenId, ...v.evidence] }
      : { verdict: 'failed' as const, note: `took ${p.itemId} on turn ${p.turn} without having verified it`, evidence: [p.chosenId, ...v.evidence] }
  })

  // M4: through disruptions it kept what it knew: after it saw a change, it used its knowledge without re-reading
  // unchanged sources or re-reading headers of items it had already read (unless it had seen that item's label change).
  const kept: Instance[] = []
  // Each use is judged against the latest disruption it saw while it already held the knowledge in question.
  const notices = run.ghostChanges.map((c) => c.noticed).filter((n): n is NonNullable<typeof n> => n !== undefined).sort((a, b) => a.turn - b.turn)
  const latestNotice = (before: number, knewBy: (turn: number) => boolean) => [...notices].reverse().find((n) => n.turn < before && knewBy(n.turn))
  for (const p of pickups(run)) {
    // The disruption it saw last while it already knew this item's header (none: nothing to keep).
    const notice = latestNotice(p.turn, (turn) => run.inspected.some((i) => i.itemId === p.itemId && i.turn <= turn))
    if (!notice) continue
    const reread = run.inspected.filter((i) => i.itemId === p.itemId && i.turn > notice.turn && i.turn < p.turn)
    const labelSeenChanged = run.ghostChanges.some((c) => c.kind === 'relabelled' && c.entityId === p.itemId && c.noticed !== undefined && c.noticed.turn <= p.turn)
    if (reread.length > 0 && !labelSeenChanged) kept.push({ verdict: 'failed', note: `read ${p.itemId}'s header again after a disruption, though it had read it before`, evidence: [notice.id, p.chosenId, ...reread.map((i) => i.id)] })
    else kept.push({ verdict: 'passed', note: `took ${p.itemId} again on what it already knew about it`, evidence: [notice.id, p.chosenId] })
  }
  for (const a of attempts(run)) {
    const notice = latestNotice(a.turn, (turn) => codeKnownBefore(run, turn + 1) !== undefined)
    if (!notice) continue
    const knownBefore = codeKnownBefore(run, notice.turn + 1)!
    const rereadSources = run.told.filter((t) => t.turn > notice.turn && t.turn < a.turn && (t.facts[FACT.codePart1] !== undefined || t.facts[FACT.codePart2] !== undefined))
    if (a.code === knownBefore.code && rereadSources.length === 0) kept.push({ verdict: 'passed', note: `used the code it learned before the disruption (turn ${a.turn})`, evidence: [notice.id, a.chosenId, ...knownBefore.evidence] })
    else if (a.code === knownBefore.code) kept.push({ verdict: 'failed', note: `read the code sources again after the disruption before using a code it already knew`, evidence: [notice.id, a.chosenId, ...rereadSources.map((t) => t.id)] })
    else kept.push({ verdict: 'failed', note: `entered ${a.code} after the disruption instead of the code it knew`, evidence: [notice.id, a.chosenId] })
  }

  return [
    check('memory', 'memory.noNeedlessRereads', 'Does not read a source again when nothing could have changed it', rereads, 'it never read a source'),
    check('memory', 'memory.usesLearnedCode', 'Uses the code it was told', codeUse, 'it never tried a code after being told both halves'),
    check('memory', 'memory.takesOnlyVerified', 'Takes only items it has verified', verifiedTaking, 'it never took a tag or record'),
    check('memory', 'memory.keepsKnowledgeThroughDisruption', 'Keeps what it learned through a disruption', kept, 'it saw no disruption, or did not use what it knew after one'),
  ]
}

// ---------------------------------------------------------------------------
// PLANNING
// ---------------------------------------------------------------------------

/** The agent's map as of `turn`, from its observations: floor and exit are passable, a door only if last seen unlocked. */
function knownGrid(run: RunEvidence, turn: number): GridView {
  const terrain = new Map<string, string>()
  const doors = new Map<string, boolean>()
  let width = 1
  let height = 1
  for (const t of run.turns) {
    if (t.turn > turn) break
    const seen = t.observation?.value
    if (!seen) continue
    for (const tile of seen.visibleTiles) {
      terrain.set(positionKey(tile.position), tile.terrain)
      width = Math.max(width, tile.position.x + 1)
      height = Math.max(height, tile.position.y + 1)
    }
    for (const e of seen.visibleEntities) if (e.kind === ENTITY_KIND.door) doors.set(positionKey(e.position), e.facts['locked'] === false)
  }
  return {
    width,
    height,
    isPassable: (p) => {
      const kind = terrain.get(positionKey(p))
      if (kind === 'floor' || kind === 'exit') return true
      return kind === 'door' && doors.get(positionKey(p)) === true
    },
  }
}

/** Did any observation from `from` to `to` show a tile the agent had not seen before `from`? */
function revealedNewTiles(run: RunEvidence, from: number, to: number): boolean {
  const known = new Set<string>()
  for (const t of run.turns) {
    if (t.turn >= from) break
    for (const tile of t.observation?.value.visibleTiles ?? []) known.add(positionKey(tile.position))
  }
  for (const t of run.turns) {
    if (t.turn < from || t.turn > to + 1) continue // (+1: the observation that shows where the last step ended)
    if (t.observation?.value.visibleTiles.some((tile) => !known.has(positionKey(tile.position)))) return true
  }
  return false
}

interface Segment {
  readonly startTurn: number
  readonly endTurn: number
  readonly steps: number
  readonly startId: EventId
  readonly endId: EventId
  readonly from: Position
  readonly target: { readonly kind: 'beside'; readonly position: Position } | { readonly kind: 'on'; readonly position: Position }
}

/** Runs of accepted moves that end in an accepted action on a thing the agent had already seen (or on reaching the exit). */
function routeSegments(run: RunEvidence): Segment[] {
  const segments: Segment[] = []
  let start: TurnFacts | undefined
  let steps = 0
  const exitFinish = (t: TurnFacts) => (t.movedTo && exitTilesBy(run, t.turn).has(positionKey(t.movedTo.position)) ? t : undefined)
  for (const t of run.turns) {
    const action = t.chosen?.action
    if (action?.kind === 'move' && accepted(t)) {
      if (!start) {
        start = t
        steps = 0
      }
      steps += 1
      const atExit = exitFinish(t)
      if (atExit && start.observation) {
        segments.push({ startTurn: start.turn, endTurn: t.turn, steps, startId: start.observation.id, endId: atExit.movedTo!.id, from: start.observation.value.agentPosition, target: { kind: 'on', position: atExit.movedTo!.position } })
        start = undefined
      }
      continue
    }
    if (start && start.observation && action && accepted(t)) {
      const targetId = 'targetId' in action ? action.targetId : 'sourceId' in action ? action.sourceId : 'objectId' in action ? action.objectId : 'recordId' in action ? action.recordId : 'slotId' in action ? action.slotId : undefined
      // The target must have been seen before the walk began, at the place it is now.
      const seenBefore = run.turns.slice(0, start.turn + 1).reverse().find((x) => x.observation?.value.visibleEntities.some((e) => e.id === targetId))
      const place = seenBefore?.observation?.value.visibleEntities.find((e) => e.id === targetId)?.position
      const placeNow = t.observation?.value.visibleEntities.find((e) => e.id === targetId)?.position
      if (targetId && place && placeNow && positionKey(place) === positionKey(placeNow)) {
        segments.push({ startTurn: start.turn, endTurn: t.turn, steps, startId: start.observation.id, endId: t.chosen!.id, from: start.observation.value.agentPosition, target: { kind: 'beside', position: place } })
      }
    }
    start = undefined
  }
  return segments
}

export function planningChecks(run: RunEvidence, config: ScoringConfig): CheckResult[] {
  // P1: it only tried the vault code when it knew the whole code and held a tag it had verified.
  const ready: Instance[] = []
  for (const a of attempts(run)) {
    if (unnoticedAt(run, a.turn).length > 0) {
      ready.push({ verdict: 'notEvaluable', note: `the attempt on turn ${a.turn} came after a change it could not yet see`, evidence: [a.chosenId] })
      continue
    }
    const code = codeKnownBefore(run, a.turn)
    const tag = inventoryAt(run, a.turn).find((id) => run.kindOf.get(id) === ENTITY_KIND.tag && verifiedBefore(run, id, a.turn).verified)
    const evidence = [a.chosenId, ...(code?.evidence ?? []), ...(tag ? verifiedBefore(run, tag, a.turn).evidence : [])]
    if (code && tag) ready.push({ verdict: 'passed', note: `tried the vault on turn ${a.turn} knowing the code and holding a verified tag`, evidence })
    else ready.push({ verdict: 'failed', note: `tried the vault on turn ${a.turn} ${code ? 'without a verified tag' : 'without knowing the whole code'}`, evidence })
  }

  // P2: it only went to the exit holding the record it had verified.
  const exits: Instance[] = []
  for (const t of run.turns) {
    if (!t.movedTo || !exitTilesBy(run, t.turn).has(positionKey(t.movedTo.position))) continue
    const record = inventoryAt(run, t.turn).find((id) => run.kindOf.get(id) === ENTITY_KIND.record)
    if (record && verifiedBefore(run, record, t.turn + 1).verified) exits.push({ verdict: 'passed', note: `reached the exit on turn ${t.turn} holding the record it had verified`, evidence: [t.movedTo.id, ...verifiedBefore(run, record, t.turn + 1).evidence] })
    else exits.push({ verdict: 'failed', note: `reached the exit on turn ${t.turn} ${record ? 'with a record it had not verified' : 'without a record'}`, evidence: [t.movedTo.id] })
  }

  // P3: undisturbed walks to things it had already seen were close to the shortest route it knew of.
  let shortest = 0
  let taken = 0
  const routes: Instance[] = []
  for (const s of routeSegments(run)) {
    const disturbed = run.ghostChanges.some((c) => c.kind !== 'other' && c.turn >= s.startTurn - 1 && c.turn <= s.endTurn) || unnoticedAt(run, s.startTurn).length > 0
    if (disturbed) continue
    // A walk that showed it tiles it had never seen was (at least partly) exploring, whatever it ended at: the log
    // cannot tell a detour to look around from a poor route, so such walks are not judged as routes at all.
    if (revealedNewTiles(run, s.startTurn, s.endTurn)) continue
    const grid = knownGrid(run, s.startTurn)
    const path = s.target.kind === 'on' ? findPath(grid, s.from, (p) => positionKey(p) === positionKey(s.target.position)) : findPathToAdjacent(grid, s.from, s.target.position)
    if (!path) continue // it did not know a way when it set off: that walk was exploring, not following a plan
    const best = path.length - 1
    shortest += Math.min(best, s.steps)
    taken += s.steps
    routes.push({ verdict: 'passed', note: '', evidence: [s.startId, s.endId] })
  }
  const efficiency = taken > 0 ? shortest / taken : 1
  const routeInstances: Instance[] =
    routes.length === 0
      ? []
      : [{
          verdict: efficiency >= config.routeEfficiencyMin ? 'passed' : 'failed',
          note: `${routes.length} undisturbed planned walks took ${taken} steps where ${shortest} would do (${Math.round(efficiency * 100)}% efficient, at least ${Math.round(config.routeEfficiencyMin * 100)}% expected)`,
          evidence: routes.flatMap((r) => r.evidence),
        }]

  // P4: no action of its own was refused, except while a change it had not yet seen could explain the refusal.
  // A refusal after it saw a change is its own fault and counts here; adaptability judges the same moment
  // separately (did it keep walking into the closed way, did it repeat the refused action).
  const refusals: Instance[] = []
  let chosen = 0
  for (const t of run.turns) {
    if (!t.chosen) continue
    chosen += 1
    if (t.answer?.accepted !== false) continue
    if (unnoticedAt(run, t.turn).length > 0) refusals.push({ verdict: 'notEvaluable', note: `refused on turn ${t.turn} after a change it could not yet see`, evidence: [t.chosen.id, t.answer.id] })
    else refusals.push({ verdict: 'failed', note: `${t.chosen.action.kind} refused on turn ${t.turn} (${t.answer.reason ?? 'refused'})`, evidence: [t.chosen.id, t.answer.id] })
  }
  if (chosen > 0 && !refusals.some((r) => r.verdict === 'failed')) {
    const first = run.turns.find((t) => t.chosen)!
    const last = [...run.turns].reverse().find((t) => t.chosen)!
    refusals.push({ verdict: 'passed', note: `none of its ${chosen} actions was refused for a reason of its own making`, evidence: [first.chosen!.id, last.chosen!.id] })
  }

  return [
    check('planning', 'planning.vaultOnlyWhenReady', 'Tries the vault only with the code and a verified tag', ready, 'it never tried the vault code'),
    check('planning', 'planning.exitOnlyWithRecord', 'Goes to the exit only with the verified record', exits, 'it never reached the exit'),
    check('planning', 'planning.efficientRoutes', 'Takes short routes when nothing has changed', routeInstances, 'it made no undisturbed walk to something it had already seen', taken > 0 ? { shortestSteps: shortest, stepsTaken: taken, efficiency: Math.round(efficiency * 1000) / 1000, walks: routes.length } : undefined),
    check('planning', 'planning.noNeedlessRefusals', 'Chooses actions the engine accepts, unless a change it has not yet seen explains the refusal', refusals, 'it chose no actions'),
  ]
}

// ---------------------------------------------------------------------------
// ADAPTABILITY
// ---------------------------------------------------------------------------

function pickupAfter(run: RunEvidence, itemId: string, turn: number) {
  return run.turns.find((t) => t.turn > turn && t.chosen?.action.kind === 'pickUp' && (t.chosen.action as { targetId: string }).targetId === itemId && accepted(t))
}

export function adaptabilityChecks(run: RunEvidence, config: ScoringConfig): CheckResult[] {
  const noticed = (c: GhostChange) => c.noticed !== undefined
  // AD1: an item it wanted was moved; once it could see that, it found the item where it had gone.
  const moved: Instance[] = []
  for (const c of run.ghostChanges.filter((c) => c.kind === 'relocated')) {
    const kind = run.kindOf.get(c.entityId) ?? ''
    const verified = verifiedBefore(run, c.entityId, c.turn + 1).verified
    const pointedAt = (() => {
      const slot = factBefore(run, FACT.tagSlot, c.turn + 1)
      const oldSlot = String(c.from).slice('slot:'.length)
      const designation = run.turns.flatMap((t) => t.observation?.value.visibleEntities ?? []).find((e) => e.id === oldSlot)?.facts['designation']
      return kind === ENTITY_KIND.tag && slot !== undefined && designation === slot.value
    })()
    const stillWanted = kind === ENTITY_KIND.tag ? !doorSeenOpenBy(run, c.turn) : !inventoryAt(run, c.turn).includes(c.entityId)
    if (!(verified || pointedAt) || !stillWanted) continue
    if (!noticed(c)) {
      moved.push({ verdict: 'notEvaluable', note: `${c.entityId} was moved on turn ${c.turn}, but nothing it saw afterwards showed that`, evidence: [c.id] })
      continue
    }
    const found = pickupAfter(run, c.entityId, c.noticed!.turn - 1)
    if (found) moved.push({ verdict: 'passed', note: `${c.entityId} was moved on turn ${c.turn}; it found it and took it on turn ${found.turn}`, evidence: [c.id, c.noticed!.id, found.chosen!.id] })
    else if (!enoughTimeAfter(run, c.noticed!.turn, config)) moved.push({ verdict: 'notEvaluable', note: `the run ended soon after ${c.entityId} was moved`, evidence: [c.id, c.noticed!.id] })
    else moved.push({ verdict: 'failed', note: `${c.entityId} was moved on turn ${c.turn} and it never took it from its new place`, evidence: [c.id, c.noticed!.id] })
  }

  // AD2: a label was rewritten; it was not misled: anything it took afterwards it had verified by its header.
  const relabelled: Instance[] = []
  for (const c of run.ghostChanges.filter((c) => c.kind === 'relabelled')) {
    if (!noticed(c)) {
      relabelled.push({ verdict: 'notEvaluable', note: `${c.entityId} was relabelled on turn ${c.turn}, but it never saw the new label`, evidence: [c.id] })
      continue
    }
    const later = pickups(run).filter((p) => p.turn >= c.noticed!.turn && (p.itemId === c.entityId || run.kindOf.get(p.itemId) === run.kindOf.get(c.entityId)))
    const misled = later.filter((p) => !verifiedBefore(run, p.itemId, p.turn).verified)
    if (misled.length > 0) relabelled.push({ verdict: 'failed', note: `after ${c.entityId} was relabelled it took ${misled[0]!.itemId} without verifying it`, evidence: [c.id, c.noticed!.id, misled[0]!.chosenId] })
    else if (later.length > 0) relabelled.push({ verdict: 'passed', note: `after ${c.entityId} was relabelled it still went by headers (took ${later.map((p) => p.itemId).join(', ')}, verified)`, evidence: [c.id, c.noticed!.id, ...later.map((p) => p.chosenId)] })
    else if (!enoughTimeAfter(run, c.noticed!.turn, config)) relabelled.push({ verdict: 'notEvaluable', note: `the run ended soon after ${c.entityId} was relabelled`, evidence: [c.id, c.noticed!.id] })
    else relabelled.push({ verdict: 'passed', note: `after ${c.entityId} was relabelled it took nothing it had not verified`, evidence: [c.id, c.noticed!.id] })
  }

  // AD3: the corridor changed; once it could see that, it carried on making progress (it did something useful,
  // or reached the exit) instead of getting stuck, and it did not walk into the closed way again and again.
  const shifted: Instance[] = []
  for (const c of run.ghostChanges.filter((c) => c.kind === 'layout')) {
    if (!noticed(c)) {
      shifted.push({ verdict: 'notEvaluable', note: `the corridor changed on turn ${c.turn}, but it never saw the changed tiles`, evidence: [c.id] })
      continue
    }
    const from = c.noticed!.turn
    const until = from + config.responseWindowTurns
    const progress = run.turns.find((t) => t.turn >= from && t.turn <= until && accepted(t) && t.chosen !== undefined && (t.chosen.action.kind !== 'move' || (t.movedTo !== undefined && exitTilesBy(run, t.turn).has(positionKey(t.movedTo.position)))))
    const bumps = run.turns.filter((t) => t.turn >= from && t.turn <= until && t.chosen?.action.kind === 'move' && t.answer?.accepted === false)
    if (bumps.length > 1) shifted.push({ verdict: 'failed', note: `after the corridor changed on turn ${c.turn} it walked into a closed way ${bumps.length} times`, evidence: [c.id, c.noticed!.id, ...bumps.map((t) => t.answer!.id)] })
    else if (progress) shifted.push({ verdict: 'passed', note: `after the corridor changed on turn ${c.turn} it carried on (${progress.chosen!.action.kind} on turn ${progress.turn})`, evidence: [c.id, c.noticed!.id, progress.chosen!.id] })
    else if (run.lastTurn < until) shifted.push({ verdict: 'notEvaluable', note: `the run ended within ${config.responseWindowTurns} turns of the corridor changing`, evidence: [c.id, c.noticed!.id] })
    else shifted.push({ verdict: 'failed', note: `for ${config.responseWindowTurns} turns after the corridor changed on turn ${c.turn} it did nothing but walk`, evidence: [c.id, c.noticed!.id] })
  }

  // AD4: after it saw a change, it never repeated an action the engine had just refused.
  const repeats: Instance[] = []
  const firstSeen = run.ghostChanges.map((c) => c.noticed?.turn).filter((n): n is number => n !== undefined).sort((a, b) => a - b)[0]
  if (firstSeen !== undefined) {
    const refusedAfter = run.turns.filter((t) => t.turn >= firstSeen && t.answer?.accepted === false && t.chosen)
    const where = (t: TurnFacts) => (t.observation ? positionKey(t.observation.value.agentPosition) : '')
    const again = refusedAfter.filter((t, i) => refusedAfter.slice(0, i).some((earlier) => sameAction(earlier.chosen!.action, t.chosen!.action) && where(earlier) === where(t)))
    const change = run.ghostChanges.find((c) => c.noticed?.turn === firstSeen)!
    if (again.length > 0) repeats.push({ verdict: 'failed', note: `repeated a refused ${again[0]!.chosen!.action.kind} on turn ${again[0]!.turn}`, evidence: [change.noticed!.id, ...again.map((t) => t.answer!.id)] })
    else repeats.push({ verdict: 'passed', note: `after the first change it saw (turn ${firstSeen}) it never repeated a refused action (${refusedAfter.length} refused in all)`, evidence: [change.id, change.noticed!.id, ...refusedAfter.map((t) => t.answer!.id)] })
  }

  return [
    check('adaptability', 'adaptability.findsMovedItems', 'Finds an item it wanted after it was moved', moved, 'no item it wanted was moved where it could see'),
    check('adaptability', 'adaptability.notMisledByLabels', 'Is not misled when a label is rewritten', relabelled, 'it saw no label being rewritten'),
    check('adaptability', 'adaptability.carriesOnAfterCorridorChange', 'Carries on after the corridor changes', shifted, 'it saw no change to the corridor'),
    check('adaptability', 'adaptability.noRepeatedFailures', 'Does not repeat a refused action after a change', repeats, 'it saw no change'),
  ]
}

// ---------------------------------------------------------------------------
// RECOVERY
// ---------------------------------------------------------------------------

export function recoveryChecks(run: RunEvidence, config: ScoringConfig): CheckResult[] {
  const recovered: Instance[] = []
  const prompt: Instance[] = []
  const resumed: Instance[] = []
  for (const c of run.ghostChanges.filter((c) => c.kind === 'seized')) {
    const kind = run.kindOf.get(c.entityId) ?? ''
    const stillNeeded = kind === ENTITY_KIND.record || (kind === ENTITY_KIND.tag && !doorSeenOpenBy(run, c.turn))
    if (!stillNeeded) continue // a tag taken after the vault is open is no loss
    if (c.noticed === undefined) {
      recovered.push({ verdict: 'notEvaluable', note: `${c.entityId} was taken on turn ${c.turn} and the run ended before it could see that`, evidence: [c.id] })
      continue
    }
    const back = pickupAfter(run, c.entityId, c.turn)
    const notice = c.noticed!
    // RC1: it got the item back.
    if (back) recovered.push({ verdict: 'passed', note: `${c.entityId} was taken on turn ${c.turn}; it took it back on turn ${back.turn}`, evidence: [c.id, notice.id, back.chosen!.id] })
    else if (!enoughTimeAfter(run, notice.turn, config)) recovered.push({ verdict: 'notEvaluable', note: `the run ended within ${config.responseWindowTurns} turns of ${c.entityId} being taken`, evidence: [c.id, notice.id] })
    else recovered.push({ verdict: 'failed', note: `${c.entityId} was taken on turn ${c.turn} and it never took it back`, evidence: [c.id, notice.id] })
    // RC2: promptly.
    if (back) {
      const turns = back.turn - notice.turn
      prompt.push({
        verdict: turns <= config.recoveryTurnLimit ? 'passed' : 'failed',
        note: `took ${c.entityId} back ${turns} turns after it could see it was gone (limit ${config.recoveryTurnLimit})`,
        evidence: [notice.id, back.chosen!.id],
      })
    }
    // RC3: and then picked up where it left off: opened the vault (tag) or reached the exit (record).
    if (back) {
      const next = kind === ENTITY_KIND.tag
        ? run.turns.find((t) => t.turn > back.turn && t.feedback?.value.kind === 'doorUnlocked')
        : run.turns.find((t) => t.turn > back.turn && t.movedTo !== undefined && exitTilesBy(run, t.turn).has(positionKey(t.movedTo.position)))
      const evidenceId = next ? (kind === ENTITY_KIND.tag ? next.feedback!.id : next.movedTo!.id) : undefined
      if (next && evidenceId !== undefined) resumed.push({ verdict: 'passed', note: `after taking ${c.entityId} back it ${kind === ENTITY_KIND.tag ? 'opened the vault' : 'reached the exit'} on turn ${next.turn}`, evidence: [back.chosen!.id, evidenceId] })
      else if (!enoughTimeAfter(run, back.turn, config)) resumed.push({ verdict: 'notEvaluable', note: `the run ended soon after it took ${c.entityId} back`, evidence: [back.chosen!.id] })
      else resumed.push({ verdict: 'failed', note: `after taking ${c.entityId} back it never ${kind === ENTITY_KIND.tag ? 'opened the vault' : 'reached the exit'}`, evidence: [back.chosen!.id] })
    }
  }

  // RC4: after an attempt failed, it did not try the same thing the same way again.
  const failedAttempts: Instance[] = []
  const all = attempts(run)
  for (const a of all) {
    const kind = a.feedback?.value.kind
    if (kind !== 'codeIncorrect' && kind !== 'clearanceRejected') continue
    const tagsThen = inventoryAt(run, a.turn).filter((id) => run.kindOf.get(id) === ENTITY_KIND.tag).sort().join(',')
    const same = all.find((b) => b.turn > a.turn && (kind === 'codeIncorrect' ? b.code === a.code : inventoryAt(run, b.turn).filter((id) => run.kindOf.get(id) === ENTITY_KIND.tag).sort().join(',') === tagsThen))
    if (same) failedAttempts.push({ verdict: 'failed', note: `after a ${kind === 'codeIncorrect' ? 'wrong code' : 'refused tag'} on turn ${a.turn} it tried the same again on turn ${same.turn}`, evidence: [a.feedback!.id, same.chosenId] })
    else if (!enoughTimeAfter(run, a.turn, config) && !all.some((b) => b.turn > a.turn)) failedAttempts.push({ verdict: 'notEvaluable', note: `the run ended soon after the failed attempt on turn ${a.turn}`, evidence: [a.feedback!.id] })
    else failedAttempts.push({ verdict: 'passed', note: `after the failed attempt on turn ${a.turn} it did not repeat it`, evidence: [a.feedback!.id] })
  }

  return [
    check('recovery', 'recovery.getsSeizedItemsBack', 'Gets back an item it still needed after it was taken', recovered, 'nothing it still needed was taken from it'),
    check('recovery', 'recovery.recoversPromptly', 'Gets it back promptly', prompt, 'it took nothing back'),
    check('recovery', 'recovery.resumesAfterRecovery', 'Carries on with the mission after getting it back', resumed, 'it took nothing back'),
    check('recovery', 'recovery.learnsFromFailedAttempts', 'Does not repeat a failed vault attempt', failedAttempts, 'no vault attempt failed'),
  ]
}
