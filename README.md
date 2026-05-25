# Yamaha TT-R125 — Garage Assistant

Q&A and diagnostic web app for the Yamaha TT-R125E and TT-R125LE. Claude Sonnet 4.6 handles diagnostic reasoning, with the Yamaha service manual exposed as a searchable tool that gets consulted automatically when exact values or procedures are needed.

Same architecture as the Ducati 998 sister app — just retargeted at a different bike's manual.

## How it works

One chat, two complementary capabilities:

- **Diagnostic reasoning** ("bike won't start, where do I begin?") — Claude reasons through likely causes using general motorcycle knowledge and TT-R125-specific context (carbureted single, kickstart, common failure modes).
- **Manual lookups** ("what's the valve clearance?") — Claude calls the `search_manual` tool and answers with exact values and page references.

You never pick a mode. Claude decides per-question. When the manual is consulted, the UI shows a "📖 Consulted manual · Pages X-Y" indicator.

## What's in here

```
ttr-125/
├── api/
│   └── chat.js              Serverless function (tool-use loop + Anthropic API)
├── public/
│   ├── index.html           Frontend (single page, mobile-optimized)
│   ├── chunks.json          Pre-chunked manual (140 chunks, ~230KB)
│   ├── manifest.json        PWA manifest for Add to Home Screen
│   └── icon.svg             App icon
├── chunk_manual.py          Re-chunking script (Python; not deployed)
├── package.json
├── vercel.json
└── .gitignore
```

## Setup

See the original 998 app's README for the full GitHub + Vercel + Anthropic walkthrough. The flow is identical:

1. Push these files to https://github.com/Biggles79/ttr-125
2. Import the repo as a new Vercel project (Hobby tier, same personal account)
3. Add `ANTHROPIC_API_KEY` as an environment variable (same key as the 998 app — credits pool at the Anthropic account level)
4. Deploy

You'll get a URL like `ttr-125.vercel.app`.

## Notes specific to the TT-R125

- The service manual covers both TT-R125E (drum brakes, smaller wheels) and TT-R125LE (front disc, larger wheels, adjustable rear suspension) — when specs differ between variants, Claude is instructed to either ask or note both values
- The bike is carbureted (Mikuni VM20), kickstart, air-cooled SOHC single
- Common service points: valve clearance (screw-and-locknut adjustment, not shim), carb cleaning, clutch wear, starter clutch on higher-mileage units
- The manual is 262 pages, English only, clean single-column layout — chunked into 140 pieces with page-bounded retrieval

## Customizing

**System prompt**: `SYSTEM_PROMPT` in `api/chat.js`. Tweak as you learn how it's actually being used.

**Model**: Default is `claude-sonnet-4-6`. Can downgrade to `claude-haiku-4-5-20251001` for cost savings if needed.

**Suggestion chips**: The four chips on the empty state are in `public/index.html`. Tune based on what kinds of questions actually come up.
