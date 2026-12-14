# WordGameBoard

WordGameBoard is a Scrabble-style word game with Supabase authentication,
persistent per-account scores, and server-enforced score calculation.

## Setup

1. Create a free Supabase project.
2. Run `supabase/migrations/20261214000000_word_game_board.sql` in the Supabase SQL editor.
3. Copy `.env.example` to `backend/.env` and set:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
4. Configure the same variables in Vercel.
5. In Supabase Authentication, disable email confirmation if registration should
   enter the game immediately.
6. Run `npm install`, `npm test`, and `npm run build`.

The database migration adds RLS policies, migrates existing `ProfileScores`
rows, and prevents clients from writing scores directly. Score submission uses
the authenticated user token and an atomic database function; no service-role
key is required.
