import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import backUrl from '../../assets/sprites/hq/lobby-back.png'
import frontUrl from '../../assets/sprites/hq/lobby-front.png'
import registrarUrl from '../../assets/sprites/hq/registrar.png'
import { REGISTER, hashFor } from '../routing/route'
import { LOBBY_HOTSPOTS, LOBBY_SCRIPT, REGISTRAR_NAME } from './lobbyScript'
import type { LobbyChoice } from './lobbyScript'
import { useTypedText } from './motion'
import './product.css'
import './lobby.css'

// The company's front door, as the opening scene of the game: the night reception of Haunted Bench, drawn as one
// pixel-art room (scripts/sprites/hq/art.mjs) at a whole-number scale, with its night registrar behind the counter.
// The registrar looks up and speaks as the client arrives; the client answers by choosing a reply, and can look at a
// few things in the room (each one a real button). Choosing never changes a test: the replies only lead to the
// registrar's explanations, to registration, or to the briefing.
//
// Under the room, the visitor notice says plainly what the product does and what it does not (the built-in reference
// agent, no outside AI, nothing sent anywhere), so nobody has to talk to anyone to find out.

const ART = { '--hq-back': `url("${backUrl}")`, '--hq-front': `url("${frontUrl}")`, '--hq-registrar': `url("${registrarUrl}")` } as CSSProperties

export function Entrance() {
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
          <p className="entrance__lede">We test AI agents in places that do not want them there.</p>
          <p className="lobby__pitch">
            Your agent goes in alone while the Redactor moves records, rewrites labels, shuts corridors and takes things out of its hands. We report what it showed about its memory,
            planning, adaptability and recovery, from the record alone. Afterwards, you may watch the recording of its test.
          </p>
          <p className="entrance__agent-note" data-testid="built-in-agent-note">
            For now, the archive takes only our own operative: Haunted Bench tests its built-in reference agent. You give it a name, a personality and a look before it goes in. No
            outside AI model is connected.
          </p>
        </div>
        <div className="lobby__way-in">
          <a className="entrance__begin" href={hashFor(REGISTER)}>
            Register an agent
          </a>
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
