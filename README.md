# Level Up

A mobile-first skateboarding training app for deliberate practice, alongside the existing workout flow and recovery log.

## Skate training

The skate area is organized into **Sessions**, **Tricks**, and **Settings**:

- **Tricks**: tap a stance on any trick to put that trick/stance in focus (new focus tricks join the end of the rotation). Two focus trick/stances can be linked (e.g. BS + FS 50-50) so they share one slot and alternate sets. Each trick/stance has its own progression of level labels.
- **Sessions**: each structured session takes the next (up to) six focus tricks in the rotation, grouped into two supersets of up to three with as many different families per superset as possible, plus the next fundamental. Every focus trick gets 3 sets × 5 attempts; a trick/stance advances one level when two of its sets reach 3 landed. Results are saved as drafts while you skate.
- **Settings**: fundamentals (worked through in order, one per structured session) and reusable level labels.

Both rotations remember their position and only move when a structured session is completed, so free sessions never affect them.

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

Apply [`supabase/schema.sql`](./supabase/schema.sql) for the workout and recovery tables, then apply [`supabase/skate-training.sql`](./supabase/skate-training.sql) for the skate training catalog, user data model, cycle/session RPCs, signup seeding, and Row Level Security policies. Reapplying the skate SQL adds the focus-cycle fields without deleting progression, practice, or cycle history, and retains legacy trick catalogue entries. Existing progression rows are assigned Beginner at positions 1–5, Intermediate at 6–10, and Advanced at 11+ once; afterward each trick/stance can have any number of labels, ordered within its assigned tier.

The older [`supabase/skate-progression.sql`](./supabase/skate-progression.sql) tables are retained for existing records, but the current skate interface uses the new skate-training schema.

## Validation

```bash
npm run lint
npx tsc --noEmit
npm run build
```
