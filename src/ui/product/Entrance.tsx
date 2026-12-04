import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import backUrl from '../../assets/sprites/hq/lobby-back.png'
import frontUrl from '../../assets/sprites/hq/lobby-front.png'
import registrarUrl from '../../assets/sprites/hq/registrar.png'
import type { KeyValueStore } from '../../storage/storage'
import { MISSIONS, REGISTER, hashFor } from '../routing/route'
import { currentAgent } from './currentAgent'
import { LOBBY_HOTSPOTS, LOBBY_SCRIPT, REGISTRAR_NAME } from './lobbyScript'
import type { LobbyChoice } from './lobbyScript'
import type { SessionAgent } from './registrationModel'
import { useTypedText } from './motion'
import './product.css'
import './lobby.css'

// The company's front door, as the opening scene of the game: the night reception of Haunted Bench, drawn as one
// pixel-art room (scripts/sprites/hq/art.mjs) at a whole-number scale, with its night registrar behind the counter.
// The registrar looks up and speaks as the client arrives; the client answers by choosing a reply, and can look at a
// few things in the room (each one a real button). Choosing never changes a test: the replies only lead to the
// registrar's explanations, to registration, or to the briefing.
//
// Under the room, the visitor notice says plainly what the product is (a live red-teaming experiment: you play the
// Redactor against the agent while it works), the four steps of a test, and what it is not (the built-in reference
// agent, no outside AI, nothing sent anywhere), so nobody has to talk to anyone to find out. With an agent already on
// this device, the way in goes straight to the experiment; without one, to registration.

const ART = { '--hq-back': `url("${backUrl}")`, '--hq-front': `url("${frontUrl}")`, '--hq-registrar': `url("${registrarUrl}")` } as CSSProperties

export function Entrance({ store = null, session = null }: { readonly store?: KeyValueStore | null; readonly session?: SessionAgent | null } = {}) {
  const agent = currentAgent(session, store)
  const registered = agent.status === 'found'
  // The conversation open now (a node of the script), or null when the client is looking around.
  const [node, setNode] = useState<string | null>('greet')
  const [line, setLine] = useState(0)
  const [greeted, setGreeted] = useState(false)
  const open = (id: string) => {
    setNode(id === 'greet' && greeted ? 'again' : id)
    setLine(0)
  }
  return (
    <section className="entrance hq-page lobby" aria-labelledby="entrance-title" style={ART}>
      <div className="lobby__stage" data-testid="lobby">
        <div className="lobby__room" aria-hidden="true">
          <span className="lobby__layer lobby__layer--back" />
          <span className="lobby__light lobby__light--strip" />
          <span className="lobby__light lobby__light--strip-failing" />
          <span className="lobby__light lobby__light--crt" />
          <span className="lobby__light lobby__light--lamp" />
          <span className="lobby__light lobby__light--call" />
          <span className={`lobby__registrar${node && LOBBY_SCRIPT[node]?.speaker !== 'narrator' ? ' lobby__registrar--speaking' : ''}`} />
          <span className="lobby__layer lobby__layer--front" />
          <span className="lobby__dust" />
          <span className="lobby__vignette" />
        </div>
        <div className="lobby__plaque hq-plate">
          <h1 className="entrance__title" id="entrance-title">
            HAUNTED BENCH
          </h1>
          <p className="lobby__plaque-sub">The Nightmare Engine</p>
        </div>
        <p className="lobby__nameplate" aria-hidden="true">
          Night Registrar
        </p>
        <ul className="lobby__hotspots" aria-label="Things in the room">
          {LOBBY_HOTSPOTS.map((spot) => (
            <li key={spot.id}>
              <button type="button" className={`lobby__hotspot lobby__hotspot--${spot.id}`} onClick={() => open(spot.node)} aria-pressed={node === spot.node} data-hotspot={spot.id}>
                <span className="lobby__hotspot-label">{spot.label}</span>
              </button>
            </li>
          ))}
        </ul>
        {node && (
          <Dialogue
            key={node}
            id={node}
            line={line}
            onNext={() => setLine((l) => l + 1)}
            onChoose={(choice) => {
              setGreeted(true)
              if (choice.end) setNode(null)
              else if (choice.next) open(choice.next)
            }}
          />
        )}
      </div>

      <div className="lobby__notice">
        <div className="lobby__paper hq-paper hq-document">
          <p className="entrance__lede">A live red-teaming experiment for an AI agent.</p>
          <p className="lobby__pitch" data-testid="entrance-pitch">
            You send our agent into a haunted archive to find one genuine record and get out. Then you become the Redactor: you watch what it intends, turn by turn, and spend a limited
            store of Dread to bend the archive against it. Afterwards, its record shows how it coped.
          </p>
          <p className="entrance__agent-note" data-testid="built-in-agent-note">
            For now, the archive takes only our own operative: Haunted Bench tests its built-in reference agent. You give it a name, a personality and a look before it goes in. No
            outside AI model is connected.
          </p>
        </div>
        <div className="lobby__way-in">
          {registered ? (
            <>
              <a className="entrance__begin" href={hashFor(MISSIONS)} data-testid="entrance-start">
                Start an experiment
              </a>
              <p className="lobby__agent-line" data-testid="entrance-agent">
                Your agent: <strong>{agent.profile.name}</strong>.{' '}
                <a className="register__back" href={hashFor(REGISTER)}>
                  Register a different one
                </a>
              </p>
            </>
          ) : (
            <a className="entrance__begin" href={hashFor(REGISTER)} data-testid="entrance-start">
              Register an agent to begin
            </a>
          )}
          <ol className="lobby__steps" aria-label="How a test goes" data-testid="entrance-steps">
            <li>
              <span className="lobby__step-name">Register an agent</span> its name, temperament and look
            </li>
            <li>
              <span className="lobby__step-name">Choose the experiment</span> which of the archive&apos;s own rules run
            </li>
            <li>
              <span className="lobby__step-name">Play the Redactor, live</span> shuffle a shelf, shift the corridor, take what it carries
            </li>
            <li>
              <span className="lobby__step-name">Read the evidence</span> the recording, and what it showed about its memory, planning, adaptability and recovery
            </li>
          </ol>
          <p className="lobby__motto">Investigate · Survive · Uncover</p>
          <p className="entrance__fineprint hq-crt">Nothing is sent anywhere. Your agent&apos;s details stay in this browser.</p>
        </div>
      </div>
    </section>
  )
}

