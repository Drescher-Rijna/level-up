# Level Up

A mobile-first skateboarding training app for deliberate practice, alongside the existing workout flow and recovery log.

## Skate training

The skate area is organized into **Sessions**, **Cycles**, **Tricks**, and **Settings**:

- Generate a complete cycle from every eligible trick/stance combination, grouped into temporary triples by shared mechanics, review its arrangement, then confirm it. Partial final groups are allowed, and no trick/stance combination repeats.
- Supersets A and B each contain up to three trick slots. The generator prefers shared affinity tags and balances difficulty using each stance's current progression position.
- If an unused confirmed cycle needs changes, delete it safely and generate a replacement.
- Log landed attempts by set. Session results are saved as drafts and progression advances automatically when the benchmark is met in at least two sets.
- Manage per-stance eligibility and progression sequences without deleting historical practice or progression data.
- Create reusable meta-skills and level labels, and configure session defaults.

The seeded catalogue contains 35 tricks in five families, including 12 side-specific Grinds and 8 side-specific Slides, four stances, 12 editable meta-skills, and user-specific eligibility records. With all 35 tricks eligible in every stance, each cycle covers 140 combinations in 12 sessions (up to 12 combinations per session). The default session settings are three sets, five attempts per set, and three landed attempts to pass a set.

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

Apply [`supabase/schema.sql`](./supabase/schema.sql) for the workout and recovery tables, then apply [`supabase/skate-training.sql`](./supabase/skate-training.sql) for the skate training catalog, user data model, cycle/session RPCs, signup seeding, and Row Level Security policies. The skate migration backfills existing Auth users and replaces the previous unsided Grind/Slide seed records. It stops rather than deleting those records if they have disabled eligibility, progression, or cycle/history data.

The older [`supabase/skate-progression.sql`](./supabase/skate-progression.sql) tables are retained for existing records, but the current skate interface uses the new skate-training schema.

## Validation

```bash
npm run lint
npx tsc --noEmit
npm run build
```
