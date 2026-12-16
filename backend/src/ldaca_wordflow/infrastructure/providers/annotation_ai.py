"""Shared Annotation orchestration independent of provider SDK wire formats."""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from collections.abc import Callable, Collection
from dataclasses import dataclass, field, replace
from functools import partial
from typing import cast

from ...analysis.annotation_examples import AnnotationExample
from ...domain.annotation import (
    MODEL_NOTE_MAX_WORDS,
    AnnotationClass,
    AnnotationNotesMode,
    clean_model_note,
)
from ...domain.workspace.analysis import (
    AnnotationAnalysisRequest,
    AnnotationRunAllAnalysisRequest,
)
from .annotation_adapter import (
    AnnotationAiError,
    AnnotationContextLimitError,
    AnnotationProviderAdapter,
    AnnotationResponseError,
    InferenceConfig,
    max_completion_tokens,
)
from .annotation_anthropic import AnthropicAnnotationAdapter
from .annotation_batching import (
    Batch,
    BatchPlanner,
    TokenBudget,
    estimate_tokens,
    json_as_written,
)
from .annotation_google import GoogleAnnotationAdapter
from .annotation_openai import (
    CustomOpenAICompatibleAnnotationAdapter,
    OpenAIAnnotationAdapter,
)
from .context_window import learned_context_window, remember_context_window
from .model_descriptions import ModelOption
from ... import server_ai

# Requests open at once when the Run doesn't say: commercial providers take
# many; a Custom provider is often a local server that runs one or two.
MAX_CONCURRENCY = 10
CUSTOM_PROVIDER_MAX_CONCURRENCY = 2
# Batches whose provider stayed unreachable after their retries become failed
# rows; this many in a row, with no batch answered between, stop the run.
PROVIDER_FAILURE_STREAK = 3
_BATCH_PROVIDER_FAILURES = frozenset(
    {"annotation_provider_rate_limited", "annotation_provider_unavailable"}
)


@dataclass(frozen=True, slots=True)
class AnnotationAllResult:
    """Row-aligned labels and failure mask plus terminal outcome counts."""

    labels: list[str | None]
    failed_rows: list[bool]
    failed_batch_count: int
    failed_row_count: int
    # The AI explanation beside each label, None where the model wrote none;
    # all None when the request asked for no notes (issue 430).
    notes: list[str | None] = field(default_factory=list)
    # Failed rows whose text is too long for the model's context window, and
    # the window in tokens where it is known (issue 493).
    too_long_rows: list[bool] = field(default_factory=list)
    context_window: int | None = None


# A successful batch's texts, their labels, and the AI explanation beside each.
type LabelsCallback = Callable[[list[str], list[str | None], list[str | None]], None]


def default_max_concurrency(provider_id: str) -> int:
    """Requests at once for a provider when the Run doesn't set them."""

    return CUSTOM_PROVIDER_MAX_CONCURRENCY if provider_id == "custom" else MAX_CONCURRENCY


def resolve_provider_adapter(
    provider_id: str,
    base_url: str | None = None,
    configuration_id: uuid.UUID | str | None = None,
) -> AnnotationProviderAdapter:
    """Resolve one built-in, trusted Custom, or server AI provider adapter."""

    # A server AI provider is known by its configuration id (issue 411).
    server_adapter = server_ai.annotation_adapter_for(configuration_id)
    if server_adapter is not None:
        return server_adapter
    if provider_id == "custom":
        if base_url is None:
            raise ValueError("Custom annotation providers require a base URL")
        return CustomOpenAICompatibleAnnotationAdapter(base_url)
    if base_url is not None:
        raise ValueError("Built-in annotation providers cannot define a base URL")
    adapters: dict[str, AnnotationProviderAdapter] = {
        "openrouter": OpenAIAnnotationAdapter(
            base_url="https://openrouter.ai/api/v1",
        ),
        "openai": OpenAIAnnotationAdapter(),
        "anthropic": AnthropicAnnotationAdapter(),
        "google": GoogleAnnotationAdapter(),
    }
    try:
        return adapters[provider_id]
    except KeyError as exc:
        raise ValueError("Unsupported annotation provider") from exc


async def list_model_options(
    adapter: AnnotationProviderAdapter, api_key: str | None
) -> list[ModelOption]:
    """Models with optional one-line descriptions (issue 407).

    Adapters that can describe their models do; the rest list ids only.
    """

    describe = getattr(adapter, "list_model_options", None)
    if describe is not None:
        return await describe(api_key)
    return [ModelOption(model) for model in await adapter.list_models(api_key)]


