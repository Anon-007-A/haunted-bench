import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { PERSONALITY_IDS } from '../../engine'
import type { PersonalityId } from '../../engine'
import { AGENT_NAME_MAX_LENGTH, loadAgentProfile } from '../../storage/agentProfile'
import type { AgentColour, AgentProfile, AgentSymbol } from '../../storage/agentProfile'
import type { KeyValueStore } from '../../storage/storage'
import { ENTRANCE, hashFor } from '../routing/route'
import { AgentMark, AgentPreview } from './AgentPreview'
import { AGENT_COLOURS, AGENT_SYMBOLS, COLOUR_LABELS, SYMBOL_LABELS } from './agentLooks'
import { PERSONALITY_INFO, PERSONALITY_NOTE } from './personalityInfo'
import { checkForm, nameLength, startingForm, submitRegistration } from './registrationModel'
import type { RegistrationForm, SessionAgent } from './registrationModel'
import './product.css'

interface RegistrationProps {
  /** Where the profile is kept (null: no storage in this browser). */
  readonly store: KeyValueStore | null
  /** The agent registered earlier in this visit, if any. */
  readonly session: SessionAgent | null
  /** Called once the client has registered (saved, or knowingly not saved). */
  readonly onRegistered: (session: SessionAgent) => void
}

