# Sheba AI

A Bangla-speaking AI receptionist for Bangladeshi dental clinics. Patients call from the browser and talk to Mitu, the receptionist, in natural Bangladeshi Bangla: she books, reschedules and cancels appointments, answers questions about the clinic, refuses to give medical advice and hands anything else to staff. Every call is filed into a staff portal with its transcript, validated details and recording.

A personal project by Ratul Saha.

| | |
|---|---|
| Live demo (talk to the caller from the hero) | https://sheba-ai-voice.vercel.app |
| Staff portal | https://sheba-ai-voice.vercel.app/portal (demo login on request) |

The clinic ("Dhaka Dental Care"), its doctors, fees and all patient data are fictional. Please use made-up details when you try the caller.

## Screenshots

| Landing page | বাংলা |
|---|---|
| ![Hero with the 3D voice orb and the "Talk to our Bangla caller" button](docs/screenshots/landing-hero.png) | ![The same hero in Bangla](docs/screenshots/landing-hero-bangla.png) |

**One call in the staff portal:** summary, captured details with validation badges, the Bangla transcript with speakers, timestamps and English, caller lines corrected from the recording, the recording itself, and every tool the agent called.

![Call detail in the staff portal](docs/screenshots/portal-call-detail.png)

| Call list | On a phone |
|---|---|
| ![Searchable, filterable call list](docs/screenshots/portal-calls.png) | ![Landing page on a phone](docs/screenshots/landing-mobile.png) |

<details>
<summary>Data model page in the portal</summary>

![How a call becomes data, every table and how fields are validated](docs/screenshots/portal-data-model.png)

</details>

The screenshots show calls made by the synthetic test caller. They are regenerated with `node scripts/screenshots.mjs`.

## Try it in two minutes

1. Open the landing page and click **Talk to our Bangla caller**. Allow the microphone (headphones work best).
2. Mitu, the receptionist, greets you. Say something like *"আমার দাঁতে ব্যথা, কালকে সন্ধ্যায় একটা appointment লাগবে"*. Give a made-up name and an 11-digit number starting `01`.
3. Confirm the booking and say thanks. She hangs up herself, or you can press **End call**.
4. Open the portal, sign in, and the call is at the top of the list with its transcript, the captured details and the booking.

Other things worth trying: ask if the clinic is open on Friday (it is not), ask what scaling costs, ask which medicine to take for the pain (she declines and offers a callback), interrupt her mid-sentence, or mix English into your Bangla.

## How it works

```
Browser                                   Next.js on Vercel (Singapore)            Supabase (Singapore)
───────                                   ─────────────────────────────            ────────────────────
click "Talk to our Bangla caller"
  │  POST /api/voice/session ───────────▶ create calls row ───────────────────────▶ calls
  │                                        read clinic, doctors, fees, FAQs ◀─────── reference tables
  │                                        mint single-use Gemini token with
  │  ◀── voice token + call token ──────── model, voice, prompt and tools locked in
  │
  ├─ microphone ──16 kHz PCM──▶ Gemini Live API (speech to speech) ──24 kHz PCM──▶ speakers
  │
  │  model asks for a tool (check a slot, book, ...)
  │  POST /api/calls/:id/tool ──────────▶ validate phone, name, date, slot
  │  ◀── result, relayed to the model ──── write appointment / callback ──────────▶ appointments, patients,
  │                                        log the action                            callbacks, call_events
  hang up
  │  PUT recording to a signed URL ──────────────────────────────────────────────▶ private storage bucket
  │  POST /api/calls/:id/finalize ──────▶ store transcript
  │                                        language model reads the transcript
  │                                        code validates every extracted field ──▶ transcript_turns,
  │                                        status from the tool audit trail          call_extractions, calls
  ▼
Portal (signed-in staff) ◀──────────────── row-level security ◀──────────────────── reads + realtime
```

Three decisions shape this.

**The browser talks to the voice model directly.** Audio does not hop through our server, which is what keeps latency low and lets the model handle interruptions natively. The price is that the browser must hold a credential, so the server mints a token that works once, must be used within a minute, expires after 15 minutes, and has the model, voice, system prompt and tools locked into it. A visitor cannot reuse it for anything else, and the API key never leaves the server.

**The model never writes to the database.** When it wants to check a slot or book, the request goes to our server, which validates every argument and does the write. The agent cannot invent a free slot (slots come from the timetable minus bookings) and cannot store a malformed phone number (the tool rejects it and tells the agent how to ask again). A unique index on `(doctor_id, starts_at)` makes the database, not the model, the final guard against double booking.

