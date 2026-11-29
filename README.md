# Level Up

A mobile-first skateboarding training app for deliberate practice, alongside the existing workout flow and recovery log.

## Skate training

The skate area is organized into **Sessions**, **Cycles**, **Tricks**, and **Settings**:

- Generate a complete cycle covering every eligible trick/stance combination, review its arrangement, then confirm it. Each trick slot contains exactly one stance assignment; combinations repeat only when needed to keep every session slot occupied.
- The generator prefers shared affinity tags and balances difficulty using each stance's current progression position.
- If an unused confirmed cycle needs changes, delete it safely and generate a replacement.
- Log landed attempts by set. Session results are saved as drafts and progression advances automatically when the benchmark is met in at least two sets.
- Manage per-stance eligibility and progression sequences without deleting historical practice or progression data.
- Create reusable meta-skills and level labels, and configure session defaults.

The seeded catalogue contains 35 tricks in five families, including 12 side-specific Grinds and 8 side-specific Slides, four stances, 12 editable meta-skills, and user-specific eligibility records. With all 35 tricks eligible in every stance, each cycle covers 140 unique combinations in 24 sessions, with four repeated trick/stance assignments to keep every superset full. The default session settings are three sets, five attempts per set, and three landed attempts to pass a set.

## Development

Install dependencies and run the development server:

```bash
npm install
npm run dev
```

Set these values in `.env.local` to enable account sign-in and cloud sync:

```env
NEXT_PUBLIC_SUPABASE_URL=your-supabase-project-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
```

## Supabase setup

Apply [`supabase/schema.sql`](./supabase/schema.sql) for the workout and recovery tables, then apply [`supabase/skate-training.sql`](./supabase/skate-training.sql) for the skate training catalog, user data model, cycle/session RPCs, signup seeding, and Row Level Security policies. Reapplying the skate SQL adds the focus-cycle fields without deleting progression, practice, or cycle history, and retains legacy trick catalogue entries. Existing progression rows are assigned Beginner at positions 1–5, Intermediate at 6–10, and Advanced at 11+ once; afterward each trick/stance can have any number of labels, ordered within its assigned tier. New focus blocks default to three sessions per week, configurable to two in Settings. Existing active cycles remain legacy cycles and keep their original completion behavior; existing drafts must be regenerated into the focus-block format before confirmation.

Each focus block repeats three focus trick/stance combinations alongside three rotating support combinations. Focus work uses three sets of five attempts and advances one level after two sets reach three landed attempts; support work uses two sets of five and only unlocks an unacquired combination after three total landed attempts. A block completes on progression stage, not session count.

Then apply [`supabase/skate-rotation.sql`](./supabase/skate-rotation.sql) for the rolling rotation: an ordered list of focus tricks (each with 1–3 trick/stance variants, e.g. BS and FS 50-50) worked through six per structured session in two supersets grouped for family variety, plus one fundamental per session taken in order from the meta-skill list. Both rotations remember their position and only advance when a structured session is completed, so free sessions never move them. Pressing "Start rolling rotation" seeds the default 18 focus tricks, deletes draft cycles and never-logged blocks, and closes a block with logged sessions so its history is kept. Progression, practice sessions, set results and history are never modified by the migration.

The older [`supabase/skate-progression.sql`](./supabase/skate-progression.sql) tables are retained for existing records, but the current skate interface uses the new skate-training schema.

## Validation

```bash
npm run lint
npx tsc --noEmit
npm run build
```
