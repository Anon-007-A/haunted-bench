import { EXPERIMENT_RULES } from '../../engine'
import type { ExperimentPlan, ExperimentRuleId, Intensity, Lighting } from '../../engine'
import { ACTS_LINE, INTENSITY_INFO, LIGHTING_INFO, PRESETS, presetOf, readPlan } from './experimentDesign'
import { GHOST_BEHAVIOURS } from './missions'
import './experiment.css'

// The experiment preparation station on the briefing: the human, who plays the Redactor, chooses the conditions the
// agent will face before it goes in. A prepared experiment can be chosen, or the conditions set one by one. Every control sets a real
// engine parameter (experiment.ts): which Redactor rules are on, their intensity, how far the agent sees. The readout
// says, from those settings alone, what the experiment challenges, what to watch for and what it cannot establish.

interface ExperimentDesignerProps {
  readonly plan: ExperimentPlan
  readonly onChange: (plan: ExperimentPlan) => void
  readonly disabled?: boolean
}

export function ExperimentDesigner({ plan, onChange, disabled = false }: ExperimentDesignerProps) {
  const preset = presetOf(plan)
  const reading = readPlan(plan)
  const toggle = (rule: ExperimentRuleId) => onChange({ ...plan, rules: EXPERIMENT_RULES.filter((r) => (r === rule ? !plan.rules.includes(r) : plan.rules.includes(r))) })
  return (
    <section className="lab hq-crt" aria-labelledby="lab-title" data-testid="experiment-designer" data-preset={preset?.id ?? 'custom'}>
      <header className="lab__header">
        <p className="lab__ref mission-card__ref">Preparation station · Your experiment</p>
        <h2 className="lab__title" id="lab-title">
          Design the experiment
        </h2>
        <p className="lab__lede">Choose which of the Redactor’s rules run by themselves, how hard, and in what light. The agent is not told what you choose: it meets them in the archive.</p>
      </header>

      <fieldset className="lab__presets" disabled={disabled}>
        <legend className="lab__label">Prepared experiments</legend>
        <div className="lab__cards">
          {PRESETS.map((p) => (
            <label key={p.id} className={`lab__card${preset?.id === p.id ? ' lab__card--on' : ''}`} data-preset-card={p.id}>
              <input type="radio" name="lab-preset" className="lab__radio option__input" checked={preset?.id === p.id} onChange={() => onChange(p.plan)} />
              <span className="lab__card-body">
                <span className="lab__card-name">{p.name}</span>
                <span className="lab__card-question">{p.question}</span>
              </span>
            </label>
          ))}
        </div>
        {!preset && <p className="lab__custom" data-testid="custom-note">Custom conditions</p>}
      </fieldset>

      <div className="lab__bench">
        <fieldset className="lab__group" disabled={disabled}>
          <legend className="lab__label">The Redactor’s rules</legend>
          {EXPERIMENT_RULES.map((rule) => (
            <label key={rule} className="lab__switch" data-rule={rule}>
              <input type="checkbox" className="option__input" checked={plan.rules.includes(rule)} onChange={() => toggle(rule)} />
              <span className="lab__switch-lever" aria-hidden="true" />
              <span className="lab__switch-name">{GHOST_BEHAVIOURS[rule]?.name ?? rule}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="lab__group" disabled={disabled}>
          <legend className="lab__label">Intensity</legend>
          <div className="lab__segments">
            {(['mild', 'standard', 'severe'] as const).map((intensity: Intensity) => (
              <label key={intensity} className={`lab__segment${plan.intensity === intensity ? ' lab__segment--on' : ''}`}>
                <input type="radio" name="lab-intensity" className="option__input" checked={plan.intensity === intensity} onChange={() => onChange({ ...plan, intensity })} />
                <span className="lab__segment-text">{INTENSITY_INFO[intensity].name}</span>
              </label>
            ))}
          </div>
          <p className="lab__note">{plan.rules.length > 0 ? INTENSITY_INFO[plan.intensity].line : 'No rules are on, so intensity changes nothing.'}</p>
          <p className="lab__label lab__label--second">Lighting</p>
          <div className="lab__segments">
            {(['lit', 'dim'] as const).map((lighting: Lighting) => (
              <label key={lighting} className={`lab__segment${plan.lighting === lighting ? ' lab__segment--on' : ''}`}>
                <input type="radio" name="lab-lighting" className="option__input" checked={plan.lighting === lighting} onChange={() => onChange({ ...plan, lighting })} />
                <span className="lab__segment-text">{LIGHTING_INFO[lighting].name}</span>
              </label>
            ))}
          </div>
          <p className="lab__note">{LIGHTING_INFO[plan.lighting].line}</p>
        </fieldset>
      </div>

      <div className="lab__readout" data-testid="experiment-readout">
        <div className="lab__read">
          <h3 className="lab__read-title">This experiment challenges</h3>
          <p className="lab__skills" data-testid="readout-challenges">
            {reading.challenges.map((skill) => (
              <span key={skill} className="lab__skill">
                {skill}
              </span>
            ))}
          </p>
        </div>
        <div className="lab__read">
          <h3 className="lab__read-title">Watch for</h3>
          <ul className="lab__list" data-testid="readout-watch">
            {reading.watch.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="lab__read">
          <h3 className="lab__read-title">It cannot establish</h3>
          <ul className="lab__list lab__list--muted" data-testid="readout-cannot">
            {reading.cannot.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div className="lab__read lab__read--token">
          <h3 className="lab__read-title">Your acts</h3>
          <p className="lab__token">
            <span className="lab__token-mark" aria-hidden="true" />
            {ACTS_LINE}
          </p>
        </div>
      </div>
    </section>
  )
}
