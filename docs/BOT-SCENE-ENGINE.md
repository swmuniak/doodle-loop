# Offline Doodle Loop bot engine (v2)

## What changed

- Bundled **11,730** Quick, Draw! vectors: 34 per each of 345 labels; the previous 1,380 vectors remain first in each category and are modestly weighted in selection. 10,350 new vectors are source-recognized, geometrically validated, selected across stroke-complexity strata, distinct within each category. No runtime sampling from Google Storage.
- Spatial scene templates use the original selected object categories and the **immediately preceding** phrase only. Two objects can be vertically stacked, accessories nearby, or grouped; three use a triangular layout. Original stroke geometry is retained, coloured and fitted into boxes. This is approximate relation composition, not generated pose/occlusion, and no hidden answer is written onto the image.
- Recognition uses the existing local classifier for full-frame and up to eight unique region proposals. A narrow horizontal or vertical ink valley can separate two or three regions. Raw model scores drive conservative selection; no label from a hidden prompt, no external API, no invented high-confidence answer. Strong single-object predictions remain a fallback. When scene recognition is uncertain, the bot still submits the highest-ranked eligible single-object label; confidence remains internal. Blank artwork is guessed as “Blank page,” and a model failure uses a playable zero-confidence fallback. Closely overlapping figures still fail in some cases, and spatial words are geometrically supported, not action understanding.
- `DOODLE_LEGACY_RECOGNITION=1` restores earlier recognition algorithm for comparison or rollback without reverting the offline bank. Both use two bounded intra-op threads and one inter-op thread to avoid oversubscription.
- The entire large research corpus and all third-party models are excluded from runtime. No live family drawings used for training or evaluation.

## Data attribution and reproducibility

