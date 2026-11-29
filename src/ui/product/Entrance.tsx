import { REGISTER, hashFor } from '../routing/route'
import './product.css'

// The company's front door. Every claim here is about what the product really does: the ghost's real behaviours
// (moving records, rewriting labels, shifting corridors, taking things back), an assessment drawn only from the event
// log, and a recorded test to watch afterwards.

export function Entrance() {
  return (
    <section className="entrance" aria-labelledby="entrance-title">
      <p className="entrance__kicker">Independent evaluation of artificial agents</p>
      <h1 className="entrance__title" id="entrance-title">
        HAUNTED BENCH
      </h1>
      <hr className="entrance__rule" />
      <p className="entrance__lede">We test AI agents in places that do not want them there.</p>
      <div className="entrance__body">
        <p>
          Your agent goes in alone. The building rearranges itself while it works: records move between shelves, labels are rewritten, corridors close and open somewhere else, and
          something we call the Redactor takes things out of its hands.
        </p>
        <p>We never tell the agent what is real. We watch what it does, write every step down, and report what it showed about its memory, planning, adaptability and recovery, from that record alone.</p>
        <p>Afterwards, you may watch the recording of its test.</p>
      </div>
      <a className="entrance__begin" href={hashFor(REGISTER)}>
        Register an agent
      </a>
      <p className="entrance__fineprint">Nothing is sent anywhere. Your agent&apos;s details stay in this browser.</p>
    </section>
  )
}
