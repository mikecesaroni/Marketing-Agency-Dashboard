// Self-check for the Video Script Studio's pure half: the picks, the
// "what is working" lines, the brief, the ask and the parser.
// Run: node scripts/check-script-studio.mjs

import {
  CHANGES,
  DAILY_LIMIT,
  LENGTHS,
  TOPICS,
  aggregateAds,
  askLabel,
  buildScriptBrief,
  checkScript,
  repairAsk,
  spelledNumber,
  hookFromAdName,
  ideasFor,
  parseScript,
  reviseAsk,
  scriptAsk,
  scriptToText,
  HOW_TO_RECORD,
  scriptsSummary,
  secondsFor,
  voiceBlock,
  workingLines,
} from '../supabase/functions/_shared/scriptStudio.js'
import { phaseOf, playbookText } from '../src/lib/seasonPlaybook.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

// ------------------------------------------------------------- the menus
check('ten topics, three lengths, six one-tap changes', [TOPICS.length, LENGTHS.length, CHANGES.length], [10, 3, 6])
check('no em dashes in anything a client taps', /[—–]/.test(JSON.stringify([TOPICS, LENGTHS, CHANGES])), false)
check('a daily wall exists', DAILY_LIMIT >= 20, true)

// ------------------------------------------------------ what is working
const rows = [
  { ad_id: 'a1', ad_name: 'WC_Fall | 2026-09-20 | Furnace tune-up', spend: 270, leads: 9 },
  { ad_id: 'a1', ad_name: 'WC_Fall | 2026-09-20 | Furnace tune-up', spend: 30, leads: 1 },
  { ad_id: 'a2', ad_name: 'WC_Year-round | 2026-09-01 | Meet the owner', spend: 250, leads: 0 },
  { ad_id: 'g1', ad_name: 'WC_Search', spend: 240, leads: 4 },
]
const ads = aggregateAds(rows)
check('ads add up by ad and sort by leads', ads.map((a) => [a.name.split('|').pop().trim(), a.leads, a.spend]), [['Furnace tune-up', 10, 300], ['WC_Search', 4, 240], ['Meet the owner', 0, 250]])
check('the hook is the last part of a WC name', [hookFromAdName('WC_Fall | 2026-09-20 | Furnace tune-up'), hookFromAdName('WC_Search'), hookFromAdName('')], ['Furnace tune-up', 'Search', ''])
const working = workingLines({ ads, weeks: [{ week_start: '2026-09-28', jobs_booked: 3, revenue: 9000 }, { week_start: '2026-09-21', jobs_booked: null }] })
check('a plain line per ad with leads, cost each, and the jobs line', working.map((w) => w.text), [
  'Your “Furnace tune-up” ad brought 10 leads in the last 90 days, about $30 each.',
  'Your “Search” ad brought 4 leads in the last 90 days, about $60 each.',
  'You told us 3 jobs were booked from the ads over 1 week, worth about $9,000.',
])
check('no leads yet reads as a promise, not a blank', workingLines({ ads: [{ name: 'x', leads: 0, spend: 10 }] }).map((w) => w.kind), ['none'])
check('nothing running, nothing said', workingLines({}), [])

// ---------------------------------------------------------------- the picks
const phase = phaseOf({ industry: 'HVAC', market: 'Manchester, NH', today: new Date('2026-10-16') })
const ideas = ideasFor({ phase, working, has: { reviews: '4.9 stars from 312 reviews' } })
check('three picks: the season, what is working, the proof', ideas.map((i) => i.topic), ['season', 'problem', 'review'])
check('the season pick is the phase’s lead hook with the month', [ideas[0].title, /It is October/.test(ideas[0].why)], [phase.hooks[0], true])
check('the working pick names the ad', /Furnace tune-up/.test(ideas[1].title), true)
check('topics used this week move the picks on', ideasFor({ phase, working, has: { reviews: '4.9' }, used: ['season', 'review'] }).map((i) => i.topic), ['problem', 'owner', 'emergency'])
check('nothing known still gives three', ideasFor({}).map((i) => i.topic), ['owner', 'tip', 'faq'])
check('never two picks of one topic', new Set(ideas.map((i) => i.topic)).size, 3)

