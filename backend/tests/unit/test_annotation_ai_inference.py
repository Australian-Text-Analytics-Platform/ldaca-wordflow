"""Unit probes for Annotation inference batching and provider dispatch."""

import asyncio
import uuid
from dataclasses import replace

import pytest
from openai import Timeout

from ldaca_wordflow.domain import AnnotationClass
from ldaca_wordflow.domain.workspace import (
    AnnotationAnalysisRequest,
    AnnotationRunAllAnalysisRequest,
)
from ldaca_wordflow.infrastructure.providers.annotation_ai import (
    AnnotationAiError,
    AnnotationContextLimitError,
    AnnotationResponseError,
    InferenceConfig,
    align_labels,
    annotate_all,
    annotate_preview,
    build_annotation_system_prompt,
    resolve_provider_adapter,
)
from ldaca_wordflow.infrastructure.providers.annotation_adapter import (
    completion_error,
    max_completion_tokens,
    reasoning_budget_tokens,
)
from ldaca_wordflow.infrastructure.providers.annotation_anthropic import (
    AnthropicAnnotationAdapter,
)
from ldaca_wordflow.infrastructure.providers.annotation_google import (
    GoogleAnnotationAdapter,
)
from ldaca_wordflow.infrastructure.providers.annotation_openai import (
    CustomOpenAICompatibleAnnotationAdapter,
    OpenAIAnnotationAdapter,
)


class _ClosableClient:
    """SDK client fakes are used as ``async with`` blocks or closed by hand."""

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc) -> None:
        return None

    def close(self) -> None:
        return None


class _ProviderStatusError(Exception):
    def __init__(self, status_code: int, message: str = "private response body") -> None:
        super().__init__(message)
        self.status_code = status_code


@pytest.mark.parametrize(
    ("error", "code", "retryable"),
    [
        (_ProviderStatusError(401), "annotation_provider_authentication_failed", False),
        (_ProviderStatusError(403), "annotation_provider_access_denied", False),
        (_ProviderStatusError(429), "annotation_provider_rate_limited", True),
        (_ProviderStatusError(422), "annotation_provider_request_rejected", False),
        (_ProviderStatusError(408), "annotation_provider_unavailable", True),
        (_ProviderStatusError(504), "annotation_provider_unavailable", True),
        (_ProviderStatusError(503), "annotation_provider_unavailable", True),
        (TimeoutError("private endpoint"), "annotation_provider_unavailable", True),
        (RuntimeError("private unknown"), "annotation_provider_failed", False),
    ],
)
def test_provider_sdk_errors_keep_stable_categories_and_complete_messages(
    error: Exception,
    code: str,
    retryable: bool,
) -> None:
    classified = completion_error(error, "fallback")

    assert classified.code == code
    assert classified.retryable is retryable
    assert str(classified) == str(error)


def test_provider_context_errors_are_classified_before_http_status() -> None:
    error = _ProviderStatusError(400, "maximum context length exceeded: private")

    classified = completion_error(error, "fallback")

    assert classified.code == "annotation_provider_context_limit"
    assert classified.retryable is False


def _inference_config() -> InferenceConfig:
    return InferenceConfig(
        temperature=0.0,
        reasoning_enabled=False,
        reasoning_effort="medium",
    )


def _source_request() -> AnnotationAnalysisRequest:
    return AnnotationAnalysisRequest(
        node_id=uuid.uuid4(),
        text_column="text",
        annotation_column="annotation",
        class_node_id=uuid.uuid4(),
        class_column="class",
        description_column="description",
        classes=[AnnotationClass(name="positive")],
        provider_configuration_id=uuid.uuid4(),
        provider="openai",
        model="some-model",
        instruction="Classify the text",
    )


def _run_all_request(*, batch_size: int = 20) -> AnnotationRunAllAnalysisRequest:
    return AnnotationRunAllAnalysisRequest(
        source=_source_request(),
        batch_size=batch_size,
    )


