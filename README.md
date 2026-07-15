# ExamPrepAI 🎓

A production-ready **Niche Exam Prep** mobile app built with the 2026 golden stack:
**Expo (SDK 52)** · **Expo Router 4** · **NativeWind v4** · **TypeScript** ·
**Supabase** · **Zustand** · **Claude AI**.

Study for niche certification exams (Drone Pilot, HAM Radio, Sommelier, …) with
one-question-at-a-time practice, instant green/red feedback with explanations,
and AI-generated question banks powered by Claude.

---

## ✨ Features

- **Email/password auth** via Supabase, with session persistence and a route guard.
- **File-based routing** (Expo Router 4) with protected `(auth)` and `(tabs)` groups.
- **Dashboard** — progress stats + "Start Quiz" CTA with exam picker.
- **Practice** — one question at a time, tap-to-answer with immediate
  **Green (correct) / Red (incorrect)** feedback, explanation, progress bar, and
  a "Next Question" button that appears only after answering.
- **Profile** — user stats, subscription badge, settings, sign out.
- **AI quiz generation** — a Supabase Edge Function calls the Claude API to
  produce JSON-structured multiple-choice questions and inserts them into Postgres.
- **Automatic dark mode** and `SafeAreaView` throughout. Primary colour: **Indigo-600**.
- **Row Level Security** on every table.

---

## 🧱 Tech notes & version pinning

The prompt asked for "Expo SDK 54 + Expo Router 4." Those two don't ship together
(SDK 54 pairs with Router 6). This project pins the **coherent, battle-tested
NativeWind v4 stack** — Expo SDK 52 / Expo Router 4 / React Native 0.76 /
NativeWind 4.1 — so everything compiles and runs together. Bumping to a newer SDK
later is a `npx expo install --fix` away.

> **On "Server Components":** React Native screens are always client components —
> there is no RSC boundary on device. Every interactive screen here is a client
> component, which is the correct Expo Router pattern.

---

## 📁 Project structure

```text
app/
  _layout.tsx              # Root: SafeAreaProvider + Supabase provider + auth gate
  (auth)/
    _layout.tsx            # Auth stack
    sign-in.tsx            # Email/password login
    sign-up.tsx            # Registration
  (tabs)/
    _layout.tsx            # Bottom tabs: Home / Practice / Profile
    index.tsx              # Dashboard (progress + Start Quiz)
    practice.tsx           # Core quiz interface
    profile.tsx            # User stats & settings
components/
  Button.tsx  Card.tsx  Input.tsx  QuizOption.tsx  ProgressBar.tsx
lib/
  supabase.ts             # Supabase client (AsyncStorage session)
  auth.tsx                # SupabaseProvider + useAuth()
  store.ts                # useQuizStore (Zustand)
  questions.ts            # fetchRandomQuestions / recordAnswer / generateQuiz
  database.types.ts       # Strict DB types
  cn.ts                   # clsx + tailwind-merge helper
supabase/
  migrations/0001_init.sql        # Schema + RLS + seed data
  functions/generate-quiz/index.ts # Claude-powered question generator (Deno)
```

---

## 🚀 Getting started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Fill in your Supabase project URL and anon key (Project Settings → API):

```env
EXPO_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-public-key
```

### 3. Set up the database

Open the **Supabase SQL Editor** and run the entire contents of
[`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql).

It creates the `profiles`, `exams`, `questions`, and `progress` tables, enables
Row Level Security with policies, adds a trigger that auto-creates a profile on
sign-up, and seeds one sample "Drone Pilot" exam so the app works immediately.

### 4. Deploy the AI edge function (optional but recommended)

```bash
# Install the Supabase CLI, then:
supabase login
supabase link --project-ref your-project-ref

# Provide the Claude API key to the function (server-side only):
supabase secrets set CLAUDE_API_KEY=sk-ant-your-key

# Deploy:
supabase functions deploy generate-quiz
```

Then, from anywhere in the app you can call:

```ts
import { generateQuiz } from "@/lib/questions";
await generateQuiz("HAM Radio", 10, "medium");
```

### 5. Run the app

```bash
npx expo start
```

Press **i** for the iOS simulator, **a** for Android, or scan the QR code with
**Expo Go** on a physical device.

---

## 🔐 Environment variables

| Variable                        | Where            | Purpose                                        |
| ------------------------------- | ---------------- | ---------------------------------------------- |
| `EXPO_PUBLIC_SUPABASE_URL`      | client (`.env`)  | Supabase project URL                           |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | client (`.env`)  | Supabase anon key (RLS-protected)              |
| `CLAUDE_API_KEY`                | function secret  | Anthropic API key for `generate-quiz`          |
| `SUPABASE_SERVICE_ROLE_KEY`     | auto-injected    | Server-side insert (bypasses RLS in function)  |

Only `EXPO_PUBLIC_*` values are bundled into the app. The Claude and service-role
keys live exclusively in the edge function and never touch the device.

---

## 🧪 Type checking

```bash
npm run typecheck
```

---

## 🗄️ SQL to run in the Supabase SQL Editor

The complete schema (tables, RLS, trigger, seed) is in
[`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) — paste it
into the SQL Editor and run it.