def _class_lines(classes: list[AnnotationClass]) -> str:
    return "\n".join(
        f"- {option.name}: {option.description.strip()}"
        if option.description.strip()
        else f"- {option.name}"
        for option in classes
    )


def build_annotation_system_prompt(
    instruction: str,
    classes: list[AnnotationClass],
    examples: list[AnnotationExample] | None = None,
    task_context: str = "",
    scale: bool = False,
    outside_scale: Collection[str] = (),
    notes: AnnotationNotesMode | None = None,
) -> str:
    """Assemble the instruction, Task context, classes, examples, and strict JSON contract.

    With ``notes`` the answer holds a note before each label (issues 430,
    585): with "unclear" the model writes one only when the choice was not
    clear, with "all" for every text. It is asked to write the note before the
    label, so the label is chosen with the note in view. The order is asked
    for; nothing checks that a label agrees with its note.

    Every text gets a class; the model is never asked for null, since an
    empty label means "not coded" (Chao, 16 Nov 2026).

    With ``scale`` the classes are the levels of an ordered scale, lowest
    first, except those named in ``outside_scale`` (such as Not applicable),
    which are listed apart. Each text is judged against the level definitions
    on its own, not against the other texts in its batch, and examples cannot
    add labels.
    """

    parts = [instruction.strip(), ""]
    if task_context.strip():
        # The codebook's Task context (issue 408): what the texts are and
        # what the codes are for.
        parts.extend(["Task context:", task_context.strip(), ""])
    parts += [
        "The batch and JSON response rules below take precedence over any conflicting "
        "response-format wording in the instruction.",
        "",
    ]
    if scale:
        outside = [option for option in classes if option.name in outside_scale]
        levels = [option for option in classes if option.name not in outside_scale]
        parts += [
            "Rate each input text on this ordered scale. The levels run from the "
            "lowest (first) to the highest (last):",
            _class_lines(levels),
        ]
        if outside:
            parts += ["", "Outside the scale (these codes are not levels):", _class_lines(outside)]
        parts += [
            "",
            "Rules:",
            "- Use the exact name of a level or of a code outside the scale for each text."
            if outside
            else "- Use the exact level name shown above for each text.",
            "- Judge each text against the level definitions on its own, not against "
            "the other texts in this batch.",
            "- If the scale does not apply to a text, use a code outside the scale. "
            "Never answer null."
            if outside
            else "- Give every text the closest level. Never answer null.",
        ]
    else:
        parts += [
            "Classify each input text into exactly one of these classes:",
            _class_lines(classes),
            "",
            "Rules:",
            "- Use the exact class name shown above for each text.",
            "- Give every text one class. Never answer null. If no class fits well, use "
            'the class for texts that fit none of the others, such as "Other", if there '
            "is one; otherwise use the closest class.",
        ]
    choice, choices = ("level", "levels") if scale else ("class", "classes")
    if notes == "all":
        parts += [
            # Every label is explained (issue 585). The doubt test stays, so an
            # unclear text still gets the note "unclear" would give it; a plain
            # text may get the shortest note there is (Chao, 17 Dec 2026).
            f"- Write a note for every text, before you choose its {choice}: one "
            f"sentence of at most {MODEL_NOTE_MAX_WORDS} words, in plain words and in "
            f"the language of the {choice} definitions, saying what in the text decides "
            f"the {choice}.",
            f"- If another careful coder could reasonably choose a different {choice}, "
            f"the note names the {choices} in doubt and what decided between them. This "
            f"covers a text that fits two or more {choices}, fits none of them well, is "
            "too short or vague to judge, depends on irony, an implied meaning or a "
            "condition, or is of a kind the definitions do not mention.",
            f"- If the text plainly states its {choice} and nothing more can be said, "
            'the note may be as short as "Self-explanatory.". A note is never null '
            "or empty.",
            f"- The label must be the {choice} the note settles on.",
            '- Respond with ONLY a JSON object of the form {"results": [{"id": 1, "note": '
            '"...", "label": "..."}, {"id": 2, "note": "...", "label": "..."}, ...]}',
            "  containing one entry per input text, in the same order, each with the "
            'text\'s "id" first, then "note", then "label". No prose, no markdown.',
        ]
    elif notes:
        parts += [
            # The test is another coder, not the model's own certainty: asked
            # only whether the choice was clear, Qwen4 35B wrote notes for 12 of
            # 28 unclear made-up texts; asked this way, for 26 to 27, and for
            # none of 20 clear ones (16 Dec 2026).
            f"- Before you choose a {choice} for a text, ask whether another careful "
            f"coder could reasonably choose a different {choice}. If so, write a note. "
            f"This covers a text that fits two or more {choices}, fits none of them "
            "well, is too short or vague to judge, depends on irony, an implied "
            "meaning or a condition, or is of a kind the definitions do not mention. "
            "If you are unsure whether a note is needed, write it.",
            f"- A note is one sentence of at most {MODEL_NOTE_MAX_WORDS} words, in plain "
            f"words and in the language of the {choice} definitions: name the "
            f"{choices} in doubt and what decided between them. When no other {choice} "
            "is a reasonable choice, the note is null.",
            f"- The label must be the {choice} the note settles on.",
            # Both forms are shown: with only the null form, models copy it.
            '- Respond with ONLY a JSON object of the form {"results": [{"id": 1, "note": '
            'null, "label": "..."}, {"id": 2, "note": "...", "label": "..."}, ...]}',
            "  containing one entry per input text, in the same order, each with the "
            'text\'s "id" first, then "note", then "label". No prose, no markdown.',
        ]
    else:
        parts += [
            '- Respond with ONLY a JSON object of the form {"results": [{"id": 1, "label": '
            '"..."}, {"id": 2, "label": "..."}, ...]}',
            "  containing one entry per input text, in the same order, each with the "
            'text\'s "id" first and then "label". No prose, no markdown.',
        ]
    if examples:
        parts.extend(
            [
                "",
                "Examples (labels are authoritative):"
                if scale
                else "Examples (labels are authoritative and may extend the class list):",
                json.dumps(
                    [
                        {"text": example.text, "label": example.label}
                        for example in examples
                    ],
                    ensure_ascii=False,
                ),
            ]
        )
    return "\n".join(parts)