def test_reasoning_budget_tokens_orders_low_below_high():
    low = reasoning_budget_tokens("low")
    medium = reasoning_budget_tokens("medium")
    high = reasoning_budget_tokens("high")
    assert low < medium < high


def test_align_labels_matches_unicode_casefolds_and_preserves_null() -> None:
    assert align_labels(
        '{"results": [{"id": 1, "label": "STRASSE"}, {"id": 2, "label": null}]}',
        2,
        ["Straße"],
    ) == ["Straße", None]


def test_system_prompt_makes_the_batch_contract_authoritative() -> None:
    prompt = build_annotation_system_prompt(
        "Respond with only the chosen class label.",
        [AnnotationClass(name="positive")],
    )

    assert (
        "The batch and JSON response rules below take precedence over any conflicting "
        "response-format wording in the instruction."
    ) in prompt


def test_custom_provider_uses_the_immutable_openai_compatible_base_url():
    adapter = resolve_provider_adapter("custom", "http://127.0.0.1:8080/v1")

    assert isinstance(adapter, CustomOpenAICompatibleAnnotationAdapter)
    assert adapter.base_url == "http://127.0.0.1:8080/v1"


# --- OpenAI SDK dispatch probes -------------------------------------------------
#
# The endpoint tests monkeypatch ``annotate_preview``/``list_models`` wholesale, so
# the real OpenAI-path streaming branch has no
# other coverage. The fakes below stand in for the parts of the async SDK those
# branches touch: ``chat.completions.create`` returns one completion (recording its
# kwargs so we can assert ``stream=False``) and ``models.list()`` yields an async
# iterator of id-bearing objects like the SDK's paginator.


class _FakeMessage:
    def __init__(self, content: str) -> None:
        self.content = content


class _FakeChoice:
    def __init__(self, content: str, *, finish_reason: str = "stop") -> None:
        self.message = _FakeMessage(content)
        self.finish_reason = finish_reason


class _FakeCompletion:
    def __init__(self, content: str, *, finish_reason: str = "stop") -> None:
        self.choices = [_FakeChoice(content, finish_reason=finish_reason)]


class _FakeModel:
    def __init__(self, model_id: str) -> None:
        self.id = model_id


class _AsyncModelIterator:
    """Async-iterable stand-in for the SDK's ``models.list()`` paginator."""

    def __init__(self, ids: list[str]) -> None:
        self._models = [_FakeModel(model_id) for model_id in ids]

    def __aiter__(self):
        async def _gen():
            for model in self._models:
                yield model

        return _gen()


def _install_fake_openai(monkeypatch, *, model_ids: list[str] | None = None) -> dict:
    """Patch ``openai.AsyncOpenAI`` with a fake and return the create-kwargs sink.

    The returned dict is populated with whatever ``chat.completions.create`` is
    called with, letting a test assert the wire shape (notably ``stream``).
    """
    create_kwargs: dict = {}

    class _FakeCompletions:
        async def create(self, **kwargs):
            create_kwargs.update(kwargs)
            return _FakeCompletion("positive")

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _FakeCompletions()

    class _FakeModels:
        def list(self):
            return _AsyncModelIterator(model_ids or [])

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **_kwargs) -> None:
            self.chat = _FakeChat()
            self.models = _FakeModels()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    return create_kwargs


def _install_fake_anthropic(monkeypatch) -> tuple[dict, dict]:
    from anthropic.types import TextBlock

    constructor_kwargs: dict = {}
    create_kwargs: dict = {}

    class _FakeMessages:
        async def create(self, **kwargs):
            create_kwargs.update(kwargs)
            return type(
                "Message",
                (),
                {
                    "content": [
                        TextBlock(
                            text='{"labels": ["positive"]}',
                            type="text",
                        )
                    ]
                },
            )()

    class _FakeModels:
        def list(self):
            return _AsyncModelIterator([])

    class _FakeAsyncAnthropic(_ClosableClient):
        def __init__(self, **kwargs) -> None:
            constructor_kwargs.update(kwargs)
            self.messages = _FakeMessages()
            self.models = _FakeModels()

    monkeypatch.setattr("anthropic.AsyncAnthropic", _FakeAsyncAnthropic)
    return constructor_kwargs, create_kwargs


