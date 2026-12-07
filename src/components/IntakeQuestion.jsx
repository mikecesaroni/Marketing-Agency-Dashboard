import { HOUR_DAYS } from '../lib/intakeQuestions'
import { RADIUS_CHIPS, optionsFor } from '../lib/clientForm'
import { toggleAnswer } from '../lib/marketingCheckup'
const chipClass = (on) =>
  `min-h-11 max-w-full rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium leading-snug transition ${
    on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700'
  }`

function Chips({ field, value, answers, onChange }) {
  const options = optionsFor(field, answers)
  const picked = Array.isArray(value) ? value : []
  const custom = picked.filter((item) => !options.some((option) => option.value === item))
  const tap = (option) => {
    let next = toggleAnswer(picked, option)
    if (field.max && next.length > field.max) next = next.slice(0, field.max)
    onChange(field.key, next)
  }
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group">
        {options.map((option) => (
          <button key={option.value} type="button" className={chipClass(picked.includes(option.value))} onClick={() => tap(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
      {field.allowOther && (
        <input
          className="mt-3 w-full min-h-11 rounded-xl border border-slate-300 px-3 text-sm"
          placeholder="Other"
          defaultValue={custom[0] || ''}
          onBlur={(event) => {
            const text = event.target.value.trim()
            const kept = picked.filter((item) => options.some((option) => option.value === item))
            onChange(field.key, text ? [...kept, text] : kept)
          }}
        />
      )}
      {field.max ? <p className="mt-2 text-xs text-slate-500">Pick up to {field.max}.</p> : null}
    </div>
  )
}

function Hours({ value, onChange }) {
  const grid = value || {}
  const setDay = (day, patch) => onChange('hours_grid', { ...grid, [day]: { ...(grid[day] || {}), ...patch } })
  const copyMonday = () => {
    const monday = grid.mon || { open: '08:00', close: '17:00', closed: false }
    const next = { ...grid }
    for (const day of ['tue', 'wed', 'thu', 'fri']) next[day] = { ...monday }
    onChange('hours_grid', next)
  }
  return (
    <div className="space-y-2">
      {HOUR_DAYS.map(([day, label]) => {
        const row = grid[day] || {}
        return (
          <div key={day} className="grid grid-cols-[5.5rem_1fr_1fr_auto] items-center gap-2">
            <span className="text-sm text-slate-700">{label.slice(0, 3)}</span>
            <input type="time" disabled={row.closed} value={row.open || ''} onChange={(event) => setDay(day, { open: event.target.value, closed: false })} className="min-h-11 rounded-lg border border-slate-300 px-2 text-sm" />
            <input type="time" disabled={row.closed} value={row.close || ''} onChange={(event) => setDay(day, { close: event.target.value, closed: false })} className="min-h-11 rounded-lg border border-slate-300 px-2 text-sm" />
            <label className="flex min-h-11 items-center gap-1 text-xs text-slate-600">
              <input type="checkbox" checked={Boolean(row.closed)} onChange={(event) => setDay(day, { closed: event.target.checked })} />
              Closed
            </label>
          </div>
        )
      })}
      <button type="button" onClick={copyMonday} className="min-h-11 text-sm font-medium text-slate-700 underline">
        Copy Monday to all weekdays
      </button>
    </div>
  )
}

function Repeat({ field, value, onChange }) {
  const rows = Array.isArray(value) && value.length ? value : [{}]
  const setRow = (index, key, next) => {
    const copy = rows.map((row, i) => (i === index ? { ...row, [key]: next } : row))
    onChange(field.key, copy)
  }
  return (
    <div className="space-y-3">
      {rows.map((row, index) => (
        <div key={index} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
          {field.columns.map((column) =>
            column.type === 'check' ? (
              <label key={column.key} className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={row[column.key] === true} onChange={(event) => setRow(index, column.key, event.target.checked)} />
                {column.label}
              </label>
            ) : (
              <input key={column.key} value={row[column.key] || ''} placeholder={column.label} onChange={(event) => setRow(index, column.key, event.target.value)} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm" />
            ),
          )}
        </div>
      ))}
      <button type="button" className="min-h-11 text-sm font-medium text-slate-700 underline" onClick={() => onChange(field.key, [...rows, {}])}>
        Add another
      </button>
    </div>
  )
}

function Upload({ field, files, onUpload, onSkip, skipped }) {
  return (
    <div>
      <label className="flex min-h-24 cursor-pointer items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-center text-sm text-slate-600">
        <input
          type="file"
          className="sr-only"
          accept={field.uploadKind === 'video' ? 'video/mp4,video/quicktime' : undefined}
          multiple={field.uploadKind !== 'coi'}
          capture={field.uploadKind === 'photo' ? 'environment' : undefined}
          onChange={(event) => {
            const list = [...(event.target.files || [])]
            event.target.value = ''
            list.forEach((file) => onUpload(field, file))
          }}
        />
        Tap to add {field.uploadKind === 'video' ? 'a video' : 'a file'}
      </label>
      <ul className="mt-2 space-y-1 text-sm text-slate-700">
        {files.map((file) => (
          <li key={file.id || file.file_name}>{file.file_name}</li>
        ))}
      </ul>
      {field.skipKey && (
        <label className="mt-3 flex min-h-11 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={skipped} onChange={(event) => onSkip(field.skipKey, event.target.checked)} />
          {field.skipLabel}
        </label>
      )}
    </div>
  )
}

function Choice({ field, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup">
      {(field.options || []).map((option) => (
        <button key={option.value} type="button" className={chipClass(value === option.value)} onClick={() => onChange(field.key, value === option.value && !field.required ? '' : option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  )
}

const inputClass = 'w-full min-h-11 rounded-xl border border-slate-300 px-3 text-base'

export default function IntakeQuestion({ field, answers, files, invalid, bookingUrl, onChange, onUpload }) {
  const value = answers[field.key]
  let control = null
  if (field.type === 'echo') {
    const picked = answers[field.echoOf]
    control = <p className="rounded-xl bg-slate-50 px-3 py-3 text-sm text-slate-700">{picked ? 'Answered above.' : 'Not answered yet. It is with the photos.'}</p>
  } else if (field.type === 'choice') control = <Choice field={field} value={value} onChange={onChange} />
  else if (field.type === 'chips' || field.type === 'multi') control = <Chips field={field} value={value} answers={answers} onChange={onChange} />
  else if (field.type === 'textarea') control = <textarea id={`q-${field.key}`} rows={3} className={inputClass} value={value || ''} placeholder={field.placeholder} onChange={(event) => onChange(field.key, event.target.value)} />
  else if (field.type === 'select') {
    control = (
      <select id={`q-${field.key}`} className={inputClass} value={value || ''} onChange={(event) => onChange(field.key, event.target.value)}>
        <option value="">Choose...</option>
        {(field.options || []).map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
    )
  } else if (field.type === 'radius') {
    control = (
      <div className="flex flex-wrap gap-2">
        {RADIUS_CHIPS.map((miles) => (
          <button key={miles} type="button" className={chipClass(String(value) === String(miles))} onClick={() => onChange(field.key, String(miles))}>{miles} miles</button>
        ))}
        <input className="min-h-11 w-28 rounded-xl border border-slate-300 px-3 text-sm" inputMode="numeric" placeholder="Other" value={RADIUS_CHIPS.includes(Number(value)) ? '' : value || ''} onChange={(event) => onChange(field.key, event.target.value)} />
      </div>
    )
  } else if (field.type === 'hours') control = <Hours value={answers.hours_grid} onChange={onChange} />
  else if (field.type === 'repeat') control = <Repeat field={field} value={value} onChange={onChange} />
  else if (field.type === 'upload') control = <Upload field={field} files={(files || []).filter((file) => file.kind === field.uploadKind)} skipped={answers[field.skipKey]} onSkip={onChange} onUpload={(item, file) => onUpload(item, file)} />
  else if (field.type === 'fee') {
    const fee = value || {}
    control = (
      <div className="space-y-2">
        <Choice field={{ ...field, options: [{ value: 'none', label: 'No fee' }, { value: 'fee', label: 'Yes, a fee' }, { value: 'waived', label: 'Yes, waived if they do the work' }] }} value={fee.kind} onChange={(_key, kind) => onChange(field.key, { ...fee, kind })} />
        {fee.kind && fee.kind !== 'none' ? <input className={inputClass} placeholder="$89" value={fee.amount || ''} onChange={(event) => onChange(field.key, { ...fee, amount: event.target.value })} /> : null}
      </div>
    )
  } else if (field.type === 'reviews') {
    control = (
      <div className="grid grid-cols-2 gap-2">
        <input className={inputClass} placeholder="Stars, e.g. 4.9" value={value?.stars || ''} onChange={(event) => onChange(field.key, { ...value, stars: event.target.value })} />
        <input className={inputClass} placeholder="How many reviews" value={value?.count || ''} onChange={(event) => onChange(field.key, { ...value, count: event.target.value })} />
      </div>
    )
  } else if (field.type === 'colors') {
    control = (
      <div className="grid grid-cols-2 gap-3">
        {['primary', 'secondary'].map((slot) => (
          <label key={slot} className="text-sm text-slate-600">
            {slot === 'primary' ? 'Main color' : 'Second color'}
            <input type="color" className="mt-1 h-11 w-full" value={value?.[slot] || '#1f2937'} onChange={(event) => onChange(field.key, { ...value, [slot]: event.target.value })} />
          </label>
        ))}
      </div>
    )
  } else if (field.type === 'ages') {
    control = (
      <div className="grid grid-cols-2 gap-2">
        <input className={inputClass} inputMode="numeric" placeholder="From" value={value?.min || ''} onChange={(event) => onChange(field.key, { ...value, min: event.target.value })} />
        <input className={inputClass} inputMode="numeric" placeholder="To" value={value?.max || ''} onChange={(event) => onChange(field.key, { ...value, max: event.target.value })} />
      </div>
    )
  } else if (field.type === 'pair') {
    control = (
      <div className="space-y-2">
        <input className={inputClass} placeholder="Skip these" value={value?.skip || ''} onChange={(event) => onChange(field.key, { ...value, skip: event.target.value })} />
        <input className={inputClass} placeholder="Grow into these" value={value?.grow || ''} onChange={(event) => onChange(field.key, { ...value, grow: event.target.value })} />
      </div>
    )
  } else if (field.type === 'address') {
    const address = value || {}
    const set = (key, next) => onChange(field.key, { ...address, [key]: next })
    control = (
      <div className="space-y-2">
        <input className={inputClass} placeholder="Street" value={address.street || ''} onChange={(event) => set('street', event.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <input className={inputClass} placeholder="City" value={address.city || ''} onChange={(event) => set('city', event.target.value)} />
          <input className={inputClass} placeholder="State" value={address.state || ''} onChange={(event) => set('state', event.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input className={inputClass} placeholder="ZIP" value={address.zip || ''} onChange={(event) => set('zip', event.target.value)} />
          <input className={inputClass} placeholder="Country" value={address.country || 'US'} onChange={(event) => set('country', event.target.value)} />
        </div>
      </div>
    )
  } else if (field.type === 'rep') {
    const rep = value || {}
    const set = (key, next) => onChange(field.key, { ...rep, [key]: next })
    control = (
      <div className="space-y-2">
        <input className={inputClass} placeholder="Name" value={rep.name || ''} onChange={(event) => set('name', event.target.value)} />
        <input className={inputClass} placeholder="Title" value={rep.title || ''} onChange={(event) => set('title', event.target.value)} />
        <input className={inputClass} placeholder="Email" value={rep.email || ''} onChange={(event) => set('email', event.target.value)} />
        <input className={inputClass} placeholder="Phone" value={rep.phone || ''} onChange={(event) => set('phone', event.target.value)} />
      </div>
    )
  } else if (field.type === 'contact') {
    const person = value || {}
    const set = (key, next) => onChange(field.key, { ...person, [key]: next })
    control = (
      <div className="space-y-2">
        {field.sameAs ? (
          <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={Boolean(person.same)} onChange={(event) => set('same', event.target.checked)} />
            Same as the Meta person
          </label>
        ) : null}
        {!person.same && field.roles?.includes('name') ? <input className={inputClass} placeholder="Name" value={person.name || ''} onChange={(event) => set('name', event.target.value)} /> : null}
        {!person.same && field.roles?.includes('cell') ? <input className={inputClass} placeholder="Phone" value={person.cell || ''} onChange={(event) => set('cell', event.target.value)} /> : null}
        {!person.same && field.roles?.includes('email') ? <input className={inputClass} placeholder="Email" value={person.email || ''} onChange={(event) => set('email', event.target.value)} /> : null}
        {field.roles?.includes('speed') ? (
          <Choice field={{ key: 'speed', options: [{ value: 'Same day', label: 'Same day' }, { value: '24 hours', label: 'Within 24 hours' }, { value: '2 to 3 days', label: '2 to 3 days' }] }} value={person.speed} onChange={(_key, speed) => set('speed', speed)} />
        ) : null}
      </div>
    )
  } else if (field.type === 'policies') {
    const pages = value || {}
    control = (
      <div className="space-y-2">
        <input className={inputClass} placeholder="Privacy policy page" value={pages.privacy || ''} onChange={(event) => onChange(field.key, { ...pages, privacy: event.target.value })} />
        <input className={inputClass} placeholder="SMS terms page" value={pages.terms || ''} onChange={(event) => onChange(field.key, { ...pages, terms: event.target.value })} />
        <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={Boolean(pages.make)} onChange={(event) => onChange(field.key, { ...pages, make: event.target.checked })} />
          We do not have one, please make one
        </label>
      </div>
    )
  } else if (field.type === 'busy') {
    const season = value || { busy: [], slow: [] }
    control = (
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Busy months</p>
        <Chips field={{ ...field, key: 'busy' }} value={season.busy} answers={answers} onChange={(_key, busy) => onChange(field.key, { ...season, busy })} />
        <p className="text-sm text-slate-600">Slow months</p>
        <Chips field={{ ...field, key: 'slow' }} value={season.slow} answers={answers} onChange={(_key, slow) => onChange(field.key, { ...season, slow })} />
      </div>
    )
  } else if (field.type === 'group') {
    const bag = value || {}
    control = (
      <div className="space-y-2">
        {field.parts.map((part) => (
          <input key={part.key} className={inputClass} placeholder={part.label} value={bag[part.key] || ''} onChange={(event) => onChange(field.key, { ...bag, [part.key]: event.target.value })} />
        ))}
      </div>
    )
  } else if (field.type === 'ein') {
    const onFile = answers.ein_on_file
    control = (
      <div>
        {onFile && !value ? <p className="mb-2 text-sm text-slate-600">On file, ending {onFile}. Type a new one only to replace it.</p> : null}
        <input
          id={`q-${field.key}`}
          inputMode="numeric"
          autoComplete="off"
          className={inputClass}
          placeholder="12-3456789"
          value={value || ''}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '').slice(0, 9)
            onChange(field.key, digits.length > 2 ? `${digits.slice(0, 2)}-${digits.slice(2)}` : digits)
          }}
        />
      </div>
    )
  } else if (field.type === 'calendar') {
    const choice = value || {}
    control = (
      <div className="space-y-3">
        {bookingUrl ? (
          <a href={bookingUrl} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white" onClick={() => onChange(field.key, { ...choice, choice: 'booked' })}>
            Open the calendar
          </a>
        ) : null}
        <button type="button" className={chipClass(choice.choice === 'callback')} onClick={() => onChange(field.key, { ...choice, choice: 'callback' })}>
          Have someone call me to book
        </button>
        {choice.choice === 'callback' ? <input className={inputClass} placeholder="A good time to call, if you know one" value={choice.note || ''} onChange={(event) => onChange(field.key, { ...choice, note: event.target.value })} /> : null}
      </div>
    )
  } else {
    control = (
      <input
        id={`q-${field.key}`}
        type={field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : field.type === 'tel' ? 'tel' : 'text'}
        className={inputClass}
        value={value || ''}
        placeholder={field.placeholder || field.example || ''}
        maxLength={field.maxLength}
        onChange={(event) => onChange(field.key, event.target.value)}
      />
    )
  }

  return (
    <article id={`q-${field.key}`} className={`rounded-2xl border bg-white p-4 shadow-sm ${invalid ? 'border-red-300' : 'border-slate-200'}`} data-qid={field.qid}>
      <h2 className="text-base font-semibold text-slate-900">{field.label}</h2>
      {field.help ? <p className="mt-1 text-sm text-slate-500">{field.help}</p> : null}
      {field.sameAs ? (
        <label className="mt-3 flex min-h-11 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={Boolean(answers.phone_same)} onChange={(event) => onChange('phone_same', event.target.checked)} />
          Same as my cell
        </label>
      ) : null}
      <div className={`mt-3 ${field.sameAs && answers.phone_same ? 'hidden' : ''}`}>{control}</div>
      {field.example && field.type !== 'choice' ? <p className="mt-2 text-xs text-slate-400">Example: {field.example}</p> : null}
    </article>
  )
}