def build_annotation_user_prompt(texts: list[str]) -> str:
    """Render texts as one JSON batch, each text numbered from 1.

    The answer repeats each text's number before its label (issue 579). With a
    plain list answered by a plain list, a model now and then lost its place
    and gave a text the label of the one beside it: on Qwen4 35B, 30 of 1,200
    made-up one-reason answers placed beside many-reason ones without notes
    and 27 with; numbered, none of 1,200 either way (16 Dec 2026).
    """

    return "\n".join(
        [
            f'Classify these {len(texts)} texts (JSON array, each with its "id"; '
            "preserve order):",
            # As written: "气候" is two characters to the model, not twelve.
            json_as_written(
                [{"id": number, "text": text} for number, text in enumerate(texts, 1)]
            ),
        ]
    )


def build_labels_schema(
    labels: list[str], count: int, notes: AnnotationNotesMode | None = None
) -> dict[str, object]:
    """The answer for one batch as a strict JSON schema (issue 406).

    ``results`` is an array of exactly ``count`` objects, each the text's
    ``id`` and then its label (issue 579), one of the known labels (the
    classes, plus labels the examples add). Null is not offered: every text
    gets a class, since an empty label means "not coded" (Chao, 16 Nov 2026).
    A model that answers null anyway leaves its row empty.

    With ``notes`` a note comes between the two (issues 430, 585): text or
    null for "unclear", always text for "all".
    """

    known = list(dict.fromkeys(labels))
    entry: dict[str, object] = {"id": {"type": "integer"}}
    if notes:
        entry["note"] = {"type": "string" if notes == "all" else ["string", "null"]}
    # The type is stated: some servers' strict mode wants it beside the enum.
    entry["label"] = {"type": "string", "enum": known}
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["results"],
        "properties": {
            "results": {
                "type": "array",
                "minItems": count,
                "maxItems": count,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": list(entry),
                    "properties": entry,
                },
            }
        },
    }


_CODE_FENCE = re.compile(r"\A\s*```[A-Za-z0-9_-]*[ \t]*\n?(.*?)\n?[ \t]*```\s*\Z", re.DOTALL)