async def test_complete_openai_always_disables_streaming(monkeypatch):
    # Pin stream=False so a server cannot hand back an SSE body unexpectedly.
    create_kwargs = _install_fake_openai(monkeypatch)
    adapter = OpenAIAnnotationAdapter()
    result = await adapter.complete(
        "some-model", "key", "system", "user", _inference_config()
    )
    assert result == "positive"
    assert create_kwargs["stream"] is False


async def test_openai_compatible_sampling_and_reasoning_controls_remain_supported(
    monkeypatch,
):
    from openai import Omit

    create_kwargs = _install_fake_openai(monkeypatch)
    adapter = OpenAIAnnotationAdapter()

    await adapter.complete(
        "qwen-model", "key", "system", "user", _inference_config()
    )

    assert create_kwargs["temperature"] == 0.0
    assert isinstance(create_kwargs["reasoning_effort"], Omit)

    create_kwargs.clear()
    await adapter.complete(
        "qwen-model",
        "key",
        "system",
        "user",
        InferenceConfig(
            temperature=0.7,
            reasoning_enabled=True,
            reasoning_effort="low",
        ),
    )

    assert isinstance(create_kwargs["temperature"], Omit)
    assert create_kwargs["reasoning_effort"] == "low"


async def test_anthropic_omits_sampling_and_thinking_overrides_when_disabled(
    monkeypatch,
):
    from anthropic import Omit

    constructor_kwargs, create_kwargs = _install_fake_anthropic(monkeypatch)

    result = await AnthropicAnnotationAdapter().complete(
        "claude-sonnet-5",
        "key",
        "system",
        "user",
        _inference_config(),
    )

    assert result == '{"labels": ["positive"]}'
    assert constructor_kwargs["timeout"] == Timeout(300.0, connect=15.0)
    assert constructor_kwargs["max_retries"] == 0
    assert "temperature" not in create_kwargs
    assert isinstance(create_kwargs["thinking"], Omit)
    assert isinstance(create_kwargs["output_config"], Omit)


@pytest.mark.parametrize(
    "model",
    [
        "claude-sonnet-4-6-20260217",
        "claude-sonnet-4-8",
        "claude-opus-4-8",
        "claude-sonnet-5",
        "claude-opus-5",
        "claude-fable-5",
    ],
)
async def test_current_anthropic_models_use_adaptive_thinking_and_effort(
    monkeypatch,
    model,
):
    _constructor_kwargs, create_kwargs = _install_fake_anthropic(monkeypatch)

    await AnthropicAnnotationAdapter().complete(
        model,
        "key",
        "system",
        "user",
        InferenceConfig(
            temperature=0.7,
            reasoning_enabled=True,
            reasoning_effort="medium",
        ),
    )

    assert "temperature" not in create_kwargs
    assert create_kwargs["thinking"] == {"type": "adaptive"}
    assert create_kwargs["output_config"] == {"effort": "medium"}
    assert "budget_tokens" not in create_kwargs["thinking"]


@pytest.mark.parametrize("thinking", [False, True])
async def test_anthropic_answers_get_the_shared_room_also_with_notes(monkeypatch, thinking):
    # The adapter had its own figure, without the extra room for notes (issue 430).
    _constructor_kwargs, create_kwargs = _install_fake_anthropic(monkeypatch)
    plain = InferenceConfig(temperature=0, reasoning_enabled=thinking, reasoning_effort="low")
    noted = replace(plain, notes="unclear")

    await AnthropicAnnotationAdapter().complete("claude-haiku-5-5", "key", "system", "user", plain)
    assert create_kwargs["max_tokens"] == max_completion_tokens(plain)
    await AnthropicAnnotationAdapter().complete("claude-haiku-5-5", "key", "system", "user", noted)
    assert create_kwargs["max_tokens"] == max_completion_tokens(noted)
    assert max_completion_tokens(noted) > max_completion_tokens(plain)


