# Touchline — Football Auction Prototype

A Next.js UI prototype for an eight-manager football auction.

## Run locally

```bash
npm install
npm run dev
```

Visit http://localhost:3000.

## Demo features
- Eight participant cards and a £250M starting purse model
- Larger, more readable typography with the existing dark-green/lime palette
- Player photo-card presentation
- Five-season appearances, goals and assists table
- Quick bids (+£1M, +£5M, +£10M) and custom bid entry
- Client-side 30-second timer: highest bid wins at expiry; no bids means the player is passed
- Simulated activity feed and automatic lot progression
- Responsive desktop and mobile layouts

## Important limitations before real use

This is still a frontend-only demo. The auction state is held in one browser and is not synchronized across participants. Automatic settlement is also client-side and is not authoritative. Before using it for a real auction, implement authenticated rooms, server-side bid validation, transactional purse deductions and sale records, realtime synchronization, and a trusted server-side timer/settlement worker.

Player statistics are illustrative sample values for layout testing, not verified historical records. Replace them with season-specific data from a properly licensed football data provider before production use. Player photos are external Wikimedia Commons files; review each image's attribution and license before public/commercial release.