def _parse_answer(content: str) -> object:
    """The JSON answer, also when a model wraps it in a code fence or prose.

    Tried in order: the text as it is; the text inside one surrounding
    Markdown code fence; the first top-level JSON object in the text.
    """

    try:
        return json.loads(content)
    except (ValueError, TypeError):
        pass
    fenced = _CODE_FENCE.match(content)
    if fenced is not None:
        try:
            return json.loads(fenced.group(1))
        except ValueError:
            pass
    decoder = json.JSONDecoder()
    for match in re.finditer(r"\{", content):
        try:
            value, _end = decoder.raw_decode(content, match.start())
        except ValueError:
            continue
        if isinstance(value, dict):
            return value
    raise ValueError("no JSON object in the answer")


def align_labels(content: str, count: int, class_names: list[str]) -> list[str | None]:
    """Validate and canonicalize one complete Annotation JSON response."""

    return align_answers(content, count, class_names)[0]


def _entry_number(entry: object) -> int | None:
    """The text number an answer entry repeats, or None when it is not a usable number.

    A whole number counts however it is written: ``2``, ``2.0`` or ``"2"``.
    """

    if not isinstance(entry, dict):
        return None
    number = cast("dict[str, object]", entry).get("id")
    if isinstance(number, bool):
        return None
    if isinstance(number, float) and number.is_integer():
        return int(number)
    if isinstance(number, str):
        digits = number.strip()
        # Longer than any batch could number; Python also refuses very long ones.
        return int(digits) if digits.isdecimal() and len(digits) <= 9 else None
    return number if isinstance(number, int) else None


def _entries_by_text(entries: list[object]) -> list[object]:
    """The answer's entries in the order of the texts, by the number each repeats.

    The numbers must be those of the texts, each once (issue 579): an answer
    that repeats a number, leaves one out or gives something that is not a
    number has lost its place, so it is refused and asked for again. So is an
    answer to several texts in which no entry has an ``id`` at all (a plain
    list, as before numbering): read by position it could give a text the
    label of the one beside it and nothing would show. Only the answer to a
    single text needs no number.
    """

    if not any(isinstance(entry, dict) and "id" in entry for entry in entries):
        if len(entries) > 1:
            raise AnnotationResponseError(
                "Annotation response did not number its entries, "
                "so they cannot be matched to the texts"
            )
        return entries
    numbers = [_entry_number(entry) for entry in entries]
    if sorted(number or 0 for number in numbers) != list(range(1, len(entries) + 1)):
        raise AnnotationResponseError(
            "Annotation response did not number its entries as the texts were numbered"
        )
    ordered: list[object] = [None] * len(entries)
    for number, entry in zip(numbers, entries, strict=True):
        ordered[cast("int", number) - 1] = entry
    return ordered


def align_answers(
    content: str, count: int, class_names: list[str]
) -> tuple[list[str | None], list[str | None]]:
    """One complete answer's labels, validated, and the note beside each.

    The entries are in ``results`` or ``labels``; each is a label, or an
    object with a label, the number of its text (issue 579) and perhaps a
    note (issue 430). Labels are held to the known names as before. A note is
    only ever kept or dropped: one that is missing or not text is no note, so
    it never fails its label.
    """

    try:
        parsed = _parse_answer(content)
    except (ValueError, TypeError) as error:
        raise AnnotationResponseError(
            "Annotation response was not valid JSON"
        ) from error
    entries = None
    if isinstance(parsed, dict):
        entries = next(
            (parsed[key] for key in ("results", "labels") if isinstance(parsed.get(key), list)),
            None,
        )
    if entries is None:
        raise AnnotationResponseError(
            'Annotation response must be a JSON object with a "results" array'
        )
    raw_entries = cast("list[object]", entries)
    if len(raw_entries) != count:
        raise AnnotationResponseError(
            "Annotation response must contain exactly one label per input text"
        )
    raw_entries = _entries_by_text(raw_entries)
    canonical = {name.strip().casefold(): name for name in class_names}
    labels: list[str | None] = []
    notes: list[str | None] = []
    for entry in raw_entries:
        raw: object = entry
        note: object = None
        if isinstance(entry, dict):
            answer = cast("dict[str, object]", entry)
            if "label" not in answer:
                # Left out is not the same as an explicit null ("not coded"):
                # read as null it would empty the row's label and count as done.
                raise AnnotationResponseError(
                    "Annotation response entry has no label"
                )
            raw = answer["label"]
            note = answer.get("note")
        if raw is None:
            labels.append(None)
            notes.append(None)
            continue
        if not isinstance(raw, str):
            raise AnnotationResponseError(
                "Annotation response labels must be class names or null"
            )
        label = canonical.get(raw.strip().casefold())
        if label is None:
            raise AnnotationResponseError(
                "Annotation response contained an unknown class name"
            )
        labels.append(label)
        notes.append(clean_model_note(note))
    return labels, notes