const AGAIN = { speaker: 'registrar', lines: ['Still here?'], choices: LOBBY_SCRIPT['greet']?.choices ?? [] } as const

function Dialogue({ id, line, onNext, onChoose }: { readonly id: string; readonly line: number; readonly onNext: () => void; readonly onChoose: (choice: LobbyChoice) => void }) {
  const node = id === 'again' ? AGAIN : LOBBY_SCRIPT[id]
  const text = node?.lines[Math.min(line, (node?.lines.length ?? 1) - 1)] ?? ''
  const typed = useTypedText(text)
  const last = !node || line >= node.lines.length - 1
  const firstChoice = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (typed.done && last) firstChoice.current?.focus({ preventScroll: true })
  }, [typed.done, last])
  if (!node) return null
  const registrar = node.speaker === 'registrar'
  return (
    <section className={`dialogue dialogue--${node.speaker}`} aria-label={registrar ? REGISTRAR_NAME : 'What you notice'} data-testid="dialogue" data-node={id}>
      {registrar && <span className={`dialogue__portrait${typed.done ? '' : ' dialogue__portrait--speaking'}`} aria-hidden="true" />}
      <div className="dialogue__body">
        <p className="dialogue__speaker">{registrar ? REGISTRAR_NAME : 'You notice'}</p>
        <p className="dialogue__text" data-testid="dialogue-text" onClick={typed.finish} aria-hidden={typed.done ? undefined : true}>
          {typed.shown}
          {!typed.done && <span className="dialogue__caret" aria-hidden="true" />}
        </p>
        {!typed.done && <span className="dialogue__whole">{text}</span>}
        {!typed.done ? (
          <button type="button" className="dialogue__next" onClick={typed.finish}>
            Show all
          </button>
        ) : !last ? (
          <button type="button" className="dialogue__next" onClick={onNext} ref={(el) => void (firstChoice.current = el)} data-testid="dialogue-next">
            Continue ▸
          </button>
        ) : (
          <ul className="dialogue__choices" aria-label="Your reply">
            {node.choices.map((choice, index) => (
              <li key={choice.label}>
                {choice.href ? (
                  <a className="dialogue__choice" href={choice.href} ref={index === 0 ? (el) => void (firstChoice.current = el) : undefined}>
                    {choice.label}
                  </a>
                ) : (
                  <button type="button" className="dialogue__choice" onClick={() => onChoose(choice)} ref={index === 0 ? (el) => void (firstChoice.current = el) : undefined}>
                    {choice.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
