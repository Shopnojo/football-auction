# Touchline — Football Auction Prototype

A Next.js UI prototype for an eight-manager football auction.

## Run locally

```bash
npm install
npm run dev
```

Visit http://localhost:3000.

## Demo features
- Eight team cards and a £250M starting purse model
- 30-second client-side demo timer
- Quick bids (+£1M, +£5M, +£10M) and custom bid entry
- Simulated activity feed and host settlement controls
- Illustrative player profile and five-season stats
- Responsive layout

## Important
This is a frontend-only prototype. State is held in the browser and is not synchronized between participants. Do not use it for a real auction until server-side bid validation, transactional settlement, authentication, realtime synchronization and a trusted expiry worker are implemented. Player statistics are sample data, not verified stats; use a licensed data provider before release.