def _known_labels(
    classes: list[AnnotationClass], examples: list[AnnotationExample] | None
) -> list[str]:
    """The labels an answer may use: the classes, then labels the examples add."""

    labels = [option.name for option in classes]
    if examples is not None:
        labels.extend(example.label for example in examples)
    return labels


def _scale_examples(
    source: AnnotationAnalysisRequest, examples: list[AnnotationExample] | None
) -> list[AnnotationExample] | None:
    """On an ordered scale, only examples labelled with one of its levels."""

    if not source.scale or examples is None:
        return examples
    levels = {option.name for option in source.classes}
    return [example for example in examples if example.label in levels]


def _inference_config(request: AnnotationAnalysisRequest) -> InferenceConfig:
    return InferenceConfig(
        temperature=request.temperature,
        reasoning_enabled=request.reasoning_enabled,
        reasoning_effort=request.reasoning_effort,
        notes=request.notes,
    )


async def _annotate_batch(
    adapter: AnnotationProviderAdapter,
    model: str,
    api_key: str | None,
    instruction: str,
    classes: list[AnnotationClass],
    texts: list[str],
    config: InferenceConfig,
    max_retries: int,
    examples: list[AnnotationExample] | None = None,
    *,
    task_context: str = "",
    scale: bool = False,
    outside_scale: Collection[str] = (),
) -> tuple[list[str | None], list[str | None]]:
    """Classify one batch with shared prompt, retry, and label policy.

    Returns the labels and the note beside each; the notes are all None
    unless ``config.notes`` asked for them.
    """

    if not texts:
        return [], []
    system = build_annotation_system_prompt(
        instruction, classes, examples, task_context, scale, outside_scale, config.notes
    )
    user = build_annotation_user_prompt(texts)
    known_labels = _known_labels(classes, examples)
    config = replace(
        config,
        labels_schema=build_labels_schema(known_labels, len(texts), config.notes),
        text_count=len(texts),
    )
    for attempt in range(max_retries + 1):
        try:
            content = await adapter.complete(model, api_key, system, user, config)
            labels, notes = align_answers(content, len(texts), known_labels)
            # A note nobody asked for is not kept.
            return labels, notes if config.notes else [None] * len(labels)
        except AnnotationContextLimitError:
            raise
        except AnnotationAiError as error:
            if not error.retryable or attempt == max_retries:
                raise
            if not isinstance(error, AnnotationResponseError):
                await asyncio.sleep(2**attempt)
    raise AssertionError("Annotation response retry loop did not return")


def _window_source(adapter: AnnotationProviderAdapter) -> str:
    """What a learned context window belongs to: the adapter kind and its server."""

    base_url = getattr(adapter, "base_url", None) or getattr(
        getattr(adapter, "provider", None), "base_url", None
    )
    return f"{type(adapter).__name__}:{base_url or ''}"


async def _token_budget(
    adapter: AnnotationProviderAdapter,
    source: AnnotationAnalysisRequest,
    api_key: str | None,
    examples: list[AnnotationExample] | None,
    config: InferenceConfig,
    batch_size: int,
) -> TokenBudget:
    """The Run's token budget; with no window known, batches go by text count.

    The answer's reserve is that of a full batch; whether one text can fit at
    all is judged by the reserve of a request that holds it alone.
    """

    window = learned_context_window(_window_source(adapter), source.model)
    lookup = getattr(adapter, "context_window", None)
    if window is None and lookup is not None:
        try:
            window = await lookup(source.model, api_key)
        except Exception:  # noqa: BLE001 - a missing window must never stop a Run
            window = None
    known_labels = _known_labels(source.classes, examples)
    overhead = estimate_tokens(
        build_annotation_system_prompt(
            source.instruction,
            source.classes,
            examples,
            source.task_context,
            source.scale,
            source.outside_scale,
            source.notes,
        )
    ) + estimate_tokens(json.dumps(build_labels_schema(known_labels, 1, source.notes)))
    return TokenBudget(
        window=window,
        reserve=max_completion_tokens(replace(config, text_count=batch_size)),
        overhead=overhead,
        single_reserve=max_completion_tokens(replace(config, text_count=1)),
    )