// ---------------------------------------------------------------- the brief
const facts = {
  name: 'Prime Heating & Cooling',
  industry: 'HVAC',
  market: 'Manchester, NH',
  intake: { business_name: 'Prime Heating & Cooling', owner_name: 'Ethan', target_cities: 'Manchester, Nashua', reviews_star_rating: '4.9', reviews_count: '312', phone_for_ads: '603-555-0100', cta_offering: '$89 furnace tune-up', financing_available: true, words_to_avoid: 'cheap', meta_ad_budget_per_day: 50, call_notes: 'secret agency notes' },
  website: 'Family-owned since 2011. Furnace and AC installs, repairs, tune-ups.',
  working,
  usedHooks: ['Be ready for winter'],
  recentScripts: ['Meet the owner'],
  transcripts: ['Hey folks, Ethan here from Prime. Quick one today about your furnace filter.'],
  voice: { goes_by: 'Ethan', person: 'i', tone: 'friendly', avoid: 'cheap, deal', sign_off: 'Stay warm out there.' },
}
const playbook = playbookText(phase, { tradeWords: 'heating and cooling', market: 'Manchester, NH' })
const brief = buildScriptBrief(facts, { playbook, today: new Date('2026-10-16') })
check('the brief is the owner talking in the first person', /The owner, Ethan, reads your script/.test(brief) && /first person/.test(brief), true)
check('the facts are in: towns, reviews, phone, offer, financing', ['Manchester, Nashua', '4.9 stars, 312 reviews', '603-555-0100', '$89 furnace tune-up', 'Financing: yes'].every((s) => brief.includes(s)), true)
// "Saying low monthly payments being offered is huge" (2026-11-10): with
// financing on file the brief says to say it, in the hook playbook and the
// rules; without it, never to promise it.
check('financing on file: the brief says to say low monthly payments, as the offer on a big job', [/Financing: yes \(say it: low monthly payments/.test(brief), /Financing is on file: every script about a replacement/.test(brief), /SAY THE MONTHLY PAYMENT/.test(brief), /THE MONTHLY NUMBER \(finance the big stuff/.test(brief)], [true, true, true, true])
check('no financing on file: never promised', /No financing on file: never promise financing/.test(buildScriptBrief({ ...facts, intake: { ...facts.intake, financing_available: false } }, { playbook })), true)
check('what is working and the hooks to avoid are in', /Furnace tune-up” ad brought 10 leads/.test(brief) && /do not open with these\): Be ready for winter/.test(brief) && /do not repeat these\): Meet the owner/.test(brief), true)
check('how they talk is in, with their own words', /goes by Ethan/.test(brief) && /Stay warm out there/.test(brief) && /Ethan here from Prime/.test(brief), true)
check('the season is in', /It is October/.test(brief), true)
check('the website fact sheet is in', /Family-owned since 2011/.test(brief), true)
check('the rules: no ID numbers, no brackets, no em dashes, the pace', [/Never a licence/.test(brief), /No brackets/.test(brief), /No em dashes/.test(brief), /3 words a second/.test(brief)], [true, true, true, true])
check('the output is one JSON object with the fields the page reads', ['"title"', '"why_now"', '"seconds"', '"hook"', '"lines"', '"say"', '"caption"', '"cta"', '"film_it"'].every((k) => brief.includes(k)) && !brief.includes('"show"'), true)
check('no on-screen words asked for: the owner just talks', !brief.includes('"on_screen"') && /No on-screen text/.test(brief), true)
check('nothing the client should not see', /secret agency notes|meta_ad_budget|50\/day/.test(brief), false)
check('the voice block alone reads', /Tone: friendly neighbour/.test(voiceBlock(facts.voice)), true)

