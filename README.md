# Humanly

A browser workspace for making stiff writing clearer and more natural. It has side-by-side editing, tone and rewrite controls, a local English editor, and optional model-powered rewriting. It does **not** guarantee that any AI detector will classify the result as human-written.

## Run locally

Use Node.js 22.16 or newer (tested with Node.js 24). There are no package dependencies or install step.

In PowerShell, from this folder:

```powershell
node server.mjs
```

You can also double-click `Start Humanly.cmd`, or run `./start.ps1` in PowerShell. The launcher finds Node on your PATH or in the installed Codex runtime.

Open **http://127.0.0.1:3000**. Leave the terminal running; press Ctrl+C to stop. If the port is occupied, copy `.env.example` to `.env`, set a different `PORT`, and restart. The server only listens on this computer.

```powershell
Copy-Item .env.example .env
```

## Deploy to Render

The included `render.yaml` configures a Node web service, uses Render's assigned `PORT`, and checks `/api/status` for health. Connect a GitHub repository containing this project in Render and deploy the `main` branch; Render creates a public `onrender.com` address after the build succeeds. The server keeps strict localhost checks when run locally and uses same-host HTTPS Origin checks in production.

This app has no user accounts or per-user billing limits. Deploy it with the default local editor and **do not add `OPENAI_API_KEY` or a remote Ollama service**: anyone who finds the public site can submit rewrites, and a configured paid model could incur charges. Adding a paid model to a public deployment requires authentication and per-user quotas first.

## Choose a rewriting engine

**Phrase editor (default):** runs on the app server without a key, model account or model download. A hosted copy sends input to that server. It applies conservative English editing rules to formulaic wording; it cannot perform the full contextual rewrites of a language model. Natural, Conversational, and Professional tones change the applicable rules; rewrite strength changes how many rule groups apply. The browser starts on Deep. A passage with no matching edits shows **No edit made** and leaves the output empty, with the original kept in the input. An unchanged model response is handled the same way. It preserves protected quotations, numbers, code and links; always review the result.

**OpenAI:** add `OPENAI_API_KEY` to `.env` and restart. `OPENAI_MODEL` defaults to `gpt-6.2-sol` and can be changed to a Responses API model available to your account. Text is sent to OpenAI for this mode. Usage is billed to your API account; this app does not use your ChatGPT subscription. The API key remains on the server and is never sent to the browser. Requests use `store: false`.

```dotenv
OPENAI_API_KEY=your-api-key
OPENAI_MODEL=gpt-6.2-sol
```

**Ollama:** start Ollama with an installed text model, set `OLLAMA_MODEL` to its exact model name, and restart this app. `OLLAMA_BASE_URL` defaults to `http://127.0.0.1:11434`. When that URL is local, text remains on your computer. A configured remote Ollama URL sends text to that server. OpenAI takes precedence if both are configured.

```dotenv
OLLAMA_MODEL=your-installed-model
OLLAMA_BASE_URL=http://127.0.0.1:11434
```

The interface shows the selected engine. Provider connection errors and incomplete rewrites appear as errors; the app never silently substitutes local editing for a failed model rewrite. Changing `.env` requires restarting the server. Model availability depends on your account and installation; no model call is made until you press the rewrite button.

## Limits and privacy

- Maximum 20,000 characters per rewrite; up to three concurrent requests.
- Local editing is designed for English. Model rewriting asks the model to preserve the source language.
- In model mode, exact quotations, links, email addresses, citations, headings, tables, code and numerals are protected with temporary markers. A response that drops or duplicates them is rejected. This guards exact content, but cannot prove that every claim is preserved.
- Rewriting changes style; check factual meaning, tone, quotations and formatting before using an output.
- Detector outcomes cannot be guaranteed. The app does not run a detector, invent human scores, insert hidden characters, or add deliberate errors.
- The app does not save drafts or rewrite history. The server does not log input text. Model providers have their own data handling policies.
- The public deployment has no authentication and is intended to run with the free local editor only.

## Checks

```powershell
node --test
```

Tests use Node's built-in test runner and mocked model responses. They do not spend API credit or contact model providers. Live provider integration requires your own API credentials or installed Ollama model.

## API

- `GET /api/status` returns selected engine, label, optional model, and character limit.
- `POST /api/rewrite` accepts JSON `{ "text": "...", "tone": "natural", "strength": "balanced" }`.
- Tones: `natural`, `conversational`, `professional`. Strengths: `light`, `balanced`, `deep`.
- A successful response contains `text`, `changes`, `warnings`, `engine`, and `label`. Errors have an `error` string and a non-2xx HTTP status.

The server rejects cross-origin browser requests, unrecognized Host headers, oversized bodies, unsupported settings, empty input and non-public static paths. It serves `public/` only; `.env` is never public.

OpenAI integration references: [Responses API](https://platform.openai.com/docs/api-reference/responses/create) and [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol), checked December 9, 2026.
