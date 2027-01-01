# Shelfspace

A modern reading tracker & discovery platform for manga, manhwa, manhua, novels, and anime adaptations.

## Features
- 760+ title catalog with covers, genres, world ratings, characters, and related titles
- Personal library with reading statuses, chapter progress, favorites, and reading diary
- Dual ratings (Shelfspace community + world rating) and spoiler-tagged reviews
- Reading challenges, streaks, leaderboards, and achievement badges
- Adaptations page (2027–2030 + rumors), release calendar, and hiatus tracking
- Discovery shelves, personalized recommendations, and content alerts
- Owner-only moderation, CSV tools, cover/description backfill, and strict Firestore security

## Tech Stack
Next.js, TypeScript, Tailwind CSS, Framer Motion, Firebase Auth, Cloud Firestore

## Setup
1. `npm install`
2. Add `.env.local` with Firebase config and `OWNER_UID` / `OWNER_EMAIL`
3. `npm run dev`

## Credits
Covers and metadata via MyAnimeList/Jikan, MangaDex, MangaBaka, Open Library.