Quick, Draw! Dataset by Google, Inc. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), source: [Google Creative Lab Quick Draw dataset](https://github.com/googlecreativelab/quickdraw-dataset). Original simplified vector records retrieved from the official `quickdraw_dataset/full/simplified/` location via bounded HTTP range requests and selected/normalized as described above; artwork resized, recolored and composed. Attribution and license linked in the game landing page. No author name, country, or timestamp data is retained; original source IDs and hashes are provenance only.

`assets/quickdraw/bank-provenance.json.gz` contains source URLs, sampling byte ranges, range hashes, source record IDs, stroke hashes, bank and holdout hashes, and selection method. `tests/fixtures/quickdraw-holdout.json.gz` contains 1,380 records excluded from the expanded bank; they **may** overlap the incumbent classifier's original training corpus because its complete training split is not known. They are not used to select runtime drawings. The 30 new examples per category were not reviewed individually by a person; Google recognition and geometric selection are not a guarantee of visual quality or family appropriateness. No user-derived art is included.

To repeat the import from repository root with the original bank snapshot:
```sh
git show becd8facfc6c549f579492f44b6489e0a402ed27:assets/quickdraw/bank.json.gz > /tmp/doodle-legacy-bank.json.gz
python scripts/build-quickdraw-bank.py --legacy /tmp/doodle-legacy-bank.json.gz --out /tmp/doodle-bank.json.gz --manifest /tmp/doodle-bank-provenance.json --holdout /tmp/doodle-holdout.json.gz
# Verify all 345 categories and recorded hashes before replacing the bundled bank.
```
The importer refuses oversized or non-206 range responses, caps concurrency and retries, validates the source schema and coordinates, and fails rather than silently producing an incomplete bank. The live source may change, so a rerun is verified against the captured range hashes rather than assumed byte-identical.

## Other datasets/model candidates

- [FS-COCO](https://fscoco.github.io/): noncommercial, scene captions plus human strokes; good evaluation research candidate but not shipped.
- [SketchyScene](https://github.com/SketchyScene/SketchyScene): object masks and templates, restrictive CC BY-NC-SA plus additional terms; not shipped.
- [InkScenes](https://www.inkscenes-dataset.com/download): synthetic annotated scenes with per-object SVG/PNG/bounds; [HF dataset card](https://huggingface.co/datasets/miatang13/InkScenes) lists CC BY-SA 4.0. Upstream template/asset terms and derivative redistribution rights deserve clearance before integration. No data used.
- [SketchXAI Tiny](https://huggingface.co/WinKawaks/SketchXAI-Tiny-QuickDraw345): candidate was checked without executing third-party code. Its public config reports **1,000** labels, and its safetensors header (HTTP range inspection) actually has a `classifier.weight` shape of `[1000,192]` and stroke/location/order embeddings. It is not a validated drop-in 345-class raster model; [the research project](https://sketchxai.github.io/) uses stroke vectors. We cannot compare it fairly or decode its classes as advertised without the correct task head and vector-input pipeline. No weights downloaded or replaced.
- The incumbent ONNX binary is unchanged: SHA256 `0590f7d94ec5c5e7a3d5455035857a23a21f432e095e39c9e793400185a26f83`. It accepts float32 `[N,1,28,28]` and emits `[N,345]`. Its exact upstream weight license/provenance should be confirmed by the original integrator: a similarly named publicly hosted model is not byte-identical. No new weight license is asserted.

## Benchmarks

```sh
npm run typecheck
npm run build
npm run test:unit
npm run test:integration
npx esbuild scripts/benchmark-scene-recognition.ts --bundle --platform=node --format=esm --packages=external --outfile=dist/benchmark-scene-recognition.mjs
DOODLE_LEGACY_RECOGNITION=1 node dist/benchmark-scene-recognition.mjs
node dist/benchmark-scene-recognition.mjs
npx esbuild scripts/benchmark-quickdraw-holdout.ts --bundle --platform=node --format=esm --packages=external --outfile=dist/benchmark-quickdraw-holdout.mjs
DOODLE_LEGACY_RECOGNITION=1 node dist/benchmark-quickdraw-holdout.mjs
node dist/benchmark-quickdraw-holdout.mjs
```

The scene benchmark uses 12 original SVG fixture sketches authored independently of the model and bank. These are procedural rough drawings, not a blind human playtest. Blank and scribble are negative controls. Original results: baseline exact-set 6/12, 10/18 expected labels retrieved, 5 unrelated labels, both negatives received a label. Candidate exact-set 9/12, 17/18 labels retrieved, 2 unrelated labels, one negative received a label. On the same warmed two-thread runtime p95 was 163 ms baseline vs 391 ms candidate (single host run; subsequent tentative-guess variant p95 439 ms). Candidate still misses a touching cat/skateboard and mistakes scribble for a landmark. This is a small exploratory benchmark, not a general accuracy claim.

The human vector holdout samples are disjoint from the current bank and fixed independently of model confidence. Report per-case guesses/latency, exact labels, recall, unrelated guesses, and abstentions. The first strict-abstention candidate improved wrong-label count (52 to 29 across 128 holdout vectors) but reduced exact single-class recall (76 to 66) and abstained 33 times. An intermediate candidate used a tentative evidence-backed guess for some uncertain cases. The final game behavior was revised at Weston’s direction: always make the best plausible guess, even at low confidence; only an actually blank image gets “Blank page.”

The new bank has much greater visual variety, not uniformly improved local classifier self-recognition. On 64 source-recognized new vectors, the legacy classifier recognized 37 exactly. This is why the previous curated samples remain weighted; no model-in-the-loop claim of independent quality. The original source flags and size/shape filters support curation only. Future improvements require a frozen independently labeled sample of genuine phone drawings, multi-object masks/classes, and an efficient verified raster model trained for overlapping content.


## Regression status on this checkout

Typecheck and production build passed. All 34 unit tests passed, including offline bank integrity, scene layout, original model/PNG/WebP recognition, proposal bounds, no runtime fetch, and raw-output validation. Six integration tests passed, including the full six-chair game with three bots, actual ONNX guesses and drawings, room/asset secrecy, reconnect and persistence. The unchanged 90-connection load test progressed all ten rooms to the next phase (the only failed assertion was latency): exact original checkout p95 1,188 ms and updated p95 1,208 ms on isolated sequential runs, both above its existing 500 ms gate. An earlier candidate-only run reached 1,941 ms. The gate remains unchanged; the environment is not a production load guarantee. No deployment or merge is claimed.

Intermediate tentative-guess candidate, second preselected bank-disjoint sample (the other two holdout records per category; 128 unseen-in-first-check images): legacy 76 exact / 76 labels recalled / 52 wrong / 0 abstentions, candidate 67 exact / 71 labels recalled / 41 wrong / 20 abstentions. Median/p95 warmed latency 55/117 ms legacy and 122/354 ms candidate on this host. Scene fixture improvement survived the tentative fallback adjustment (9 exact vs 6; 17/18 labels vs 10/18). This is a genuine tradeoff: better multi-object handling and fewer false labels, not an across-the-board recognition improvement. These numbers motivated Weston’s direction that the bot should always make a guess. The final fallback restores guessing when scene evidence is weak; human playtesting is still needed. The full physical-device/browser-family playtest was not rerun.

Visual spot check: six real rendered game images inspected (cat above skateboard, frog under crown, duck above tub, three-object moon/owl/lighthouse, dragon beside pizza, penguin under umbrella). All six had recognizably positioned elements; the original vectors do not allow precise body poses or guaranteed occlusion, so the cat may look like a floating head over a skateboard and the duck above its tub rather than inside it.

**Final always-guess behavior, requested after the intermediate test:** 9/12 exact scene fixtures, 17/18 expected labels, 2 unrelated labels, one nonblank negative classified (blank receives “Blank page”). On the same second 128-image bank-disjoint check, final candidate 73 exact single-label outcomes / 77 expected labels recovered / 55 outcomes containing an unrelated label / **zero abstentions**, vs legacy 76 / 76 / 52 / zero. The final median/p95 was 141/376 ms vs legacy 55/117 ms. Thus the positive scene result remains, with roughly similar individual-object accuracy and extra scene-analysis cost. Final typecheck/build, **35** unit tests and all six scoped integration tests passed after this correction. No threshold in the preexisting load test was relaxed.