// ------------------------------------------------------------------ the ask
const ask = scriptAsk({ topic: 'season', length: '30', speaker: 'owner', setting: 'truck', tone: 'straight', extra: 'mention we are open Saturdays', idea: ideas[0] })
check('the ask names the length in seconds and words', /30-second video script \(about 90 spoken words\)/.test(ask), true)
check('the pick, the topic, who, where, tone and the extra are in', [new RegExp(`It is this one: "${ideas[0].title}"`).test(ask), /this month’s offer/.test(ask), /just me, talking to the camera/.test(ask), /Filmed in the truck/.test(ask), /Tone: straight talk/.test(ask), /open Saturdays/.test(ask)], [true, true, true, true, true, true])
check('a voiceover ask says the owner is heard, not seen', /heard, not seen/.test(scriptAsk({ speaker: 'voiceover' })), true)
check('a two-person ask marks the tech’s lines', /"Tech: \.\.\."/.test(scriptAsk({ speaker: 'tech' })), true)
check('unknown taps fall back', /15-second/.test(scriptAsk({ length: '15', topic: 'zzz' })) && /this month’s offer/.test(scriptAsk({ topic: 'zzz' })), true)

// --------------------------------------------------------------- the parser
const reply = `Here you go:\n\`\`\`json\n{"title":"Furnace tune-up before the freeze","why_now":"October is tune-up month","seconds":30,"hook":"Your furnace has not run since March.","lines":[{"say":"Your furnace has not run since March.","show":"You at the truck"},{"say":"Eighty-nine dollars, we check it top to bottom — before the first cold night.","show":"The furnace"},{"say":"Call 603-555-0100.","show":"The number on screen"}],"on_screen":["$89 tune-up","Before the freeze"],"caption":"$89 furnace tune-up in Manchester. Call 603-555-0100. #hvac #manchesternh","cta":"Call us today.","film_it":"Stand by the truck in daylight, phone upright."}\n\`\`\``
const script = parseScript(reply)
check('the JSON is found inside the fence and the words around it', script?.title, 'Furnace tune-up before the freeze')
check('three lines, the words only (camera directions dropped)', script.lines.map((l) => [l.say.length > 0, 'show' in l]), [[true, false], [true, false], [true, false]])
check('an em dash never reaches the client', /[—–]/.test(JSON.stringify(script)), false)
check('the hook is the first line', script.hook, script.lines[0].say)
check('seconds and the caption come through', [script.seconds, /#hvac/.test(script.caption)], [30, true])
check('junk is null, one line is null', [parseScript('no json here'), parseScript('{"title":"x","lines":[{"say":"only one"}]}')], [null, null])
check('string lines are coerced and an old on_screen list is dropped', (() => {
  const p = parseScript('{"lines":["Hello there neighbours.","Call us."],"on_screen":["Call today"]}')
  return [p.lines.length, 'on_screen' in p]
})(), [2, false])
check('seconds are counted when missing', parseScript('{"lines":[{"say":"one two three four five"},{"say":"six seven eight nine ten"}]}').seconds, 3)
check('the reading time adds the spoken words at 3 a second', secondsFor([{ say: 'one two three four five six seven eight nine ten' }, { say: 'eleven twelve thirteen fourteen fifteen' }]), 5)

// ------------------------------------------------------------- the changes
const rev = reviseAsk(script, 'shorter', 'keep the phone number')
check('a change carries the script and the instruction', /Furnace tune-up before the freeze/.test(rev) && /Make it shorter/.test(rev) && /keep the phone number/.test(rev), true)
check('an unknown change with words uses the words', /Rewrite it in Spanish/.test(reviseAsk(script, 'nope', 'Rewrite it in Spanish')), true)

// ---------------------------------------------------------------- the text
const text = scriptToText(script, { name: 'Prime' })
check('plain text for copy and share', text.startsWith('FURNACE TUNE-UP BEFORE THE FREEZE\nAbout 30 seconds · Prime') && /1\. Your furnace has not run since March\.\n2\. Eighty-nine dollars/.test(text) && !/Show:/.test(text) && /Caption to post:/.test(text) && !/On screen/.test(text), true)
check('the copied text ends with how to record, the same ten lines the page shows', text.endsWith(['HOW TO RECORD', ...HOW_TO_RECORD.map((t) => `• ${t}`)].join('\n')) && HOW_TO_RECORD.length === 10, true)
check('the tips say to hold the phone, to stand by the truck or the system, never to open on a name, and to film the three openers', [HOW_TO_RECORD[0].startsWith('Hold the phone yourself'), HOW_TO_RECORD[1].startsWith('Stand in front of your branded truck'), HOW_TO_RECORD.some((t) => t.startsWith('Never start with your name or a hello')), HOW_TO_RECORD.some((t) => t.startsWith('Film the first line three ways'))], [true, true, true, true])
check('the tips come after the caption, so the script reads first', text.indexOf('Caption to post:') < text.indexOf('HOW TO RECORD'), true)
check('the ask as a line', askLabel({ topic: 'season', length: '30', setting: 'truck' }), 'This month’s offer · 30 seconds · in the truck')
check('the CRM summary', [scriptsSummary([]), scriptsSummary([{ status: 'filmed' }, { status: 'archived' }, { status: 'new' }])], ['No scripts yet. Send them the link and the first three picks are waiting.', '3 scripts · 1 filmed · 1 set aside'])

// ------------------------------------------------- the framework (2026-12-09)
// "come up with full encompassing logic for scripts and script writing for
// clients, with the framework and everything". Five beats, the offer by
// second ten, three openers, and a check before the owner sees a script.
check('the brief carries the framework, the hook playbook and our own video results', [/THE SCRIPT FRAMEWORK: FIVE BEATS/.test(brief), /THE HOOK: THE FIRST THREE SECONDS/.test(brief), /WHAT OUR OWN VIDEOS SAY/.test(brief), /offer said inside the first 30 words: \$52/.test(brief)], [true, true, true, true])
check('the lengths are worked out at 3 words a second', [/15 seconds, about 45 words/.test(brief), /30 seconds, about 90 words/.test(brief), /60 seconds, about 180 words/.test(brief)], [true, true, true])
check('the brief no longer puts the owner\'s name in line two; the company rides in the offer', [/The second line is the owner's name/.test(brief), /with Prime Heating & Cooling riding in it/.test(brief), /\("I'm Ethan"\) with the ask at the end/.test(brief)], [false, true, true])
check('the output asks for a beat on every line and two other openers', ['"beat"', '"alt_hooks"'].every((k) => brief.includes(k)), true)
check('every topic has a recipe, and the ask carries the one tapped', [TOPICS.every((t) => /HOOK/.test(t.recipe) && /ASK/.test(t.recipe)), /Build it on these beats: HOOK \(a deadline/.test(ask), /only the HOOK, the OFFER and the ASK fit/.test(scriptAsk({ topic: 'tip', length: '15' }))], [true, true, true])
check('no em dashes in any recipe', TOPICS.some((t) => /[—–]/.test(t.recipe)), false)

const framed = parseScript(JSON.stringify({
  title: 'Furnace before the freeze',
  lines: [
    { beat: 'hook', say: 'Manchester, the first hard freeze is ten days out.' },
    { beat: 'offer', say: 'Right now at Prime we do an $89 furnace tune-up, top to bottom.' },
    { beat: 'whatever', say: 'A furnace that sat since March is the one that quits on the first cold night.' },
    { beat: 'ask', say: 'I\'m Ethan, I own Prime. Tap the button under this video.' },
  ],
  alt_hooks: ['Your furnace has not run since March.', 'Three weeks to Thanksgiving — that is the week it quits.', 'a third one is dropped'],
}))
check('a parsed script keeps its beats (an unknown one is dropped) and two openers, dashes cleaned', [framed.lines.map((l) => l.beat || ''), framed.alt_hooks], [['hook', 'offer', '', 'ask'], ['Your furnace has not run since March.', 'Three weeks to Thanksgiving, that is the week it quits.']])
check('an older script with no beats or openers still parses as before', [parseScript('{"lines":[{"say":"One."},{"say":"Two."}]}').alt_hooks, 'beat' in parseScript('{"lines":[{"say":"One."},{"say":"Two."}]}').lines[0]], [[], false])
check('the copied text lists the two openers to film', /Also film line 1 these ways \(one take each\):\nA\. Your furnace has not run since March\.\nB\. Three weeks/.test(scriptToText(framed)), true)

const onFile = facts.intake
const check30 = (s, extra = {}) => checkScript(s, { intake: onFile, seconds: 30, ...extra }).map((p) => p.code)
const ninety = (first, rest) => ({ lines: [{ say: first }, ...rest.map((say) => ({ say }))], alt_hooks: ['a', 'b'] })
const filler = 'and we will look at every part of it and tell you straight what it needs before any work starts so there are no surprises on the bill at the end of the day here in town'
check('a script built on the framework passes clean', check30(ninety('Manchester, the first hard freeze is ten days out.', ['Right now at Prime we do an $89 furnace tune-up, top to bottom.', filler, 'If it needs replacing, it is low monthly payments, nothing down.', 'I\'m Ethan, I own Prime. Tap the button under this video.'])), [])
check('a greeting first is caught', check30(ninety('Hey guys, Ethan here with Prime.', ['Right now we do an $89 furnace tune-up.', filler, filler, 'Tap the button.'])).includes('greeting'), true)
check('the owner\'s name first is caught too', check30(ninety('I\'m Ethan from Prime and the freeze is coming.', ['Right now we do an $89 furnace tune-up.', filler, filler, 'Tap the button.'])).includes('name_first'), true)
check('an offer after the first third is late; none at all is missing', [check30(ninety('The freeze is coming.', [filler, filler, 'Our $89 tune-up checks it all.', 'Tap the button.'])).includes('late_offer'), check30(ninety('The freeze is coming.', [filler, filler, filler, 'Tap the button.'])).includes('no_offer')], [true, true])
check('a replacement with financing on file and no monthly payment said is caught', check30(ninety('Your furnace is fifteen years old.', ['Right now at Prime we will replace it for less than you think, with a free estimate.', filler, filler, 'Tap the button.'])).includes('no_financing'), true)
check('a dollar figure or a review count not on file is caught, the real ones pass', [checkScript(ninety('Save $1,500 on a new system this month.', ['Free estimate.']), { intake: onFile, only: ['invented_number'] }).map((p) => p.text)[0], checkScript(ninety('An $89 tune-up and 312 reviews.', ['Free.']), { intake: onFile, only: ['invented_number'] }).length, checkScript(ninety('Over 500 reviews in Manchester.', ['Free.']), { intake: onFile, only: ['invented_number'] }).map((p) => p.code)], ['It says $1,500, which is not in anything on file. Use only the real figures, or leave the number out.', 0, ['invented_number']])
check('a number the owner typed in the ask counts as on file', checkScript(ninety('Save $1,500 on a new system this month.', ['Free estimate.']), { intake: onFile, extra: 'we are doing $1,500 off this month', only: ['invented_number'] }).length, 0)
check('an ID number, a marketing word and a long hook are caught', check30(ninety('Licensed under license number 12345 and the freeze is coming to Manchester this week for sure', ['Right now a seamless $89 tune-up.', filler, filler, 'Tap the button.'])).filter((c) => ['id_number', 'marketing_words', 'long_hook'].includes(c)), ['long_hook', 'id_number', 'marketing_words'])
check('the length is judged against 3 words a second', [check30({ lines: [{ say: 'Free tune-up.' }, { say: 'Tap the button.' }], alt_hooks: ['a', 'b'] }).includes('length'), checkScript({ lines: [{ say: 'Free tune-up this week in Manchester.' }, { say: filler }, { say: 'Tap the button.' }], alt_hooks: ['a', 'b'] }, { intake: onFile, seconds: 15 }).some((p) => p.code === 'length')], [true, false])
check('missing openers are noted but do not ask for a repair', checkScript({ lines: [{ say: 'Free tune-up.' }, { say: 'Tap.' }] }, { intake: onFile, only: ['openers'] }), [{ code: 'openers', text: 'It has fewer than two other openers to film.', hard: false }])
check('no offer on file: the offer rules stay quiet', checkScript(ninety('The freeze is coming.', [filler, filler, filler, 'Tap the button.']), { intake: {}, seconds: 30 }).map((p) => p.code).filter((c) => /offer|financing/.test(c)), [])
check('a one-tap change runs only what it is told to', checkScript(ninety('Hey there.', [filler]), { intake: onFile, only: ['greeting'] }).map((p) => p.code), ['greeting'])
// Found by the first live script (2026-12-09): numbers are spelled out the
// way an owner says them, and an offer can be on the website and not the intake.
check('spelled numbers read as numbers', [spelledNumber('a hundred and forty nine'), spelledNumber('fifteen hundred'), spelledNumber('two thousand five hundred'), spelledNumber('eighty nine'), spelledNumber('twenty-five'), spelledNumber('a thousand'), spelledNumber('plenty')], [149, 1500, 2500, 89, 25, 1000, null])
const site = 'OFFERS AND SPECIALS\n- "$149 Flat rate" Heating Tune-Up Special\nPROOF\n- "25+ Yrs Experience."'
const said = (line, extra = {}) => checkScript(ninety('The freeze is here.', [line]), { intake: {}, website: site, only: ['invented_number'], ...extra }).map((p) => p.text)
check('a spelled-out price is checked like a written one: on file passes, invented is caught', [said('It is a hundred and forty nine dollars flat.'), said('It is two hundred and forty nine dollars flat.')], [[], ['It says "two hundred and forty nine dollars", which is not in anything on file. Use only the real figures, or leave the number out.']])
check('a monthly figure and years in business, spelled out, are checked too', [said('Twenty five years across Rhode Island.'), said('Thirty years in business.').length, said('A new furnace for eighty nine a month.').length], [[], 1, 1])
check('the title and the caption are checked as well as the lines', checkScript({ title: '$99 Tune-Up', lines: [{ say: 'Free.' }, { say: 'Tap.' }], caption: 'Only $79 this week' }, { intake: {}, website: site, only: ['invented_number'] })[0]?.text, 'It says $99, $79, which is not in anything on file. Use only the real figures, or leave the number out.')
check('an offer on the website fact sheet counts as on file', checkScript(ninety('The freeze is here.', [filler, filler, filler, 'Tap the button.']), { intake: {}, website: site, seconds: 30 }).map((p) => p.code).includes('no_offer'), true)

const repair = repairAsk(framed, [{ code: 'late_offer', text: 'The offer comes late.' }])
check('the repair ask carries the script, the misses, and asks for JSON only', [repair.startsWith('Here is the script as it stands:\n{'), repair.includes('- The offer comes late.'), repair.endsWith('Return the JSON object only.')], [true, true, true])

// The form's offer answers (2026-12-14, "fix the offers so the writers use them").
const offered = buildScriptBrief({ ...facts, offerLines: [['The offer to run', 'Free tune-up (in their words: $50 off)'], ['Specials running now (OK to advertise)', 'Seniors: $25 off'], ['Offers they never want run (never write these)', 'Not the cheapest in town']], financing: false }, { playbook, today: new Date('2026-10-16') })
check('the brief carries every offer answer, says never-run is off limits, and the team\'s financing answer wins', [/The offer to run: Free tune-up \(in their words: \$50 off\)/.test(offered), /Specials running now \(OK to advertise\): Seniors: \$25 off/.test(offered), /never write these\): Not the cheapest in town/.test(offered), /Never one listed under "Offers they never want run"/.test(offered), /Financing: no/.test(offered), /No financing on file: never promise financing/.test(offered), /Offers and guarantees they run:/.test(offered)], [true, true, true, true, true, true, false])
check('without the offer lines the brief reads the intake as before', /Offers and guarantees they run:/.test(brief), true)
check('a special\'s price counts as on file, and an offer only on the specials list counts as an offer', [checkScript(ninety('Seniors save $25 this week.', ['Free.']), { intake: {}, offers: 'Specials running now (OK to advertise): Seniors: $25 off', only: ['invented_number'] }).length, checkScript(ninety('The freeze is here.', [filler, filler, filler, 'Tap the button.']), { intake: {}, offerOnFile: true, seconds: 30 }).map((p) => p.code).includes('no_offer')], [0, true])
check('the team\'s "no financing" stops the monthly-payment check even with an older yes on the intake', checkScript(ninety('Your furnace is fifteen years old.', ['Right now we will replace it, free estimate.', filler, filler, 'Tap.']), { intake: { financing_available: true }, financing: false, only: ['no_financing'] }).length, 0)

// What is deployed is the build (deploy.ts loads model.js at a pinned commit).
const { buildFunction } = await import('./build-function-model.mjs')
const { readFileSync } = await import('node:fs')
check('model.js is the build of the function and the shared script code as they stand (npm run function-model -- script-studio)', readFileSync(new URL('../supabase/functions/script-studio/model.js', import.meta.url), 'utf8') === (await buildFunction('script-studio')), true)

console.log(failures ? `\n${failures} check(s) failed` : '\nAll script studio checks pass')
process.exit(failures ? 1 : 0)