async def test_older_anthropic_models_retain_fixed_budget_thinking(monkeypatch):
    from anthropic import Omit

    _constructor_kwargs, create_kwargs = _install_fake_anthropic(monkeypatch)

    await AnthropicAnnotationAdapter().complete(
        "claude-sonnet-4-5-20250929",
        "key",
        "system",
        "user",
        InferenceConfig(
            temperature=0.7,
            reasoning_enabled=True,
            reasoning_effort="low",
        ),
    )

    assert "temperature" not in create_kwargs
    assert create_kwargs["thinking"] == {
        "type": "enabled",
        "budget_tokens": 1024,
    }
    assert isinstance(create_kwargs["output_config"], Omit)


async def test_anthropic_model_discovery_retains_shorter_deadline(monkeypatch):
    constructor_kwargs, _create_kwargs = _install_fake_anthropic(monkeypatch)

    models = await AnthropicAnnotationAdapter().list_models("key")

    assert models == []
    assert constructor_kwargs["timeout"] == 90.0
    assert constructor_kwargs["max_retries"] == 1


async def test_complete_openai_classifies_context_limit_errors(monkeypatch):
    class _ContextLimitedCompletions:
        async def create(self, **_kwargs):
            raise RuntimeError("maximum context length exceeded")

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _ContextLimitedCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **_kwargs) -> None:
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)

    with pytest.raises(AnnotationContextLimitError):
        await OpenAIAnnotationAdapter().complete(
            "some-model",
            "key",
            "system",
            "user",
            _inference_config(),
        )


async def test_custom_model_discovery_uses_its_base_url_and_allows_no_key(
    monkeypatch,
):
    constructor_kwargs: dict = {}

    class _FakeModels:
        def list(self):
            return _AsyncModelIterator(["local-model"])

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **kwargs) -> None:
            constructor_kwargs.update(kwargs)
            self.models = _FakeModels()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    adapter = CustomOpenAICompatibleAnnotationAdapter("http://localhost:8080/v1")

    models = await adapter.list_models(None)

    assert models == ["local-model"]
    assert constructor_kwargs["base_url"] == "http://localhost:8080/v1"
    assert constructor_kwargs["api_key"] == "no-key-required"
    assert constructor_kwargs["timeout"] == 90.0
    assert constructor_kwargs["max_retries"] == 1


async def test_google_model_discovery_has_bounded_timeout_and_retry(monkeypatch):
    constructor_kwargs: dict = {}

    class _Models:
        async def list(self):
            async def items():
                yield type("Model", (), {"name": "models/gemini-test"})()

            return items()

    class _Aio(_ClosableClient):
        def __init__(self) -> None:
            self.models = _Models()

    class _Client(_ClosableClient):
        def __init__(self, **kwargs) -> None:
            constructor_kwargs.update(kwargs)
            self.aio = _Aio()

    monkeypatch.setattr("google.genai.Client", _Client)

    models = await GoogleAnnotationAdapter().list_models("key")

    assert models == ["gemini-test"]
    http_options = constructor_kwargs["http_options"]
    assert http_options.timeout == 90_000
    assert http_options.retry_options.attempts == 2