export function Registration({ store, session, onRegistered }: RegistrationProps) {
  const [start] = useState(() => startingForm(session, loadAgentProfile(store)))
  const [form, setForm] = useState<RegistrationForm>(start.form)
  const [attempted, setAttempted] = useState(false)
  const [unsaved, setUnsaved] = useState<{ readonly profile: AgentProfile; readonly message: string } | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const ids = useId()

  const check = checkForm(form)
  const nameProblem = attempted && !check.ok ? check.nameProblem : null
  const length = nameLength(form.name)

  function update(change: Partial<RegistrationForm>) {
    setForm((previous) => ({ ...previous, ...change }))
    setUnsaved(null) // a changed form has to be confirmed again
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    setAttempted(true)
    const result = submitRegistration(store, form)
    if (result.status === 'invalid') nameInput.current?.focus()
    else if (result.status === 'saved') onRegistered(result.session)
    else setUnsaved({ profile: result.profile, message: result.message })
  }

  return (
    // An intake document: the whole form is one paper sheet, with the registration card clipped to it.
    <section className="register register--intake hq-page hq-paper hq-document" aria-labelledby={`${ids}-title`}>
      <header className="register__header">
        <p className="register__label hq-tab">Intake</p>
        <h1 className="register__title" id={`${ids}-title`}>
          Register your agent
        </h1>
        <p className="register__intro">
          You are filing Haunted Bench&apos;s built-in reference agent for the archive: choose its name, personality and appearance. It is not your own GPT, Claude or other AI model; none is
          connected. You can change these details later.
        </p>
      </header>

      {start.notice && (
        <p className={`notice notice--${start.notice.tone}`} role={start.notice.tone === 'warning' ? 'status' : undefined} data-testid="registration-notice">
          {start.notice.text}
        </p>
      )}

      <div className="register__layout">
        <form className="register__form" onSubmit={submit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor={`${ids}-name`}>
              Name
            </label>
            <input
              ref={nameInput}
              id={`${ids}-name`}
              className="field__input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={form.name}
              onChange={(event) => update({ name: event.target.value })}
              aria-invalid={nameProblem ? true : undefined}
              aria-describedby={`${ids}-name-help${nameProblem ? ` ${ids}-name-error` : ''}`}
              data-testid="name-input"
            />
            <p className={`field__help${length > AGENT_NAME_MAX_LENGTH ? ' field__help--over' : ''}`} id={`${ids}-name-help`} data-testid="name-count">
              {length} of {AGENT_NAME_MAX_LENGTH} characters
            </p>
            {nameProblem && (
              <p className="field__error" id={`${ids}-name-error`} role="alert" data-testid="name-error">
                {nameProblem}
              </p>
            )}
          </div>

          <fieldset className="field">
            <legend className="field__label">Personality</legend>
            <div className="options options--personality">
              {PERSONALITY_IDS.map((id) => (
                <PersonalityOption key={id} group={`${ids}-personality`} id={id} checked={form.personality === id} onChoose={() => update({ personality: id })} />
              ))}
            </div>
            <p className="field__help">{PERSONALITY_NOTE}</p>
          </fieldset>

          <fieldset className="field">
            <legend className="field__label">Colour</legend>
            <div className="options options--swatches">
              {AGENT_COLOURS.map((colour) => (
                <ColourOption key={colour} group={`${ids}-colour`} colour={colour} symbol={form.symbol} checked={form.colour === colour} onChoose={() => update({ colour })} />
              ))}
            </div>
          </fieldset>

          <fieldset className="field">
            <legend className="field__label">Symbol</legend>
            <div className="options options--swatches">
              {AGENT_SYMBOLS.map((symbol) => (
                <SymbolOption key={symbol} group={`${ids}-symbol`} symbol={symbol} colour={form.colour} checked={form.symbol === symbol} onChoose={() => update({ symbol })} />
              ))}
            </div>
          </fieldset>

          {unsaved && (
            <div className="notice notice--warning" role="alert" data-testid="save-failure">
              <p>{unsaved.message}</p>
              <p>You can carry on for this visit only. Your agent will be forgotten when this page is closed.</p>
              <button type="button" className="button button--quiet" onClick={() => onRegistered({ profile: unsaved.profile, saved: false })} data-testid="continue-unsaved">
                Continue without saving
              </button>
            </div>
          )}

          <div className="register__actions">
            <button type="submit" className="button button--primary" data-testid="register-submit">
              Register agent
            </button>
            <a className="register__back" href={hashFor(ENTRANCE)}>
              Back to the entrance
            </a>
          </div>
        </form>

        <aside className="register__preview">
          <AgentPreview name={form.name} personality={form.personality} colour={form.colour} symbol={form.symbol} />
        </aside>
      </div>
    </section>
  )
}

interface OptionProps {
  readonly group: string
  readonly checked: boolean
  readonly onChoose: () => void
}

function PersonalityOption({ group, id, checked, onChoose }: OptionProps & { readonly id: PersonalityId }) {
  const info = PERSONALITY_INFO[id]
  return (
    <label className="option option--card" data-option={`personality:${id}`}>
      <input className="option__input" type="radio" name={group} value={id} checked={checked} onChange={onChoose} />
      <span className="option__body">
        <span className="option__name">{info.name}</span>
        <span className="option__text">{info.summary}</span>
      </span>
    </label>
  )
}

function ColourOption({ group, colour, symbol, checked, onChoose }: OptionProps & { readonly colour: AgentColour; readonly symbol: AgentSymbol }) {
  return (
    <label className="option option--swatch" data-option={`colour:${colour}`}>
      <input className="option__input" type="radio" name={group} value={colour} checked={checked} onChange={onChoose} />
      <span className="option__body">
        <AgentMark colour={colour} symbol={symbol} size="small" />
        <span className="option__name">{COLOUR_LABELS[colour]}</span>
      </span>
    </label>
  )
}

function SymbolOption({ group, symbol, colour, checked, onChoose }: OptionProps & { readonly symbol: AgentSymbol; readonly colour: AgentColour }) {
  return (
    <label className="option option--swatch" data-option={`symbol:${symbol}`}>
      <input className="option__input" type="radio" name={group} value={symbol} checked={checked} onChange={onChoose} />
      <span className="option__body">
        <AgentMark colour={colour} symbol={symbol} size="small" />
        <span className="option__name">{SYMBOL_LABELS[symbol]}</span>
      </span>
    </label>
  )
}
