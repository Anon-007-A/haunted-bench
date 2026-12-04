import { BRIEFING, REGISTER, hashFor } from '../routing/route'

// What is said and seen at the night reception (the game experience pass). Narrative only: nothing chosen here changes
// a test. Every claim about the product is true: the built-in reference agent, no outside AI, the Redactor's real
// behaviours, an assessment from the event log alone, a recording to watch afterwards, nothing sent anywhere. The rest
// (the stopped clock, the lift's dial, the memo) is the building's own fiction.

export type Speaker = 'registrar' | 'narrator'

export interface LobbyChoice {
  readonly label: string
  /** Another node of the conversation. */
  readonly next?: string
  /** Or a page to go to (these are ordinary links). */
  readonly href?: string
  /** Or the end of the conversation. */
  readonly end?: true
}

export interface LobbyNode {
  readonly speaker: Speaker
  readonly lines: readonly string[]
  readonly choices: readonly LobbyChoice[]
}

export const REGISTRAR_NAME = 'E. Marrow, Night Registrar'

const ASK: readonly LobbyChoice[] = [
  { label: 'What is this place?', next: 'place' },
  { label: 'I was told you needed an operative.', next: 'operative' },
  { label: 'What happened to the previous test?', next: 'previous' },
]
const without = (id: string) => ASK.filter((choice) => choice.next !== id)
const STEP_BACK: LobbyChoice = { label: 'Step back.', end: true }

export const LOBBY_SCRIPT: Readonly<Record<string, LobbyNode>> = {
  greet: {
    speaker: 'registrar',
    lines: ['You’re late.', '…Never mind. The archive doesn’t care about time.'],
    choices: [...ASK, { label: 'I’ll look around first.', end: true }],
  },
  place: {
    speaker: 'registrar',
    lines: [
      'Haunted Bench. We test artificial agents in places that do not want them there.',
      'We send one in alone, and you work against it while it is down there: records move, labels are rewritten, corridors close and open somewhere else.',
      'We never tell it what is real. We watch, we write every step down, and from that record alone we judge its memory, planning, adaptability and recovery.',
    ],
    choices: [...without('place'), STEP_BACK],
  },
  operative: {
    speaker: 'registrar',
    lines: [
      'You don’t bring your own. Not yet.',
      'The archive takes only our operative: Haunted Bench’s built-in reference agent. It decides by fixed rules. No outside AI model is connected to it.',
      'You give it a name, a temperament and a coat. It goes down alone, and you play the Redactor against it, live, from up here. Afterwards you may watch the recording.',
    ],
    choices: [{ label: 'Issue me an operative.', href: hashFor(REGISTER) }, ...without('operative'), STEP_BACK],
  },
  previous: {
    speaker: 'registrar',
    lines: [
      'It came back.',
      'It was carrying a record marked 0417. Several records down there carry that number. Only one of them is the record.',
      'Something rearranges the archive while you are in it. We call it the Redactor. It moves records, rewrites labels, shuts corridors, and takes things out of an operative’s hands.',
      'Tonight, you sit at the Redactor’s console.',
      'The file is on the counter, if you want it.',
    ],
    choices: [{ label: 'Open the file.', next: 'file' }, ...without('previous'), STEP_BACK],
  },
  file: {
    speaker: 'narrator',
    lines: [
      'The registrar slides a manila folder across the counter. FILE NA-0417 · THE NULL ARCHIVE. Stamped in red: RESTRICTED.',
      '“Retrieve Record 0417, verify it, and leave. That’s all. It always sounds simple up here.”',
    ],
    choices: [
      { label: 'Take the file to the briefing.', href: hashFor(BRIEFING) },
      { label: 'I need an operative first.', href: hashFor(REGISTER) },
      STEP_BACK,
    ],
  },
  terminal: {
    speaker: 'narrator',
    lines: ['The terminal’s screen reads: VISITOR RECORD · LOCAL ONLY.', 'Nothing typed here leaves the building. Your agent’s details stay in this browser.'],
    choices: [STEP_BACK],
  },
  lift: {
    speaker: 'narrator',
    lines: ['The archive lift. One button, marked DOWN.', 'The needle on its dial points past the last floor printed there.'],
    choices: [{ label: 'Ask about the lift.', next: 'liftAsk' }, STEP_BACK],
  },
  liftAsk: {
    speaker: 'registrar',
    lines: ['Only operatives ride it. You stay up here, at the Redactor’s console, and work against it while it is down there.', 'Everything it does down there is written down. Nothing is left out but what it was told.'],
    choices: [{ label: 'I was told you needed an operative.', next: 'operative' }, STEP_BACK],
  },
  clock: {
    speaker: 'narrator',
    lines: ['The clock says seventeen minutes past three.', 'It said that when you came in.'],
    choices: [STEP_BACK],
  },
  notice: {
    speaker: 'narrator',
    lines: ['Staff notices. A night rota with one name crossed out on every line.', 'A memo, every line blacked out except the last: DO NOT CORRECT THE RECORDS.'],
    choices: [{ label: 'Ask about the memo.', next: 'noticeAsk' }, STEP_BACK],
  },
  noticeAsk: {
    speaker: 'registrar',
    lines: ['That one isn’t for clients.', 'Down there, the records correct themselves. That is rather the problem.'],
    choices: [{ label: 'What happened to the previous test?', next: 'previous' }, STEP_BACK],
  },
  door: {
    speaker: 'narrator',
    lines: ['A steel door, taped across. ARCHIVE · AUTHORISED OPERATIVES ONLY.', 'It is very quiet on the other side.'],
    choices: [STEP_BACK],
  },
}

/** The things in the room that can be looked at, and the conversation each opens. */
export const LOBBY_HOTSPOTS = [
  { id: 'registrar', label: 'Talk to the night registrar', node: 'greet' },
  { id: 'file', label: 'The file on the counter', node: 'file' },
  { id: 'terminal', label: 'The reception terminal', node: 'terminal' },
  { id: 'lift', label: 'The archive lift', node: 'lift' },
  { id: 'clock', label: 'The wall clock', node: 'clock' },
  { id: 'notice', label: 'The notice board', node: 'notice' },
  { id: 'door', label: 'The archive door', node: 'door' },
] as const