async def test_custom_chat_completion_uses_its_base_url_and_allows_no_key(
    monkeypatch,
):
    constructor_kwargs: dict = {}
    create_kwargs: dict = {}

    class _FakeCompletions:
        async def create(self, **kwargs):
            create_kwargs.update(kwargs)
            return _FakeCompletion('{"labels": ["positive"]}')

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _FakeCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **kwargs) -> None:
            constructor_kwargs.update(kwargs)
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    adapter = CustomOpenAICompatibleAnnotationAdapter("http://localhost:8080/v1")

    result = await adapter.complete(
        "local-model", None, "system", "user", _inference_config()
    )

    assert result == '{"labels": ["positive"]}'
    assert constructor_kwargs["base_url"] == "http://localhost:8080/v1"
    assert constructor_kwargs["api_key"] == "no-key-required"
    assert constructor_kwargs["timeout"] == Timeout(300.0, connect=15.0)
    assert create_kwargs["model"] == "local-model"
    # Reasoning off reaches models that think by default (Qwen on oMLX).
    assert create_kwargs["extra_body"] == {
        "chat_template_kwargs": {"enable_thinking": False}
    }


async def test_custom_chat_completion_drops_a_rejected_thinking_switch(monkeypatch):
    calls: list[object] = []

    class _FakeCompletions:
        async def create(self, **kwargs):
            calls.append(kwargs.get("extra_body"))
            if kwargs.get("extra_body"):
                raise _ProviderStatusError(400, "unknown field chat_template_kwargs")
            return _FakeCompletion('{"labels": ["positive"]}')

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _FakeCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **_kwargs) -> None:
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    adapter = CustomOpenAICompatibleAnnotationAdapter("http://strict.example/v1")
    config = _inference_config()

    assert await adapter.complete("m", None, "s", "u", config) == '{"labels": ["positive"]}'
    assert await adapter.complete("m", None, "s", "u", config) == '{"labels": ["positive"]}'
    # Retried once without the switch, then never sent to that server again.
    assert calls == [{"chat_template_kwargs": {"enable_thinking": False}}, None, None]


async def test_openai_never_sends_the_thinking_switch(monkeypatch):
    create_kwargs: dict = {}

    class _FakeCompletions:
        async def create(self, **kwargs):
            create_kwargs.update(kwargs)
            return _FakeCompletion('{"labels": ["positive"]}')

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _FakeCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **_kwargs) -> None:
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    await OpenAIAnnotationAdapter().complete("m", "key", "s", "u", _inference_config())

    assert create_kwargs["extra_body"] is None


async def test_annotation_preview_retries_provider_read_timeouts(monkeypatch):
    attempts = 0
    waits: list[float] = []

    async def no_wait(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai.asyncio.sleep", no_wait
    )

    class _TimeoutCompletions:
        async def create(self, **_kwargs):
            nonlocal attempts
            attempts += 1
            raise TimeoutError("slow provider continued upstream")

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _TimeoutCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **_kwargs) -> None:
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    request = _source_request().model_copy(update={"max_retries_per_batch": 2})

    with pytest.raises(AnnotationAiError) as exc_info:
        await annotate_preview(request, "key", ["one input"])

    # A busy local server usually answers a later attempt (Max retries 2).
    assert exc_info.value.code == "annotation_provider_unavailable"
    assert attempts == 3
    assert waits == [1, 2]


async def test_annotation_preview_retries_a_truncated_openrouter_completion(
    monkeypatch,
):
    constructor_kwargs: list[dict] = []
    create_kwargs: list[dict] = []
    completions = iter(
        [
            _FakeCompletion(
                '{"labels": ["positive", "positive", "positive"]',
                finish_reason="length",
            ),
            _FakeCompletion('{"labels": ["positive"]}'),
        ]
    )

    class _FakeCompletions:
        async def create(self, **kwargs):
            create_kwargs.append(kwargs)
            return next(completions)

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _FakeCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **kwargs) -> None:
            constructor_kwargs.append(kwargs)
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    request = _source_request().model_copy(
        update={"provider": "openrouter", "max_retries_per_batch": 2}
    )

    labels, _notes = await annotate_preview(request, "key", ["one input"])

    assert labels == ["positive"]
    assert len(create_kwargs) == 2
    assert {kwargs["max_completion_tokens"] for kwargs in create_kwargs} == {4096}
    assert {kwargs["max_retries"] for kwargs in constructor_kwargs} == {0}


