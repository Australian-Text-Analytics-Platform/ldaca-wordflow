# Server AI providers

A hosted Wordflow can offer its own LLMs for AI annotation, so people don't
need their own API keys. The server holds the key, sends each person's
requests to an OpenAI-compatible endpoint (for example a LiteLLM gateway in
front of vLLM), and can tell the gateway who each request is for.

Issue #411.

## What people see

- The server's providers are listed first under **Settings → Servers** (Generative AI) and in the
  Annotation **Provider** list, for every signed-in person. They are
  read-only: no key to enter, no Edit or Delete, and the list says
  "Provided by this Wordflow server".
- A new Annotation tab selects the first one, with its default model, until
  the person has chosen or run a provider: a new tab then starts with the
  provider last used in the Project, or else last used on that computer. A
  person's own **Default model** in Settings, or the model last used with the
  provider in the same Project, comes first.
- The **Model** list keeps the order set in the file and shows a one-line
  description under each model (from the file, or from the gateway; see
  [Model descriptions](#model-descriptions)).
- If a provider limits requests per person, **Requests at once** can't go
  above that limit, and a note says why. A person's second Run on that
  provider waits in the queue ("Waiting for your previous … run" in Tasks)
  while other people's Runs go ahead. A Preview during that person's Run is
  refused with a clear message.
- Rate limits (HTTP 429) from the gateway are waited out (following
  `Retry-After`, otherwise 2, 4, 8 … up to 60 seconds, about 3 minutes in
  all), so a busy gateway slows a Run down instead of failing its batches.
- People can still add their own providers. Those work as before.

## Configuration

Set `SERVER_AI_PROVIDERS_FILE` to a YAML file. Each provider's key goes in the
environment (the secret file), under the name the file gives:

```yaml
# /etc/ldaca-wordflow/ai-providers.yaml
providers:
  - slug: research               # letters, digits and hyphens; never change it
    name: Research LLM           # shown to people
    base_url: https://litellm.example.edu.au/v1
    api_key_env: RESEARCH_LLM_API_KEY
    models: [qwen3.8-27b, gemma-4-26b-a4b, ornith-1.5-35b-a3b]
    default_model: qwen3.8-27b
    model_descriptions:
      qwen3.8-27b: Fastest; good for large, straightforward classification runs.
    send_user: email
    max_requests_per_user: 1
```

| Field | Required | Meaning |
|---|---|---|
| `slug` | yes | Short id. Lower-case letters, digits and hyphens, up to 40. It names the provider inside Wordflow; keep it fixed once in use. |
| `name` | yes | What people see. |
| `configuration_id` | no | A fixed id (UUID) for the provider. By default it is made from the slug. Set it only to keep an id that saved Projects already use. |
| `base_url` | yes | The OpenAI-compatible API root. |
| `api_key_env` | yes | The name of the environment variable that holds the key. Start-up stops if it isn't set. |
| `models` | no | Offer and accept only these models, in this order. Without it, every model the endpoint lists is offered, in alphabetical order. |
| `default_model` | no | The model new tabs start on. Must be in `models` when that is set. |
| `model_descriptions` | no | Model id to one line of text (at most 200 characters). Wins over the gateway's own description. |
| `send_user` | no | What goes in the OpenAI `user` field: `email` (default), `subject` (the sign-in's stable id), `username` (the sign-in's `preferred_username`, such as a university login; see below) or `none`. LiteLLM uses it to track spend per person. |
| `send_user_details` | no | `true` also labels each request with `{"app": "wordflow", "email": …, "name": …}` in LiteLLM's `x-litellm-spend-logs-metadata` header, so a gateway that tracks spend by login name still knows each person's email and name (for invoices). Default `false`. |
| `max_requests_per_user` | no | Requests at once per person (1 to 32). Empty means the Run's own **Requests at once** setting. |

A file with several providers lists them in that order. A wrong file, an
unknown field or a missing key stops start-up with a message that names the
problem; it never prints a key.

Without `SERVER_AI_PROVIDERS_FILE`, Wordflow offers no server providers and
behaves exactly as before.

### Model descriptions

The text under each model comes, in this order, from the file's
`model_descriptions`, a `description` on the endpoint's model list, or
LiteLLM's `GET {base_url}/model/info` (`model_info.description` for each
`model_name`). With LiteLLM, set the descriptions there and Wordflow shows a
change within 5 minutes.

## How the key and the person are kept safe

- **The key stays on the server.** The browser gets the provider's id and a
  placeholder address (`https://<slug>.server-ai.invalid/v1`) and sends no key.
  The server uses the real address and key only when it calls the endpoint.
  The key is never in an API response, a log line, an error, a saved Project
  or a person's credential file.
- **The `user` value comes from the signed-in session.** When a Run or Preview
  is submitted, the server looks up the account (email or subject) and passes a
  signed token to the worker instead of a key. The worker checks the signature,
  adds the key and the `user` field. A value from the browser is never used: a
  key typed in for a server provider is refused, and a token from one provider
  doesn't work for another.
- **Errors are cleaned.** Endpoint errors lose the provider's exception chain,
  and anything that looks like a key (`sk-…`, `Bearer …`, `api_key=…`) becomes
  `[redacted]`.
- **One process.** The per-person limits and the Analysis queue live in the
  server process. Run one process (as for any hosted Wordflow); don't add
  Uvicorn workers or replicas behind one data folder.
- **Other servers.** A Project made on a server with a provider this server
  doesn't offer opens normally; its saved results are kept. A new Preview or Run
  with that provider says the server doesn't offer it, and the person chooses
  another.

## One person, one id: `send_user: username`

Emails are a poor id for billing when one person has several (a university
may give staff `first.last@` and `login@` addresses). With `send_user:
username`, the `user` field carries the sign-in's `preferred_username`: on a
university Keycloak, the login name such as a UniKey. OIDC sign-ins need the
`profile` scope for it (`OIDC_SCOPES`, for example
`["openid","email","profile"]`); Google sign-in has none.

- Wordflow keeps it with the account (`users.username`, lowercased), updated at
  each sign-in; a sign-in without one keeps the stored value.
- Until a person signs in again after the upgrade, or if the sign-in never
  provides one, the email is sent instead. A gateway that merges ids per person
  should map those emails to login names.
- Pair it with `send_user_details: true` to keep the email and name with every
  request. They are read from the account when a Run or Preview starts and
  travel with it (signed), so a name changed meanwhile shows from the next Run.
  Runs need 0.7.22 or later for this (#492); with 0.7.21, set it to
  `false`.

Database schema 8 (after 0.7.20) adds the `users.username` column; a version 7
database is upgraded in place at start-up. To go back to an earlier release,
remove the column first, with the server stopped:

```bash
sqlite3 "$DATA_ROOT/deployment.sqlite3" \
  'ALTER TABLE users DROP COLUMN username; PRAGMA user_version = 7;'
```

## Batches follow the model's context window

Annotation fills each request with as many texts as fit the model's context
window, up to the Run's **Rows per request**, so it does not send requests the
model must refuse. It reads the window from the endpoint: `GET
{base_url}/model/info` (`model_info.max_input_tokens`, LiteLLM), or the
`/models` list (`context_length` or `max_model_len`). Set `max_input_tokens`
for each model on a gateway. For a model server that counts the answer in the
same limit, give the whole context length: Wordflow keeps room for the answer.

Without a window, requests hold **Rows per request** texts; one the model
refuses as too long is sent again in smaller parts, and a window stated in the
refusal is used from then on.

## Requests sent to the endpoint

An ordinary chat completion with `model`, `messages`, `temperature`,
`max_completion_tokens` and, if `send_user` isn't `none`, `user`; with
`send_user_details`, also the `x-litellm-spend-logs-metadata` header. It also
asks for:

- `response_format` `json_schema` (strict): exactly one label per text, each a
  code or null (#406);
- `chat_template_kwargs.enable_thinking`, which follows the **Thinking** switch.

If the endpoint answers HTTP 400 to either, Wordflow sends the request again
without it, and stops sending it to that endpoint until the server restarts.
Each request closes its connection when it ends (#404).

## Embedding endpoints for Topic Modelling

The same file can list `embedding_endpoints`: OpenAI-compatible
`/v1/embeddings` servers that embed Topic Modelling's text on a remote GPU, for
example vLLM serving the two Sentence Transformers models, alone or behind the
same LiteLLM gateway as the LLMs. They are listed apart from `providers`, since
an embedding server need not run an LLM.

```yaml
embedding_endpoints:
  - slug: research-gpu
    name: Research GPU
    base_url: https://litellm.example.edu.au/v1
    api_key_env: RESEARCH_LLM_API_KEY
    models:
      sentence-transformers/all-MiniLM-L6-v2: minilm-l6
      sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2: minilm-l12-multilingual
    send_user: email
    default: true
```

| Key | Meaning |
| --- | --- |
| `slug`, `name`, `base_url`, `api_key_env` | As for `providers`. The key must be set at start-up and never leaves the server. |
| `endpoint_id` | Optional fixed id, so saved Topic Modelling runs keep pointing here. |
| `models` | Each Topic Modelling model the endpoint serves, with its name there. Leave a model out if it isn't served. |
| `send_user` | `email`, `subject`, `username` or `none`: the OpenAI `user` field, from the signed-in account. |
| `batch_size`, `concurrency` | Optional: texts per request (default 128) and requests in flight (default 4). |
| `default` | Ticks **Remote GPU** in new Topic Modelling tabs. |

People see these endpoints read-only in **Settings → Embedding endpoints** and
choose one with the **Remote GPU** tick beside **Max tokens** in Topic
Modelling. A run sends segments in batches to `POST {base_url}/embeddings`; a
failed request is retried, and a run that still fails stops with the endpoint's
error rather than embedding on the server's CPU, which would mix two embedding
spaces in one run. Without the tick, or without endpoints, Topic Modelling
embeds on the server's CPU as before. On a shared server people can't add their
own endpoints; on a desktop they add them with an API key in Settings.

Serve the models with vLLM, for example:

```bash
vllm serve sentence-transformers/all-MiniLM-L6-v2 --runner pooling --served-model-name minilm-l6
```
