# DraftLedger — Football Auction Prototype

A responsive Next.js prototype for an eight-manager football auction, built around the reference layout: a central auction lot, eight surrounding team cards, and a latest-activity feed.

## Run locally

```bash
npm install
npm run dev
```

Visit http://localhost:3000.

## Shared room invite flow

The `/room` route creates a Supabase anonymous Auth session, creates a room through a validated database RPC, and lets another manager join through a high-entropy invitation link. It requires `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local` / deployment settings. The invite and room roster flow is connected to Supabase, but bidding, timers, lots and settlement on the main auction floor remain local demo state and are not yet synchronized between browsers.

## Current prototype features

- Reference-inspired editorial design with light/dark mode toggle
- Responsive, full-width central auction stage with four team cards on each side on desktop
- £500M default purse, 20-player squad default and two-goalkeeper minimum
- Configurable purse, squad size, 10–180 second timer, and £0.25M / £0.5M / £1M bid increments
- Configuration landing page is the first screen, with purse, squad size, timer, bid increment and manager count settings
- Team-card layout adapts to the configured manager count
- Simulated team joining, automatic two-minute lobby countdown and local timer settlement
- Opening price, age, current league and average rating shown on the player card
- Local demo player queue with an add-player form
- Bid controls are displayed only on the local participant’s team card; no controls for other teams
- Bid validation against remaining purse, squad capacity, starting price and required goalkeeper slots
- Winning players added to the selected team's squad; team spend and available purse update
- Latest activity feed, squad summary, goalkeeper count and roster
- Responsive desktop and mobile layouts

## Valuation model status

The valuation formula's structure is agreed in principle: age has the greatest influence, five-season average rating is second, and league strength is third. The numerical curve and multipliers have not yet been calibrated. Until that work is completed, sample players use illustrative manually assigned starting prices and ratings. Do not treat the sample data as real-world player valuations or verified historical statistics.

## Important limitations before real use

This is a frontend-only demo. Team joining is simulated, and only the local team has bidding controls in this browser. State lives in the current browser and is not synchronized between participants. Client-side bidding and settlement are not authoritative; the UI arrangement is not a security boundary. Before a real room can be used, implement authenticated rooms, server-side bid validation, transactional purse deductions and sale records, realtime synchronization, and a trusted server-side timer/settlement worker.

The current player pool is a demo dataset. Replace it with verified player records and appropriately licensed photos/data before production use.