async def test_annotation_preview_rejects_the_wrong_number_of_labels_after_retries(
    monkeypatch,
):
    attempts = 0

    class _FakeCompletions:
        async def create(self, **_kwargs):
            nonlocal attempts
            attempts += 1
            return _FakeCompletion('{"labels": ["positive", "positive"]}')

    class _FakeChat:
        def __init__(self) -> None:
            self.completions = _FakeCompletions()

    class _FakeAsyncOpenAI(_ClosableClient):
        def __init__(self, **_kwargs) -> None:
            self.chat = _FakeChat()

    monkeypatch.setattr("openai.AsyncOpenAI", _FakeAsyncOpenAI)
    request = _source_request().model_copy(update={"max_retries_per_batch": 1})

    with pytest.raises(
        AnnotationResponseError,
        match="exactly one label per input text",
    ):
        await annotate_preview(request, "key", ["one input"])

    assert attempts == 2


async def test_google_completion_disables_sdk_retries_and_bounds_output(monkeypatch):
    constructor_kwargs: dict = {}
    generate_kwargs: dict = {}

    class _FakeModels:
        async def generate_content(self, **kwargs):
            generate_kwargs.update(kwargs)
            return type("Response", (), {"text": '{"labels": ["positive"]}'})()

    class _FakeAio(_ClosableClient):
        def __init__(self) -> None:
            self.models = _FakeModels()

    class _FakeClient(_ClosableClient):
        def __init__(self, **kwargs) -> None:
            constructor_kwargs.update(kwargs)
            self.aio = _FakeAio()

    monkeypatch.setattr("google.genai.Client", _FakeClient)

    await GoogleAnnotationAdapter().complete(
        "some-model",
        "key",
        "system",
        "user",
        _inference_config(),
    )

    retry_options = constructor_kwargs["http_options"].retry_options
    assert retry_options is not None
    assert retry_options.attempts == 1
    assert constructor_kwargs["http_options"].timeout == 300_000
    assert generate_kwargs["config"].max_output_tokens == 4096


async def test_annotate_all_uses_twenty_row_batches_with_ten_in_flight(
    monkeypatch,
):
    active = 0
    max_active = 0
    chunk_sizes: list[int] = []

    async def fake_annotate_batch(
        _wire,
        _model,
        _api_key,
        _instruction,
        _classes,
        texts,
        _config,
        _max_retries,
        _examples,
        **_kwargs,
    ):
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        chunk_sizes.append(len(texts))
        await asyncio.sleep(0.01)
        active -= 1
        return list(texts), [None] * len(texts)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    texts = [str(index) for index in range(201)]
    outcome = await annotate_all(
        _run_all_request(),
        "key",
        texts,
    )

    assert outcome.labels == texts
    assert outcome.failed_rows == [False] * len(texts)
    assert outcome.failed_batch_count == 0
    assert sorted(chunk_sizes) == [1, *([20] * 10)]
    assert max_active == 10


@pytest.mark.parametrize(
    ("provider", "max_concurrency", "expected"),
    [("custom", None, 2), ("openai", None, 10), ("custom", 6, 6), ("openai", 3, 3)],
)
async def test_annotate_all_opens_the_requests_at_once_the_run_asks_for(
    monkeypatch, provider, max_concurrency, expected
):
    active = 0
    max_active = 0

    async def fake_annotate_batch(*args, **_kwargs):
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        await asyncio.sleep(0.01)
        active -= 1
        return list(args[5]), [None] * len(args[5])

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )
    source = _source_request().model_copy(
        update={
            "provider": provider,
            "provider_base_url": "http://127.0.0.1:7888/v1" if provider == "custom" else None,
        }
    )
    request = AnnotationRunAllAnalysisRequest(
        source=source, batch_size=5, max_concurrency=max_concurrency
    )

    await annotate_all(request, "key", [str(index) for index in range(100)])

    assert max_active == expected


