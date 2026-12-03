# Lotline

A supplier flags a sesame lot. Which kitchens need a call, and what evidence puts them on the list? Lotline traces supply orders, splits, shared ingredients, dispatches and meals in an embedded Relate graph. It keeps the underlying routes while counting each store and each dispatch once.

[Open the judge’s desk](https://lotline-recall.centeredalder16.chatgpt.site/?case=review) · [Watch the 90-second English film](https://drive.google.com/file/d/159jXNn0P0pKCcueBM305Kr-Ynsx9IuoM/view) · [English captions](demo/recall-review.en.srt)

**All data and contacts are synthetic. Significant AI assistance:** OpenAI Codex assisted with the graph model, implementation, fixtures, tests, narration text and documentation. The running application uses the official Relate 1.5.0 WASM engine. It needs no API keys, accounts or paid services.

## Try the four-store case

1. Open the judge’s desk in current desktop Chromium. The film starts in the separate split/rejoin exercise at 100 g and switches to **Resolve a held weigh slip** at 0:12. The link above takes you straight to the latter exercise.
2. Select SES-7. Three stores have recorded material paths. Possible equipment contact at Market Hall brings the notice list to four. The known sesame subtotal is 230 g with two unweighed direct shipments.
3. Under **Import dispatches**, download and select the **replacement CSV example**. Compare the held 60 g source with the signed 65 g source. Confirm **Close date review**. The known recipe estimate rises to 295 g. One shipment is still unweighed and the overall total remains unknown. Both sources stay in the evidence.
4. Export the dispatch worksheet, path CSV or notice JSON. **Shift handover** tracks contact attempts, confirmed receipt and corrections per store. Each activity remains in the local browser profile. No messages are sent. Use a fresh profile to repeat the initial state.

## Install from source

Use Node.js 22+ with npm and current Chromium. Run these commands at the repository root.

```sh
npm ci
npm test
npm start
```

Open `http://127.0.0.1:4186/?case=review`. The source install fetches one locked runtime dependency. For the positive and negative lot control, select **Basil deliveries** and use the new-lot form to link a child lot, dispatch and prep ticket.

## How Relate is used and where the graph lives

**Directory mode.** A dedicated browser worker opens `opfs://lotline-date-review-v1`. OPFS gives this origin and browser profile a persistent private graph with no database server. The other exercises have separate directories. Parameterized Cypher follows directed material relationships, traverses every ingredient source of a meal, and records mutations with their evidence. A cleaning record can cut a modeled equipment path. Missing chronology or quantity stays visible as unknown.

[Captured Relate store](demo/lotline-review-store.zip) contains the real `relate/lotline-date-review-v1/` directory after the 65 g review. The app itself creates the live directory on first use. In Chromium DevTools use **Application → Storage → Storage buckets → default → File System** when available. To verify the captured directory automatically, keep the local server running and run `python tests/browser_judge_store.py` in a second shell with Python Playwright and its Chromium installed. It restores the included catalog and slots into an empty test profile and checks 295 g, one unknown, four recipients, and persistence after reload.

## Tools and rights

Browser Web Workers, Cypher, OPFS, Node.js, Playwright and Chromium. The screen recording uses the original interface, synthetic data, English text, Microsoft Zira text-to-speech and FFmpeg. We independently implemented concepts studied in GS1 EPCIS, Marquez and GoAlert. Full data, option meanings and upstream terms are documented below.

[Notice fields](NOTICE-FORMAT.md) · [Upstream sources](REFERENCES.md) · [Project rights](LICENSE) · [Relate license and notices](licenses/relate-1.5.0/)
