# Cooking with Friends

*Working name. The final name is still to be picked.*

A social app for rating dishes you cooked yourself. Think of a restaurant-ranking app, but for your own kitchen.

## The idea

- Log a dish you made with photos, the recipe and a category.
- Rank it against your other dishes side by side, or give it a manual score that overrides the ranking.
- Keep variations of a recipe together so you can see which version came out best.
- Follow friends, see what they cooked in a feed, and comment.

## Planned stack

- **Front end:** React, hosted on Vercel, deployed on every merge to `main`.
- **Back end:** Supabase for the Postgres database, sign-in and photo storage.
- **Server logic:** small serverless functions for things like ranking, so there's no server to run.

## Status

Planning. The v1 spec is written; no app code yet.