async def test_annotate_all_splits_only_batches_rejected_by_the_context_limit(
    monkeypatch,
):
    attempted_sizes: list[int] = []

    async def fake_annotate_batch(
        _wire,
        _model,
        _api_key,
        _instruction,
        _classes,
        texts,
        _config,
        _max_retries,
        _examples,
        **_kwargs,
    ):
        attempted_sizes.append(len(texts))
        if len(texts) > 25:
            raise AnnotationContextLimitError("maximum context length exceeded")
        return list(texts), [None] * len(texts)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    texts = [str(index) for index in range(100)]
    outcome = await annotate_all(
        _run_all_request(batch_size=100),
        "key",
        texts,
    )

    assert outcome.labels == texts
    assert outcome.failed_rows == [False] * len(texts)
    assert outcome.failed_batch_count == 0
    assert sorted(attempted_sizes) == [25, 25, 25, 25, 50, 50, 100]


async def test_annotate_all_splits_batches_with_exhausted_invalid_responses(
    monkeypatch,
):
    attempted_sizes: list[int] = []

    async def fake_annotate_batch(
        _wire,
        _model,
        _api_key,
        _instruction,
        _classes,
        texts,
        _config,
        _max_retries,
        _examples,
        **_kwargs,
    ):
        attempted_sizes.append(len(texts))
        if len(texts) > 25:
            raise AnnotationResponseError("invalid batch response")
        return list(texts), [None] * len(texts)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    texts = [str(index) for index in range(100)]
    outcome = await annotate_all(
        _run_all_request(batch_size=100),
        "key",
        texts,
    )

    assert outcome.labels == texts
    assert outcome.failed_rows == [False] * len(texts)
    assert outcome.failed_batch_count == 0
    assert sorted(attempted_sizes) == [25, 25, 25, 25, 50, 50, 100]


async def test_annotate_all_fails_a_batch_whose_provider_stays_unavailable(
    monkeypatch,
):
    progress: list[tuple[int, int, int]] = []

    async def fake_annotate_batch(*args, **_kwargs):
        texts = args[5]
        if texts[0] == "20":
            raise AnnotationAiError(
                "provider unavailable",
                code="annotation_provider_unavailable",
                retryable=True,
            )
        return list(texts), [None] * len(texts)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    outcome = await annotate_all(
        _run_all_request(),
        "key",
        [str(index) for index in range(45)],
        progress_callback=lambda completed, total, failed: progress.append(
            (completed, total, failed)
        ),
    )

    # Its rows fail; the run keeps the others.
    assert outcome.failed_rows == [False] * 20 + [True] * 20 + [False] * 5
    assert outcome.labels[:20] == [str(index) for index in range(20)]
    assert outcome.failed_batch_count == 1
    assert outcome.failed_row_count == 20
    assert progress[-1] == (45, 45, 1)


async def test_annotate_all_stops_when_the_provider_never_answers(monkeypatch):
    async def fake_annotate_batch(*_args, **_kwargs):
        raise AnnotationAiError(
            "provider unavailable",
            code="annotation_provider_unavailable",
            retryable=True,
        )

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    # Fewer batches than the failure streak: still a failed run.
    with pytest.raises(AnnotationAiError):
        await annotate_all(_run_all_request(), "key", ["a", "b"])


async def test_annotate_all_stops_after_three_unanswered_batches_in_a_row(
    monkeypatch,
):
    answered: list[str] = []

    async def fake_annotate_batch(*args, **_kwargs):
        texts = args[5]
        if int(texts[0]) >= 3:
            raise AnnotationAiError(
                "provider unavailable",
                code="annotation_provider_unavailable",
                retryable=True,
            )
        answered.extend(texts)
        return list(texts), [None] * len(texts)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )
    request = _run_all_request(batch_size=1).model_copy(update={"max_concurrency": 1})

    with pytest.raises(AnnotationAiError):
        await annotate_all(request, "key", [str(index) for index in range(20)])

    assert answered == ["0", "1", "2"]