async def _annotate_texts(
    source: AnnotationAnalysisRequest,
    api_key: str | None,
    texts: list[str],
    examples: list[AnnotationExample] | None,
    *,
    batch_size: int,
    max_concurrency: int | None,
    row_failures: bool,
    progress_callback: Callable[[int, int, int], None] | None = None,
    labels_callback: LabelsCallback | None = None,
) -> AnnotationAllResult:
    """Classify texts in batches sized to the model's context window (issue 493).

    A batch holds up to ``batch_size`` texts or the token budget, whichever
    comes first; with no window known it goes by ``batch_size`` alone. A batch
    the provider still refuses for size is cut smaller and sent again.

    With ``row_failures`` (a Run), rows that cannot be classified are marked
    failed and the rest go on. Without (a Preview), the first failure is raised.
    """

    adapter = resolve_provider_adapter(
        source.provider, source.provider_base_url, source.provider_configuration_id
    )
    examples = _scale_examples(source, examples)
    config = _inference_config(source)
    budget = await _token_budget(adapter, source, api_key, examples, config, batch_size)
    planner = BatchPlanner(texts, batch_size, budget)
    window_source = _window_source(adapter)
    # Within a server AI provider's per-person limit (issue 411).
    slots = server_ai.cap_concurrency(
        adapter, max_concurrency or default_max_concurrency(source.provider)
    )
    semaphore = asyncio.Semaphore(slots)
    labels: list[str | None] = [None] * len(texts)
    notes: list[str | None] = [None] * len(texts)
    failed_rows = [False] * len(texts)
    too_long_rows = [False] * len(texts)
    completed_rows = 0
    failed_batch_count = 0
    failed_row_count = 0
    answered_batches = 0
    provider_failure_streak = 0
    last_provider_failure: AnnotationAiError | None = None

    def record_provider_failure(error: AnnotationAiError) -> None:
        """Count an unreachable provider; stop the run when it stays down."""

        nonlocal provider_failure_streak, last_provider_failure
        provider_failure_streak += 1
        last_provider_failure = error
        if provider_failure_streak >= PROVIDER_FAILURE_STREAK:
            raise error

    def record_terminal_batch(batch: Batch, *, failed: bool) -> None:
        nonlocal completed_rows, failed_batch_count, failed_row_count
        row_count = len(batch.texts)
        completed_rows += row_count
        if failed:
            failed_batch_count += 1
            failed_row_count += row_count
            for index in range(batch.start, batch.start + row_count):
                failed_rows[index] = True
        if progress_callback is not None:
            progress_callback(completed_rows, len(texts), failed_batch_count)

    def too_long(batch: Batch) -> AnnotationContextLimitError | None:
        """Fail a text that cannot fit the window, or return the error to raise."""

        if not row_failures:
            return AnnotationContextLimitError(
                "A text is too long for the model's context window",
                limit=budget.window,
            )
        too_long_rows[batch.start] = True
        record_terminal_batch(batch, failed=True)
        return None

    async def attempt(batch: Batch) -> list[Batch]:
        """Send one batch; the smaller batches to send instead if it is refused."""

        nonlocal answered_batches, provider_failure_streak
        if batch.too_long:
            # Not sent: the provider could only refuse it.
            error = too_long(batch)
            if error is not None:
                raise error
            return []
        count = len(batch.texts)
        batch_config = config
        if budget.window is not None:
            # Correct later batches by the provider's own count of this one.
            batch_config = replace(
                config,
                on_usage=partial(
                    budget.observe, planner.request_estimate(batch.start, count)
                ),
            )
        try:
            received, received_notes = await _annotate_batch(
                adapter,
                source.model,
                api_key,
                source.instruction,
                source.classes,
                batch.texts,
                batch_config,
                source.max_retries_per_batch,
                examples,
                task_context=source.task_context,
                scale=source.scale,
                outside_scale=source.outside_scale,
            )
        except AnnotationAiError as error:
            refused_for_size = isinstance(error, AnnotationContextLimitError)
            if isinstance(error, AnnotationContextLimitError):
                # Most providers state the window in the refusal: use it for
                # the rest of the Run, and next time for this model.
                budget.learn(
                    limit=error.limit,
                    requested=error.requested,
                    estimate=planner.request_estimate(batch.start, count),
                )
                if error.limit is not None and budget.window is not None:
                    remember_context_window(window_source, source.model, budget.window)
                error.limit = budget.window
            if not row_failures:
                pieces = planner.split(batch.start, count) if refused_for_size else []
                if not pieces:
                    raise
                return pieces
            if error.code in _BATCH_PROVIDER_FAILURES:
                # Its rows fail; the run goes on unless the provider stays down.
                record_provider_failure(error)
                record_terminal_batch(batch, failed=True)
                return []
            if not isinstance(
                error, (AnnotationContextLimitError, AnnotationResponseError)
            ):
                raise
            pieces = planner.split(batch.start, count)
            if not pieces:
                if refused_for_size:
                    too_long_rows[batch.start] = True
                record_terminal_batch(batch, failed=True)
            return pieces
        answered_batches += 1
        provider_failure_streak = 0
        labels[batch.start : batch.start + count] = received
        notes[batch.start : batch.start + count] = received_notes
        if labels_callback is not None:
            labels_callback(batch.texts, received, received_notes)
        record_terminal_batch(batch, failed=False)
        return []

    async def send(batch: Batch) -> None:
        async with semaphore:
            pieces = await attempt(batch)
        if pieces:
            await asyncio.gather(*(send(piece) for piece in pieces))

    async def worker() -> None:
        # The next batch is cut when a request slot is free, so it uses what
        # the answers so far have taught about the model's token counts.
        while True:
            async with semaphore:
                batch = planner.next()
                if batch is None:
                    return
                pieces = await attempt(batch)
            if pieces:
                await asyncio.gather(*(send(piece) for piece in pieces))

    # One worker per request slot is enough; any more would only wait.
    workers = [asyncio.ensure_future(worker()) for _ in range(min(len(texts), slots))]
    try:
        await asyncio.gather(*workers)
    except BaseException:
        # Stop the other requests: nothing they return would be used.
        for task in workers:
            task.cancel()
        await asyncio.gather(*workers, return_exceptions=True)
        raise
    if answered_batches == 0 and last_provider_failure is not None:
        # The provider never answered: a failed run, not one of failed rows.
        raise last_provider_failure
    return AnnotationAllResult(
        labels=labels,
        failed_rows=failed_rows,
        failed_batch_count=failed_batch_count,
        failed_row_count=failed_row_count,
        too_long_rows=too_long_rows,
        context_window=budget.window,
        notes=notes,
    )


