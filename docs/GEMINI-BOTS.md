# Optional Gemini bots (Vertex AI)

Default remains local-only. New feature is **disabled unless explicitly enabled**; no API key is stored in the repository or browser. The server uses the Cloud Run service account through Application Default Credentials, with only the current bot assignment (a downscaled metadata-stripped PNG or a short clue). Guessing never receives the current answer, previous chain entries, room code, nicknames, or player tokens. Vector responses are JSON drawing commands rendered by the server through a bounded allowlisted renderer, not executable model code or SVG from the model. Blank artwork, failures, blocked responses, invalid vector output, timeouts and exhausted budget fall back to the existing local bot. No AI calls for rooms without bots. No tools/grounding, no model-side conversation chaining or stored conversation IDs.

## Budget and privacy
- Hard cap **100 attempts per UTC day** across rooms and Cloud Run revisions, **24 per round** across midnight. A Firestore transaction reserves budget before any provider request (even failures count), preventing duplicate bot tasks. Both limits can be lowered with `DOODLE_GEMINI_DAILY_LIMIT` and `DOODLE_GEMINI_ROUND_LIMIT`; invalid values fail closed, cannot raise hard limits. No paid requests without the durable budget store or on uncertainty. Four parallel requests per process; excess work falls back immediately. Limits bound attempts, not exact currency; provider token counts and pricing dictate actual bill. At most 48 output tokens per guess and 1,200 per drawing; no automatic retries. 7s guess and 18s drawing request deadline including auth; reservations can take up to 4.5s. Hard caps count attempted calls, not successful calls.
- Default model `gemini-3.5-flash-lite`; supported alternatives `gemini-helium` and `gemini-4-hydrogen`. Project fixed to `pit-crew-vibemas-2026`, global endpoint. Standard global prices checked Jan 1, 2027: 3.5 Flash-Lite $0.30/M input, $2.50/M output; Helium and Hydrogen $1.50/M input, $7.50/M output including charged thinking tokens. [Google pricing](https://cloud.google.com/model-garden/pricing). Host/phone/landing notice before play: don't include identifying or sensitive info. Google's terms and abuse-monitoring policies apply to Cloud requests; no promise of zero provider retention. Do not enable if all-local processing is required.
- Firestore collections `geminiBotBudgetDays` and `geminiBotBudgetRounds` contain counters and hashed task/round keys only. Existing default-deny rules prohibit direct browser access. Round records persist to prevent repeated charges. These small records grow with usage; no automatic deletion is performed here. Keep `DOODLE_GEMINI_ENABLED` unset/0 to stop all provider calls.

## Capped comparison (18 requests total; synthetic scenes only)
From a checked-out repo with Node.js and npm, run `npm ci`, then:

```powershell
npx.cmd esbuild scripts/benchmark-gemini.ts --bundle --platform=node --format=esm --packages=external --outfile=dist/benchmark-gemini.mjs
gcloud.cmd auth print-access-token | node dist/benchmark-gemini.mjs --run --token-stdin
```

Alternatively omit `--token-stdin` if ADC is already configured. This directly uses the authenticated project and incurs up to eighteen billable calls; never send the access token in chat or paste it as a command argument. Only synthetic sketches are sent. The script does not run remotely, alter project settings, post to production rooms, or use private gameplay data. Compare its printed guesses, output PNGs and `artifacts/gemini-benchmark/results.json`. Missing token telemetry is unknown, not free. No actual provider results have been verified by the development environment.

## Cloud Run configuration
Check the existing project has the Vertex AI API enabled and the Cloud Run **service account** has permission to make predictions (e.g. roles/aiplatform.user). Do not grant broad Owner/Editor roles. Check identity with:

```powershell
gcloud.cmd run services describe doodle-loop --project=pit-crew-vibemas-2026 --region=us-west2 --format="value(spec.template.spec.serviceAccountName)"
gcloud.cmd services list --enabled --project=pit-crew-vibemas-2026 --filter="config.name:aiplatform.googleapis.com"
```

If necessary, the project owner can grant the service identity the least-privileged role after reviewing it. Then enable explicitly by passing `--update-env-vars=DOODLE_GEMINI_ENABLED=1,DOODLE_GEMINI_MODEL=gemini-3.5-flash-lite,DOODLE_GEMINI_PROJECT=pit-crew-vibemas-2026` when deploying the new build. The ordinary `build` works without the optional CLIP binary; leave `DOODLE_CLIP_ENABLED=0` if not building CLIP. Use no-traffic tagged preview and verify `geminiEnabled:true`, `quickdrawReady:true`, and working bot turns before promotion. Health reports configured enablement, not IAM/model reachability. Preserve the existing service account, database and URL. Gemini runtime connectivity must be proven with authorized credentials and normal play.