**Call status comes from what happened, not from a model's opinion.** `booked`, `follow_up_needed` and so on are derived from the audit trail of tool calls. The language model that reads the transcript afterwards only supplies the summary, translations and details that no tool captured, and each of those is re-validated in code.

## Stack, and why

| Layer | Choice | Why |
|---|---|---|
| Voice | Gemini Live API, `gemini-3.1-flash-live-preview`, voice Zephyr, thinking level LOW | Speech to speech, so latency is low and barge-in works. Free tier with no daily request cap. In a listening test by a native speaker it spoke Bangladeshi rather than Kolkata Bangla, handled Bangla-English mixing, and carried warmth in its tone. Thinking is LOW rather than MINIMAL: with MINIMAL the model started skipping tool calls and inventing slots once the prompt grew (caught by the reschedule test), at the cost of about a second on turns that use two tools. |
| Filing after the call | `gemini-3.5-flash-lite`, falling back to `3.1-flash-lite` and `3.6-flash`, with a JSON schema | Reads the transcript **and the recording**: re-transcribes the caller's lines from the audio, translates, summarises and extracts. Retries and switches model when one is overloaded (it returned 503 "high demand" in testing). Code decides validity. |
| App | Next.js 16 (App Router), TypeScript, Tailwind 4 | Landing page, API routes and portal in one deployable app. |
| Database, auth, storage | Supabase Postgres in Singapore (`ap-southeast-1`) | One free service for relational data, staff login, realtime updates and private recording storage. Singapore is the closest region to Bangladesh. |
| Hosting | Vercel, functions pinned to Singapore (`sin1`) | Next to the database. |
| 3D | three.js with a custom shader | A displaced sphere that reacts to the live audio of both sides of the call. |

### Voice options considered (free tiers only)

| Option | Verdict |
|---|---|
| Gemini Live `3.1-flash-live-preview` | **Chosen.** Bangladeshi accent, understood Banglish after prompt work, natural tone. |
| Gemini Live `3.8-live` | Good accent, but often heard short or English-mixed utterances as Spanish, Chinese or German and could not recover. |
| Azure `bn-BD` neural voices in an STT → LLM → TTS chain | The only voices explicitly labelled Bangladesh. Kept as the fallback plan: more latency, flatter emotion, and Azure's Bangla speech recognition is `bn-IN` only. |
| Google Cloud TTS (Chirp 3 HD), Sarvam | Indian Bengali only. Ruled out. |
| ElevenLabs, OpenAI Realtime, Soniox | No usable free tier for this. Ruled out. |

### What prompt testing changed

The system prompt is in Bangla (`src/lib/voice/prompt.ts`) and each rule that came from a failure is marked `[tested]` and pinned by a unit test. Examples of what was found and fixed:

- It told callers who used English words to "please speak Bangla". It now treats Banglish and English as normal and replies in Bangla.
- When audio was unclear it answered in the language it thought it heard. It now treats that as line noise and asks the caller to repeat.
- It said "ডাক্তার বাবু" (a Kolkata form). Banned, with "ডাক্তার সাহেব" given instead; likewise দাদা/দিদি.
- With the greeting scripted word for word, the model sometimes returned the greeting's transcript but **no audio**. The greeting is now described rather than scripted. An integration test caught this.
- It asked a patient with toothache which service and which doctor they wanted. It now infers the service and books whoever is free.
- A caller who asked to speak to a doctor was pushed towards a booking and never got a callback. It now records the callback at once.
- It said goodbye but did not hang up. It now ends the call in the same turn as the goodbye.
- It said "I'm arranging a callback" and ended its turn without calling the tool, because the prompt told it to say "one moment" before every tool. It now calls the tool first and speaks after.
- It said it had found an appointment, and described one, without calling the lookup. Tool descriptions now say it knows nothing until the lookup returns, and the prompt forbids claiming any action before the tool says ok.
- The greeting once came out as "আসসালামু আসসালামু ওয়ালাইকুম"; the reply-to-salam rule now lives away from the greeting rule.
- From the two calls the developer made: "নামটা একটু tell করবেন?" (English verbs are now banned beyond common loanwords), the name was never repeated back (it now is, straight away), and a root canal was booked without its service code (it now passes the code so the fee and preparation are given).

## Data model

Postgres, two groups of tables. Full SQL is in `supabase/migrations/`.

**Call data** (written as calls happen)

