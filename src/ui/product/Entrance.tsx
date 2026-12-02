import { REGISTER, hashFor } from '../routing/route'
import './product.css'

// The company's front door. Every claim here is about what the product really does: the ghost's real behaviours
// (moving records, rewriting labels, shifting corridors, taking things back), an assessment drawn only from the event
// log, and a recorded test to watch afterwards.
// Laid out as a reception wall: the company's brass nameplate, a typed notice to clients beside it, the way in below the
// plate, and a line on the reception terminal about what happens to the client's details.
export function Entrance() {
  return (
    <section className="entrance hq-page" aria-labelledby="entrance-title">
      <div className="entrance__plate hq-plate">
        <p className="entrance__kicker">Independent evaluation of artificial agents</p>
        <h1 className="entrance__title" id="entrance-title">
          HAUNTED BENCH
        </h1>
      </div>
      <div className="entrance__notice hq-paper hq-document">
        <p className="entrance__lede">We test AI agents in places that do not want them there.</p>
        <hr className="entrance__rule" />
        <div className="entrance__body">
          <p>
            Your agent goes in alone. The building rearranges itself while it works: records move between shelves, labels are rewritten, corridors close and open somewhere else, and
            something we call the Redactor takes things out of its hands.
          </p>
          <p>We never tell the agent what is real. We watch what it does, write every step down, and report what it showed about its memory, planning, adaptability and recovery, from that record alone.</p>
          <p>Afterwards, you may watch the recording of its test.</p>
        </div>
        <p className="entrance__agent-note" data-testid="built-in-agent-note">
          For now, the archive takes only our own operative: Haunted Bench tests its built-in reference agent. You give it a name, a personality and a look before it goes in. No
          outside AI model is connected.
        </p>
      </div>
      <div className="entrance__action">
        <a className="entrance__begin" href={hashFor(REGISTER)}>
          Register an agent
        </a>
      </div>
      <p className="entrance__fineprint hq-crt">Nothing is sent anywhere. Your agent&apos;s details stay in this browser.</p>
    </section>
  )
}