async def test_annotate_all_treats_provider_wide_failures_as_fatal(
    monkeypatch,
):
    progress: list[tuple[int, int, int]] = []

    async def fake_annotate_batch(
        _wire,
        _model,
        _api_key,
        _instruction,
        _classes,
        texts,
        _config,
        _max_retries,
        _examples,
        **_kwargs,
    ):
        if texts[0] == "20":
            raise AnnotationAiError(
                "bad key",
                code="annotation_provider_authentication_failed",
            )
        return list(texts), [None] * len(texts)

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    with pytest.raises(AnnotationAiError) as exc_info:
        await annotate_all(
            _run_all_request(),
            "key",
            [str(index) for index in range(45)],
            progress_callback=lambda completed, total, failed: progress.append(
                (completed, total, failed)
            ),
        )

    assert exc_info.value.code == "annotation_provider_authentication_failed"


@pytest.mark.parametrize(
    "failure_type",
    [AnnotationContextLimitError, AnnotationResponseError],
)
async def test_annotate_all_marks_only_irreducible_row_local_failures(
    monkeypatch,
    failure_type,
):
    async def fake_annotate_batch(
        _wire,
        _model,
        _api_key,
        _instruction,
        _classes,
        texts,
        _config,
        _max_retries,
        _examples,
        **_kwargs,
    ):
        if "bad" in texts:
            raise failure_type("private provider detail")
        return [None for _text in texts], [None for _text in texts]

    monkeypatch.setattr(
        "ldaca_wordflow.infrastructure.providers.annotation_ai._annotate_batch",
        fake_annotate_batch,
    )

    outcome = await annotate_all(
        _run_all_request(batch_size=3),
        "key",
        ["good", "bad", "also-good"],
    )

    assert outcome.labels == [None, None, None]
    assert outcome.failed_rows == [False, True, False]
    assert outcome.failed_batch_count == 1
    assert outcome.failed_row_count == 1


async def test_preview_page_with_every_label_kept_needs_no_provider_or_key(
    monkeypatch, tmp_path
):
    from ldaca_wordflow.models.analysis_results import AnnotationQueriedResult
    from ldaca_wordflow.services import analysis_results

    calls: list[list[str]] = []

    async def fake_annotate_preview(_request, _key, texts, _examples):
        calls.append(list(texts))
        return ["positive" for _ in texts], [None for _ in texts]

    class _Node:
        def __init__(self, frame):
            import polars as pl

            self.data = pl.LazyFrame(frame)

    monkeypatch.setattr(analysis_results, "annotate_preview", fake_annotate_preview)
    monkeypatch.setattr(
        analysis_results,
        "load_snapshot_node",
        lambda _dir, _node_id: _Node({"text": ["a", "b", "c", "d"], "annotation": [None] * 4}),
    )
    request = _source_request()

    async def no_key():
        raise AssertionError("the API key is not needed")

    query = analysis_results.AnnotationResultQuery(kind="annotation", page=1, page_size=4)
    payload, new, _new_notes = await analysis_results._query_annotation_snapshot(
        tmp_path, request, query, no_key, {0: "negative", 1: None, 2: "positive", 3: "x"}
    )
    assert calls == [] and new == {}
    result = AnnotationQueriedResult.model_validate(payload["result"])
    assert [item.label for item in result.labels] == [
        "negative",
        None,
        "positive",
        "x",
    ]

    async def key():
        return "key"

    payload, new, _new_notes = await analysis_results._query_annotation_snapshot(
        tmp_path, request, query, key, {1: "negative"}
    )
    assert calls == [["a", "c", "d"]]
    assert new == {0: "positive", 2: "positive", 3: "positive"}