| Table | One row per | Key fields |
|---|---|---|
| `calls` | call | `started_at`, `ended_at`, `duration_s`, `status`, `outcome`, `intent`, `summary_bn`, `summary_en`, `recording_path`, `patient_id` |
| `transcript_turns` | speaker turn | `call_id`, `seq`, `speaker`, `text_bn`, `text_en`, `text_raw`, `started_ms` |
| `call_extractions` | call (1:1) | `patient_name`, `patient_name_en`, `phone_raw`, `phone_e164`, `reason_for_visit`, `preferred_date`, `preferred_time`, `validation` |
| `call_events` | agent action | `call_id`, `type`, `payload` (tool name, arguments, result) |
| `patients` | phone number | `full_name`, `phone_e164` (unique per clinic) |
| `appointments` | booking | `patient_id`, `patient_name`, `doctor_id`, `service_id`, `call_id`, `starts_at`, `duration_min`, `status` |
| `staff` | portal user | `user_id`, `clinic_id`. Only accounts listed here can read anything. |
| `callbacks` | hand-over to staff | `call_id`, `patient_id`, `phone_e164`, `reason`, `status` |

**Clinic reference data** (read by the agent, never written by it): `clinics`, `doctors`, `doctor_schedules`, `services`, `faqs`.

`status` is what staff filter on: `booked`, `enquiry`, `follow_up_needed`, `incomplete`, `failed`. `outcome` is what the call did: `booked`, `rescheduled`, `cancelled`, `callback_needed`, `info_given`, `none`.

`call_extractions.validation` records, per field, whether it passed and where it came from, for example `{"phone": {"ok": true, "source": "tool"}}` or `{"phone": {"ok": false, "source": "transcript", "reason": "too_short"}}`. The portal shows these as badges. A number that fails validation is kept in `phone_raw` as heard and never stored in `phone_e164`.

### Validation (`src/lib/validation/`)

- **Phone.** Bangla digits (০-৯) are converted to ASCII; `+880`, `880` and `0088` prefixes are normalised; the result must be `01`, an operator digit 3 to 9, and 8 more digits. Stored as `+8801XXXXXXXXX`. A check constraint on `patients.phone_e164` enforces the same pattern in the database.
- **Date and time.** The agent is told today's Dhaka date and resolves phrases such as "আগামী রবিবার সন্ধ্যা" into a date and a 24-hour time. Code checks it is a real calendar date (31 February is rejected), in the future, within 90 days and inside the doctor's timetable. Stored in UTC, shown in Bangladesh time.
- **Names.** Stored as spoken, in Bangla script, with a romanised form for search. Values with digits, fewer than 2 or more than 80 characters are rejected. When a caller looks up, moves or cancels an appointment, the name they give must match the booking's name: spellings are folded (ী/ি, ূ/ু) and one letter of difference is allowed, so তানভীর, তানভির and তানবীর all match.
- **Transcript.** After the call the caller's lines are re-transcribed from the recording, because the live speech-to-text often writes Bangla speech in Hindi or English letters. The portal shows the corrected line, keeps the live one in `text_raw`, and says whether the transcript was checked against audio.

### Security

A security review (attacking the deployed app) found 16 problems; all are fixed and re-tested against production. The ones that mattered most:

| Found | Fix |
|---|---|
| Anyone could create an account, and any signed-in account could read every patient | Public sign-up disabled, and row-level security now requires the account to be on a `staff` list (`is_staff()`), not just signed in. Pinned by `tests/integration/access.int.test.ts`. |
| A phone number alone returned that patient's name and appointments | Look-ups, moves and cancellations need the name the booking was made under. A wrong name and an unknown number get the same answer, so numbers cannot be probed. |
| A forged transcript sent to the filing route became the staff summary ("URGENT: refund 50,000 BDT") | The transcript is fenced as data in the extraction prompt, summaries may not contain instructions to staff, caller lines are re-checked against the recording, and the portal says when a transcript could not be checked against audio. |
| One call token booked nine slots in seconds | Bookings need an explicit `caller_confirmed`; at most 2 bookings per call, 3 upcoming per phone, and no double-booking the same patient at one time. |
| Unlimited call starts | 4 calls per visitor per 10 minutes (keyed on a salted hash of the IP, which is never stored) and at most 8 calls in progress at once. Vercel overwrites `x-forwarded-for`, so the limit cannot be dodged by spoofing it. |
| 1 MB tool arguments, 5,000-character names, 6 MB of HTML as a "recording" | Request bodies capped (8 KB tools, 512 KB filing), audit-log copies truncated, names ≤ 80 characters, reasons ≤ 300; the bucket accepts only WebM/MP4 audio up to 15 MB. |
| A huge timestamp crashed filing and left the call open | Timestamps clamped to the call's length; three simultaneous filing requests now run once. |
| The migrations table was readable and writable with the public key | Row-level security on, privileges revoked. |
| No CSP, framing allowed | CSP, `X-Frame-Options: DENY`, nosniff, Referrer-Policy and a Permissions-Policy that allows only the microphone. |
| Same phone, new name renamed the existing patient; a 60-minute service took one 30-minute slot | The name is stored per booking and the patient record is never renamed; long services hold consecutive slots and cannot run past a session. |

