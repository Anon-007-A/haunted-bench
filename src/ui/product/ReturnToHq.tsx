import type { CSSProperties } from 'react'
import backUrl from '../../assets/sprites/hq/lobby-back.png'
import frontUrl from '../../assets/sprites/hq/lobby-front.png'
import registrarUrl from '../../assets/sprites/hq/registrar.png'
import { ENTRANCE, hashFor } from '../routing/route'
import { REGISTRAR_NAME } from './lobbyScript'
import { useTypedText } from './motion'
import type { ShownTest } from './testRun'
import './lobby.css'

// Back at the reception after a test (the game experience pass): the registrar, at the counter, receives the operative
// back and hands over the assessment. What the registrar says depends only on how the recorded run ended (its RunEnded
// event: success, failure, or no recorded ending); it adds nothing to the assessment below, which is the report itself.

const ART = { '--hq-back': `url("${backUrl}")`, '--hq-front': `url("${frontUrl}")`, '--hq-registrar': `url("${registrarUrl}")` } as CSSProperties

/** The registrar's words for a run, from its recorded ending alone. */
export function returnLine(test: ShownTest): string {
  const end = test.run.replay?.end ?? null
  if (!end) return 'The recording stops before the end. We report only what was written down.'
  return end.outcome === 'success'
    ? `${test.agent.name} came back, carrying the right record. That doesn’t happen often. The assessment is below; every verdict cites the record.`
    : `${test.agent.name} came back. Not with what we sent it for. The assessment is below; every verdict cites the record.`
}

export function ReturnToHq({ test }: { readonly test: ShownTest }) {
  const line = returnLine(test)
  const typed = useTypedText(line, 18)
  return (
    <section className="return" aria-label="Back at the reception" data-testid="return-to-hq" style={ART}>
      <div className="return__window" aria-hidden="true">
        <div className="return__room">
          <span className="lobby__layer lobby__layer--back" />
          <span className="lobby__light lobby__light--strip" />
          <span className="lobby__light lobby__light--crt" />
          <span className="lobby__light lobby__light--lamp" />
          <span className={`lobby__registrar${typed.done ? '' : ' lobby__registrar--speaking'}`} />
          <span className="lobby__layer lobby__layer--front" />
          <span className="lobby__vignette" />
        </div>
      </div>
      <div className="return__words">
        <p className="dialogue__speaker">{REGISTRAR_NAME}</p>
        <p className="return__line" onClick={typed.finish}>
          <span aria-hidden={typed.done ? undefined : true}>{typed.shown}</span>
          {!typed.done && <span className="dialogue__whole">{line}</span>}
        </p>
        <a className="return__home" href={hashFor(ENTRANCE)} data-testid="to-hq">
          Return to the reception
        </a>
      </div>
    </section>
  )
}