async def annotate_preview(
    request: AnnotationAnalysisRequest,
    api_key: str | None,
    texts: list[str],
    examples: list[AnnotationExample] | None = None,
) -> tuple[list[str | None], list[str | None]]:
    """Classify one fresh Preview page from its immutable request.

    The page is one request when it fits the model's context window, and
    several otherwise (issue 493). Any failure fails the page. Returns the
    labels and the AI explanation beside each (issue 430).
    """

    if not texts:
        return [], []
    outcome = await _annotate_texts(
        request,
        api_key,
        texts,
        examples,
        batch_size=len(texts),
        max_concurrency=None,
        row_failures=False,
    )
    return outcome.labels, outcome.notes


async def annotate_all(
    request: AnnotationRunAllAnalysisRequest,
    api_key: str | None,
    texts: list[str],
    examples: list[AnnotationExample] | None = None,
    progress_callback: Callable[[int, int, int], None] | None = None,
    labels_callback: LabelsCallback | None = None,
) -> AnnotationAllResult:
    """Classify a Run All input with bounded concurrency and row order preserved.

    ``labels_callback`` receives each successful batch's texts, labels and
    notes as soon as they return, so they can be kept if the run stops (issue
    371).
    """

    if not texts:
        return AnnotationAllResult([], [], 0, 0)
    return await _annotate_texts(
        request.source,
        api_key,
        texts,
        examples,
        batch_size=request.batch_size,
        max_concurrency=request.max_concurrency,
        row_failures=True,
        progress_callback=progress_callback,
        labels_callback=labels_callback,
    )


__all__ = [
    "AnnotationAiError",
    "default_max_concurrency",
    "AnnotationAllResult",
    "AnnotationContextLimitError",
    "AnnotationResponseError",
    "InferenceConfig",
    "LabelsCallback",
    "align_answers",
    "align_labels",
    "annotate_all",
    "annotate_preview",
    "build_annotation_system_prompt",
    "build_annotation_user_prompt",
    "build_labels_schema",
    "list_model_options",
    "resolve_provider_adapter",
]