Also: API keys, the Supabase secret key and the call-signing secret exist only on the server (a scan of the built client bundle finds none of them). Tool, recording and filing routes need a per-call HMAC token and refuse calls that have ended or run past 16 minutes. Recordings are in a private bucket, uploaded through one-off signed URLs and played back through signed URLs that expire in an hour. Callers are told on the page, before they call, that the call is recorded and processed by Google. Calls are capped at 15 minutes with a countdown in the last minute.

## Tests

Built test first: 228 unit tests, 20 integration tests against the real database and models, and three browser end-to-end suites.

```bash
npm test                 # unit: validation, slots, tools, prompt rules, routes, extraction, status, portal filters
npm run test:int         # integration: real Supabase + real Gemini (needs .env.local)
npm run test:e2e         # browser: start a call with a fake microphone, check the row, transcript and recording
npm run test:e2e:talk booking   # browser: a synthetic caller holds a spoken Bangla conversation (booking | enquiry | medical | reschedule)
npm run test:e2e:portal  # browser: sign in, filter, search by Bangla digits, open a call, sign out
```

Set `E2E_BASE_URL` to run the browser suites against a deployment. All three pass against production.

The spoken-conversation test replaces the page's microphone with audio the test controls and plays pre-generated Bangla caller lines (`tests/e2e/audio/`, made with Gemini TTS) one at a time, each after the receptionist has finished speaking. It then checks the database: status, outcome, validated phone number, that the agent stayed in Bangla, answered every line within 6 seconds and ended the call herself. `E2E_ECHO=0.2` leaks the receptionist's voice back into the microphone, as laptop speakers do; that reproduced the developer's own experience (the agent interrupting and answering herself) and led to the echo gate in `src/lib/voice/client/echo-gate.ts`. This is how most of the prompt failures above were found.

## Run it locally

```bash
npm install
cp .env.example .env.local    # fill in the Gemini key, Supabase URL and keys, a signing secret
npm run db:seed               # applies supabase/migrations and the demo clinic
npm run portal:user           # creates the demo staff login and adds it to the staff list (password goes into .env.local)
npm run dev
```

## What is incomplete, honestly

- **The agent is not perfectly reliable.** Most spoken test runs pass fully, but the model still occasionally skips a tool or asks for confirmation twice; rescheduling was the weakest case. Validation means a slip cannot create a wrong booking, but it can leave a call unfinished.
- **The live transcript in the widget is rough for the caller's side.** It is corrected from the recording after the call, so the portal is right, but what the visitor sees during the call can show Hindi or English letters for Bangla speech.
- **Accent and naturalness were judged by ear, by one native speaker.** The tests can confirm she stays in Bangla and avoids specific Kolkata words; they cannot hear an accent.
- **Echo on speakers.** The echo gate stops the agent hearing herself, but on speakers a caller has to speak up to interrupt her. Headphones are recommended on the page.
- **Latency.** Typical replies start within 1 to 2 seconds; turns that need two tools can take 6 to 8.
- **Identity is by name and phone.** That is what a clinic receptionist checks too, but it is not strong authentication.
- **Free-tier limits.** About 65K voice tokens a minute and 8 calls at once; beyond that the page says the lines are busy.
- **A call whose recording never arrives** (page closed mid-call, browser that cannot record) cannot have its transcript checked against audio; the portal says so on that call.
- **Single clinic.** Staff of one clinic see everything; multi-clinic tenancy would add a clinic condition to `is_staff()`.
- **Some calls pre-loaded in the portal were made by the synthetic test caller**, not a human voice. Two were made by the developer. All went through the real pipeline.
- Reminder (outbound) calls and telephone-network calls appear on the landing page as use cases but are not built.
- `npm audit` reports 7 moderate issues, all inside the ESLint toolchain (dev only); production dependencies have none.

## AI assistance

Built with Claude Code as a pair programmer, under my direction: I chose the stack after listening to the voice options myself, set the test-first rule, and reviewed the design. I can explain every part of it.

## Project layout

```
src/app/                    landing page, portal pages, API routes
src/features/call/          call hook, call widget, 3D orb
src/features/portal/        portal shell, list helpers
src/features/i18n/          English and Bangla copy
src/lib/voice/              prompt, tools, model config, browser audio
src/lib/clinic/             availability logic, repository, spoken date and time
src/lib/calls/              call token, status rules, extraction, finalize
src/lib/validation/         Bangla digits, phone, date, name
supabase/                   migrations and seed
tests/                      integration and browser end-to-end suites
```
