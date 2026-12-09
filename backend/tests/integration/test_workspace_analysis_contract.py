"""End-to-end contract for Workspace-owned Analysis lifecycle resources."""

from __future__ import annotations

import zipfile

import io

import json
import shutil
import time
from io import BytesIO
from pathlib import Path
from typing import cast

import polars as pl
from fastapi.testclient import TestClient

from ldaca_wordflow.main import create_app
from ldaca_wordflow.settings import Settings


def _wait_analysis(
    client: TestClient,
    workspace_id: str,
    analysis_id: str,
) -> dict[str, object]:
    deadline = time.monotonic() + 15
    while True:
        detail = client.get(f"/api/workspaces/{workspace_id}/analyses/{analysis_id}")
        assert detail.status_code == 200, detail.text
        payload = detail.json()
        if payload["state"] in {"succeeded", "failed", "cancelled"}:
            return payload
        assert time.monotonic() < deadline
        time.sleep(0.05)


def test_quotation_preview_page_is_native_arrow_ipc(
    tmp_path: Path, monkeypatch
) -> None:
    def fake_quotation_groups(input_df: pl.DataFrame, _source_column: str, _on_progress=None):
        return input_df.with_columns(
            pl.Series(
                "quotation",
                [
                    [
                        {
                            "speaker": "Alice",
                            "speaker_start_idx": 0,
                            "speaker_end_idx": 5,
                            "quote": "hello",
                            "quote_start_idx": 11,
                            "quote_end_idx": 16,
                            "verb": "said",
                            "verb_start_idx": 6,
                            "verb_end_idx": 10,
                            "quote_type": "direct",
                            "quote_token_count": 1,
                            "is_floating_quote": False,
                            "quote_row_idx": 0,
                        }
                    ]
                ],
            )
        )

    monkeypatch.setattr(
        "ldaca_wordflow.analysis.quotation_core.quotation_groups_via_quote_extractor",
        fake_quotation_groups,
    )
    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        upload = client.post(
            "/api/user-files/uploads",
            params={"path": "quotes.csv"},
            content=b'text,created_at\n"Alice said hello.",2020-10-16T22:02:13Z\n',
            headers={**unsafe, "Content-Type": "application/octet-stream"},
        )
        assert upload.status_code == 201
        workspace_id = client.post(
            "/api/workspaces", json={"name": "Quotation IPC"}, headers=unsafe
        ).json()["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        node = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "quotes.csv"},
            headers=unsafe,
        ).json()
        tab = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "quotation", "name": "Quotation"},
            headers=unsafe,
        ).json()
        created = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab['id']}/analyses",
            json={
                "execution_scope": "preview",
                "request": {
                    "kind": "quotation",
                    "node_id": node["id"],
                    "column": "text",
                    "engine": {"type": "local"},
                },
            },
            headers=unsafe,
        )
        assert created.status_code == 201, created.text
        analysis_id = created.json()["id"]
        assert _wait_analysis(client, workspace_id, analysis_id)["state"] == "succeeded"

        marker = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result"
        )
        assert marker.json() == {
            "kind": "quotation",
            "result": {"variant": "ready"},
        }
        page = client.post(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/quotation-preview/query",
            json={"page": 1, "page_size": 1, "sort_by": None, "descending": False},
            headers=unsafe,
        )
        assert page.status_code == 200, page.text
        assert page.headers["content-type"] == "application/vnd.apache.arrow.stream"
        assert page.headers["x-wordflow-has-next"] == "false"
        assert page.headers["x-wordflow-total-rows"] == "1"
        frame = pl.read_ipc_stream(BytesIO(page.content))
        assert frame.columns == ["text", "created_at", "quotation"]
        quotation_dtype = frame.schema["quotation"]
        assert isinstance(quotation_dtype, pl.List)
        quotation_struct = quotation_dtype.inner
        assert isinstance(quotation_struct, pl.Struct)
        fields = {field.name: field.dtype for field in quotation_struct.fields}
        assert fields["speaker_start_idx"] == pl.Int64
        assert fields["quote_start_idx"] == pl.Int64

        removed_json = client.post(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/query",
            json={"kind": "quotation", "page": 1, "page_size": 1},
            headers=unsafe,
        )
        assert removed_json.status_code == 422


def test_topic_modeling_schema_mismatch_keeps_tables_and_other_results_usable(
    tmp_path: Path,
) -> None:
    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        assert (
            client.post(
                "/api/user-files/uploads",
                params={"path": "quotes.csv"},
                content=b'text\n"Alice said hello."\n',
                headers={**unsafe, "Content-Type": "application/octet-stream"},
            ).status_code
            == 201
        )
        workspace_id = client.post(
            "/api/workspaces",
            json={"name": "Granular versions"},
            headers=unsafe,
        ).json()["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "quotes.csv"},
            headers=unsafe,
        ).json()["id"]
        quotation_tab_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "quotation", "name": "Quotation"},
            headers=unsafe,
        ).json()["id"]
        analysis_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{quotation_tab_id}/analyses",
            json={
                "execution_scope": "preview",
                "request": {
                    "kind": "quotation",
                    "node_id": node_id,
                    "column": "text",
                    "engine": {"type": "local"},
                },
            },
            headers=unsafe,
        ).json()["id"]
        assert _wait_analysis(client, workspace_id, analysis_id)["state"] == "succeeded"
        topic_tab_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "topic_modeling", "name": "Topics"},
            headers=unsafe,
        ).json()["id"]
        assert (
            client.delete(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 204
        )

        workspace_root = tmp_path / "workspaces" / workspace_id
        manifest = json.loads((workspace_root / "workspace.json").read_text())
        topic_reference = next(
            item for item in manifest["tabs"] if item["id"] == topic_tab_id
        )
        topic_path = workspace_root / topic_reference["record_path"]
        topic_envelope = json.loads(topic_path.read_text())
        topic_envelope["schema_version"] = 2
        topic_path.write_text(json.dumps(topic_envelope))

        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        tabs = client.get(f"/api/workspaces/{workspace_id}/tabs").json()
        incompatible = next(tab for tab in tabs if tab["id"] == topic_tab_id)
        assert incompatible["reason"] == "incompatible_schema"
        assert incompatible["analysis_kind"] == "topic_modeling"
        assert incompatible["stored_schema_version"] == 2
        assert incompatible["supported_schema_version"] == 1
        assert (
            next(tab for tab in tabs if tab["id"] == quotation_tab_id)["availability"]
            == "available"
        )

        table = client.post(
            f"/api/workspaces/{workspace_id}/sql",
            json={
                "mode": "query",
                "node_ids": [node_id],
                "sql": f'SELECT text FROM "{node_id}"',
                "page": 1,
                "page_size": 50,
            },
            headers=unsafe,
        )
        assert table.status_code == 200, table.text
        assert pl.read_ipc_stream(BytesIO(table.content)).to_dicts() == [
            {"text": "Alice said hello."}
        ]
        result = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result"
        )
        assert result.status_code == 200
        assert result.json() == {
            "kind": "quotation",
            "result": {"variant": "ready"},
        }


def test_sequential_analysis_is_owned_by_its_tab_and_workspace(tmp_path: Path) -> None:
    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        upload = client.post(
            "/api/user-files/uploads",
            params={"path": "timeline.csv"},
            content=b"time,value\n0,1\n1,2\n2,3\n",
            headers={**unsafe, "Content-Type": "application/octet-stream"},
        )
        assert upload.status_code == 201
        workspace = client.post(
            "/api/workspaces",
            json={"name": "Analysis contract"},
            headers=unsafe,
        ).json()
        workspace_id = workspace["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        node = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "timeline.csv"},
            headers=unsafe,
        ).json()
        tab = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "sequential", "name": "Timeline"},
            headers=unsafe,
        ).json()

        created = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab['id']}/analyses",
            json={
                "execution_scope": "run_all",
                "request": {
                    "kind": "sequential",
                    "node_id": node["id"],
                    "time_column": "time",
                    "column_type": "numeric",
                    "numeric_interval": 1,
                },
            },
            headers=unsafe,
        )
        assert created.status_code == 201, created.text
        analysis_id = created.json()["id"]
        assert created.json()["state"] == "queued"
        assert created.headers["location"] == (
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}"
        )

        detail_payload = _wait_analysis(client, workspace_id, analysis_id)
        assert detail_payload["state"] == "succeeded", detail_payload
        assert client.get(f"/api/workspaces/{workspace_id}/analyses").json()[
            "items"
        ] == [detail_payload]

        listing = client.get(f"/api/workspaces/{workspace_id}/analyses")
        assert listing.status_code == 200
        assert [item["id"] for item in listing.json()["items"]] == [analysis_id]

        result = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result"
        )
        assert result.status_code == 200, result.text
        result_payload = result.json()
        assert result_payload["kind"] == "sequential"
        assert result_payload["table"]["delivery"] == "complete"
        table_response = client.get(result_payload["table"]["url"])
        assert table_response.status_code == 200
        table = pl.read_ipc_stream(BytesIO(table_response.content))
        assert table.height > 0
        queried = client.post(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/query",
            json={"kind": "sequential", "page": 1, "page_size": 1},
            headers=unsafe,
        )
        assert queried.status_code == 422, queried.text

        cleared = client.delete(
            f"/api/workspaces/{workspace_id}/tabs/{tab['id']}/analyses",
            headers=unsafe,
        )
        assert cleared.status_code == 204
        assert cleared.content == b""
        assert (
            client.get(f"/api/workspaces/{workspace_id}/analyses").json()["items"]
            == []
        )


def test_analysis_artifacts_publish_under_the_analysis_directory(
    tmp_path: Path,
) -> None:
    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        assert (
            client.post(
                "/api/user-files/uploads",
                params={"path": "words.csv"},
                content=b"text\nhello world hello\nworld again\n",
                headers={**unsafe, "Content-Type": "application/octet-stream"},
            ).status_code
            == 201
        )
        workspace_id = client.post(
            "/api/workspaces",
            json={"name": "Artifact ownership"},
            headers=unsafe,
        ).json()["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "words.csv"},
            headers=unsafe,
        ).json()["id"]
        tab_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "token_frequency", "name": "Tokens"},
            headers=unsafe,
        ).json()["id"]
        created = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "run_all",
                "request": {
                    "kind": "token_frequency",
                    "node_ids": [node_id],
                    "node_columns": {node_id: "text"},
                    "node_tokenizer_models": {node_id: "native:plain_words_en"},
                },
            },
            headers=unsafe,
        )
        assert created.status_code == 201, created.text
        analysis_id = created.json()["id"]
        terminal = _wait_analysis(client, workspace_id, analysis_id)
        assert terminal["state"] == "succeeded", terminal

        analysis_dir = tmp_path / "workspaces" / workspace_id / "analyses" / analysis_id
        assert not (analysis_dir / ".execution").exists()
        assert any((analysis_dir / "artifacts").iterdir())

        workspace_payload = json.loads(
            (tmp_path / "workspaces" / workspace_id / "workspace.json").read_text()
        )
        reference = next(
            item for item in workspace_payload["analyses"] if item["id"] == analysis_id
        )
        record_text = (
            tmp_path / "workspaces" / workspace_id / reference["record_path"]
        ).read_text()
        assert str(tmp_path) not in record_text
        record = json.loads(record_text)
        assert record["payload"]["artifact_references"]

        result = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result"
        )
        assert result.status_code == 200, result.text
        payload = result.json()
        assert payload["kind"] == "token_frequency"
        assert "analysis_params" not in payload
        assert "stop_words" not in payload
        assert "token_limit" not in payload
        table_url = payload["tables"]["nodes"][0]["table"]["url"]
        assert table_url.startswith(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/"
        )
        download = client.get(table_url)
        assert download.status_code == 200
        assert pl.read_ipc_stream(BytesIO(download.content)).height > 0

        artifact_path = (
            analysis_dir / record["payload"]["artifact_references"][0]["relative_path"]
        )
        artifact_path.unlink()
        gone = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result"
        )
        assert gone.status_code == 410
        assert gone.json()["code"] == "artifact_gone"

        assert (
            client.delete(
                f"/api/workspaces/{workspace_id}/nodes/{node_id}",
                headers=unsafe,
            ).status_code
            == 204
        )
        # Deleting the Data Block closes the Tab that analysed it, with its
        # Analyses, rather than leaving them pointing at nothing (issue 320).
        tabs = client.get(f"/api/workspaces/{workspace_id}/tabs").json()
        assert tab_id not in [tab["id"] for tab in tabs]
        assert (
            client.get(
                f"/api/workspaces/{workspace_id}/analyses/{analysis_id}"
            ).status_code
            == 404
        )


def test_concordance_result_uses_the_completed_analysis_snapshot(
    tmp_path: Path,
) -> None:
    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        assert (
            client.post(
                "/api/user-files/uploads",
                params={"path": "documents.csv"},
                content=b"text\nhello first\nhello second\n",
                headers={**unsafe, "Content-Type": "application/octet-stream"},
            ).status_code
            == 201
        )
        workspace_id = client.post(
            "/api/workspaces",
            json={"name": "Stable concordance"},
            headers=unsafe,
        ).json()["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "documents.csv"},
            headers=unsafe,
        ).json()["id"]
        tab_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "concordance", "name": "Search"},
            headers=unsafe,
        ).json()["id"]
        created = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "preview",
                "request": {
                    "kind": "concordance",
                    "node_ids": [node_id],
                    "node_columns": {node_id: "text"},
                    "search_word": "hello",
                },
            },
            headers=unsafe,
        )
        assert created.status_code == 201, created.text
        analysis_id = created.json()["id"]
        assert _wait_analysis(client, workspace_id, analysis_id)["state"] == "succeeded"

        before = client.post(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/query",
            json={"kind": "concordance", "page": 1, "page_size": 50},
            headers=unsafe,
        )
        assert before.status_code == 200, before.text
        before_payload = before.json()
        assert "analysis_params" not in before_payload
        assert "combinable" not in before_payload
        assert before_payload["result"]["variant"] == "queried"
        assert before_payload["result"]["sources"][0]["node_id"] == node_id
        assert (
            before_payload["result"]["sources"][0]["result"]["pagination"][
                "result_count"
            ]
            == 2
        )

        edited = client.post(
            f"/api/workspaces/{workspace_id}/nodes/{node_id}/edits",
            json={
                "kind": "replace",
                "source_column": "text",
                "pattern": "hello",
                "replacement": "goodbye",
                "output_column": "text",
            },
            headers=unsafe,
        )
        assert edited.status_code == 200, edited.text
        assert (
            client.delete(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 204
        )
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )

        after = client.post(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/query",
            json={"kind": "concordance", "page": 1, "page_size": 50},
            headers=unsafe,
        )
        assert after.status_code == 200, after.text
        assert after.json() == before_payload

        shutil.rmtree(
            tmp_path
            / "workspaces"
            / workspace_id
            / "analyses"
            / analysis_id
            / "query-input"
        )
        stored = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result"
        )
        assert stored.status_code == 200, stored.text
        assert stored.json()["result"] == {"variant": "ready"}
        assert stored.json()["result"] == {"variant": "ready"}

        unavailable = client.post(
            f"/api/workspaces/{workspace_id}/analyses/{analysis_id}/result/query",
            json={"kind": "concordance", "page": 1, "page_size": 1},
            headers=unsafe,
        )
        assert unavailable.status_code == 410, unavailable.text
        assert unavailable.json()["code"] == "analysis_result_unavailable"


def test_concordance_run_all_group_stores_results_without_publishing_nodes(
    tmp_path: Path,
) -> None:
    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        assert (
            client.post(
                "/api/user-files/uploads",
                params={"path": "documents.csv"},
                content=b"text,source\nhello world,A\nhello again,B\n",
                headers={**unsafe, "Content-Type": "application/octet-stream"},
            ).status_code
            == 201
        )
        workspace_id = client.post(
            "/api/workspaces",
            json={"name": "Child Analysis"},
            headers=unsafe,
        ).json()["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        first_node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={
                "kind": "file",
                "file_path": "documents.csv",
                "name": "First source",
            },
            headers=unsafe,
        ).json()["id"]
        second_node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={
                "kind": "file",
                "file_path": "documents.csv",
                "name": "Second source",
            },
            headers=unsafe,
        ).json()["id"]
        tab_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "concordance", "name": "Search"},
            headers=unsafe,
        ).json()["id"]
        preview_request = {
            "kind": "concordance",
            "node_ids": [first_node_id, second_node_id],
            "node_columns": {
                first_node_id: "text",
                second_node_id: "text",
            },
            "search_word": "hello",
        }
        root = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "preview",
                "request": preview_request,
            },
            headers=unsafe,
        )
        assert root.status_code == 201, root.text
        root_id = root.json()["id"]
        assert _wait_analysis(client, workspace_id, root_id)["state"] == "succeeded"

        created = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "run_all",
                "request": {
                    "kind": "concordance_run_all",
                    "source": preview_request,
                },
                "supersedes_analysis_ids": [root_id],
            },
            headers=unsafe,
        )
        assert created.status_code == 201, created.text
        group = created.json()
        group_id = group["id"]
        assert group["parent_analysis_id"] is None
        assert created.headers["location"] == (
            f"/api/workspaces/{workspace_id}/analyses/{group_id}"
        )
        terminal = _wait_analysis(client, workspace_id, group_id)
        assert terminal["state"] == "succeeded", terminal
        assert terminal["output_node_ids"] == []
        forest = [
            item
            for item in client.get(f"/api/workspaces/{workspace_id}/analyses").json()[
                "items"
            ]
            if item["tab_id"] == tab_id
        ]
        assert len(forest) == 3
        children = [item for item in forest if item["execution_scope"] == "supporting"]
        assert len(children) == 2
        assert all(item["parent_analysis_id"] == group_id for item in children)

        root_result = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{group_id}/result"
        )
        assert root_result.status_code == 200, root_result.text
        assert root_result.json()["kind"] == "concordance_run_all"
        assert root_result.json()["result"]["variant"] == "group"
        assert sorted(
            source["analysis_id"] for source in root_result.json()["result"]["sources"]
        ) == sorted(child["id"] for child in children)

        for child in children:
            result = client.get(
                f"/api/workspaces/{workspace_id}/analyses/{child['id']}/result"
            )
            assert result.status_code == 200, result.text
            payload = result.json()
            assert payload["kind"] == "concordance_run_all"
            assert payload["result"]["variant"] == "source"
            source = payload["result"]["source"]
            assert source["document_column"] == "text"
            assert source["metadata_columns"] == ["source"]
            assert "CONC_matched_text" in source["analysis_columns"]
            assert source["table"]["delivery"] == "projected"
            page = client.get(
                source["table"]["matches"]["rows_url"],
                params={"page": 1, "page_size": 20},
            )
            assert page.status_code == 200, page.text
            density = client.get(source["table"]["density_url"])
            assert density.status_code == 200, density.text
            assert density.json()["document_count"] == 2
            assert density.json()["match_count"] == 2
            assert child["output_node_ids"] == []
            assert not (
                tmp_path
                / "workspaces"
                / workspace_id
                / "analyses"
                / child["id"]
                / "staged-output"
            ).exists()

        nodes = client.get(f"/api/workspaces/{workspace_id}/nodes")
        assert nodes.status_code == 200, nodes.text
        assert {node["id"] for node in nodes.json()} == {
            first_node_id,
            second_node_id,
        }
        invalid_creation = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "supporting",
                "parent_analysis_id": group_id,
                "request": {
                    "kind": "concordance_match_data_block_creation",
                    "sources": [
                        {
                            "source_node_id": first_node_id,
                            "selected_columns": ["text", "CONC_matched_text"],
                            "new_node_name": "Valid first output",
                        },
                        {
                            "source_node_id": second_node_id,
                            "selected_columns": ["text", "missing"],
                            "new_node_name": "Invalid second output",
                        },
                    ],
                },
            },
            headers=unsafe,
        )
        assert invalid_creation.status_code == 201, invalid_creation.text
        invalid_terminal = _wait_analysis(
            client,
            workspace_id,
            invalid_creation.json()["id"],
        )
        assert invalid_terminal["state"] == "failed"
        unchanged_nodes = client.get(f"/api/workspaces/{workspace_id}/nodes")
        assert {node["id"] for node in unchanged_nodes.json()} == {
            first_node_id,
            second_node_id,
        }

        # Download builds the table Add to Project would, as a file, without
        # creating a Data Block (issue 352).
        download_url = f"/api/workspaces/{workspace_id}/analyses/{group_id}/result/download"
        one_source = {
            "kind": "concordance_match_data_block_creation",
            "sources": [
                {
                    "source_node_id": first_node_id,
                    "selected_columns": ["text", "source", "CONC_matched_text"],
                    "new_node_name": "First matches",
                }
            ],
        }
        csv_download = client.post(
            download_url, json={"request": one_source, "format": "csv"}, headers=unsafe
        )
        assert csv_download.status_code == 200, csv_download.text
        assert csv_download.headers["content-type"].startswith("text/csv")
        assert 'filename="First_matches.csv"' in csv_download.headers["content-disposition"]
        lines = csv_download.content.decode("utf-8-sig").splitlines()
        assert lines[0] == "text,source,CONC_matched_text"
        assert len(lines) == 3
        both_sources = {
            **one_source,
            "sources": [
                *one_source["sources"],
                {
                    "source_node_id": second_node_id,
                    "selected_columns": ["text", "CONC_extraction"],
                    "new_node_name": "Second matches",
                },
            ],
        }
        zip_download = client.post(
            download_url, json={"request": both_sources, "format": "xlsx"}, headers=unsafe
        )
        assert zip_download.status_code == 200, zip_download.text
        with zipfile.ZipFile(io.BytesIO(zip_download.content)) as archive:
            assert archive.namelist() == ["First_matches.xlsx", "Second_matches.xlsx"]
        refused = client.post(
            download_url,
            json={
                "request": {
                    **one_source,
                    "sources": [
                        {**one_source["sources"][0], "selected_columns": ["text", "missing"]}
                    ],
                }
            },
            headers=unsafe,
        )
        assert refused.status_code == 400, refused.text
        # The document column is optional (issue 355), so a long document
        # need not break an Excel download; its positions go with it.
        without_document = client.post(
            download_url,
            json={
                "request": {
                    **one_source,
                    "sources": [
                        {
                            **one_source["sources"][0],
                            "selected_columns": ["source", "CONC_matched_text"],
                        }
                    ],
                },
                "format": "csv",
            },
            headers=unsafe,
        )
        assert without_document.status_code == 200, without_document.text
        assert (
            without_document.content.decode("utf-8-sig").splitlines()[0]
            == "source,CONC_matched_text"
        )
        positions_alone = client.post(
            download_url,
            json={
                "request": {
                    **one_source,
                    "sources": [
                        {
                            **one_source["sources"][0],
                            "selected_columns": ["CONC_matched_text", "CONC_start_idx"],
                        }
                    ],
                }
            },
            headers=unsafe,
        )
        assert positions_alone.status_code == 400, positions_alone.text
        assert "CONC_start_idx" in positions_alone.text
        assert {node["id"] for node in client.get(f"/api/workspaces/{workspace_id}/nodes").json()} == {
            first_node_id,
            second_node_id,
        }

        creation = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "supporting",
                "parent_analysis_id": group_id,
                "request": {
                    "kind": "concordance_match_data_block_creation",
                    "sources": [
                        {
                            "source_node_id": first_node_id,
                            "selected_columns": [
                                "text",
                                "source",
                                "CONC_matched_text",
                            ],
                            "new_node_name": "First matches",
                        },
                        {
                            "source_node_id": second_node_id,
                            "selected_columns": ["text", "CONC_extraction"],
                            "new_node_name": "Second matches",
                        },
                    ],
                },
            },
            headers=unsafe,
        )
        assert creation.status_code == 201, creation.text
        published = _wait_analysis(
            client,
            workspace_id,
            creation.json()["id"],
        )
        assert published["state"] == "succeeded", published
        output_node_ids = cast(list[str], published["output_node_ids"])
        assert len(output_node_ids) == 2
        published_nodes = [
            client.get(f"/api/workspaces/{workspace_id}/nodes/{node_id}").json()
            for node_id in output_node_ids
        ]
        assert [node["name"] for node in published_nodes] == [
            "First matches",
            "Second matches",
        ]
        # Add to Project without the document column (issue 355) publishes a
        # Data Block with no document column; it used to fail silently (issue 398).
        without_document_creation = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "supporting",
                "parent_analysis_id": group_id,
                "request": {
                    "kind": "concordance_match_data_block_creation",
                    "sources": [
                        {
                            "source_node_id": first_node_id,
                            "selected_columns": ["source", "CONC_matched_text"],
                            "new_node_name": "Matches without text",
                        }
                    ],
                },
            },
            headers=unsafe,
        )
        assert without_document_creation.status_code == 201, without_document_creation.text
        without_document_published = _wait_analysis(
            client, workspace_id, without_document_creation.json()["id"]
        )
        assert without_document_published["state"] == "succeeded", without_document_published
        (no_text_node_id,) = cast(list[str], without_document_published["output_node_ids"])
        no_text_node = client.get(f"/api/workspaces/{workspace_id}/nodes/{no_text_node_id}").json()
        assert no_text_node["name"] == "Matches without text"
        assert no_text_node.get("document") is None
        output_node_ids = [*output_node_ids, no_text_node_id]
        assert (
            client.delete(
                f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
                headers=unsafe,
            ).status_code
            == 204
        )
        for output_node_id in output_node_ids:
            assert (
                client.get(
                    f"/api/workspaces/{workspace_id}/nodes/{output_node_id}"
                ).status_code
                == 200
            )


def test_concordance_runs_again_on_a_data_block_made_from_its_result(
    tmp_path: Path,
) -> None:
    """Search, add the matches to the Project, and search that Data Block (issue 244)."""
    from ldaca_wordflow.analysis.generated_columns import (
        CONCORDANCE_DATA_BLOCK_CREATION_COLUMNS,
    )

    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        assert (
            client.post(
                "/api/user-files/uploads",
                params={"path": "speeches.csv"},
                content=(
                    b"text,speaker\n"
                    b"the housing crisis needs housing affordability,A\n"
                    b"an affordability crisis in rental housing,B\n"
                ),
                headers={**unsafe, "Content-Type": "application/octet-stream"},
            ).status_code
            == 201
        )
        workspace_id = client.post(
            "/api/workspaces", json={"name": "Loop"}, headers=unsafe
        ).json()["id"]
        assert (
            client.put(
                f"/api/workspaces/{workspace_id}/open", headers=unsafe
            ).status_code
            == 200
        )
        node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "speeches.csv", "name": "Speeches"},
            headers=unsafe,
        ).json()["id"]

        for word in ("crisis", "affordability", "housing"):
            tab_id = client.post(
                f"/api/workspaces/{workspace_id}/tabs",
                json={"kind": "concordance", "name": word},
                headers=unsafe,
            ).json()["id"]
            request = {
                "kind": "concordance",
                "node_ids": [node_id],
                "node_columns": {node_id: "text"},
                "search_word": word,
            }
            run = client.post(
                f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
                json={
                    "execution_scope": "run_all",
                    "request": {"kind": "concordance_run_all", "source": request},
                },
                headers=unsafe,
            )
            assert run.status_code == 201, run.text
            terminal = _wait_analysis(client, workspace_id, run.json()["id"])
            assert terminal["state"] == "succeeded", (word, terminal)

            added = client.post(
                f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
                json={
                    "execution_scope": "supporting",
                    "parent_analysis_id": run.json()["id"],
                    "request": {
                        "kind": "concordance_match_data_block_creation",
                        "sources": [
                            {
                                "source_node_id": node_id,
                                "selected_columns": [
                                    "text",
                                    "speaker",
                                    *CONCORDANCE_DATA_BLOCK_CREATION_COLUMNS,
                                ],
                                "new_node_name": f"{word} matches",
                            }
                        ],
                    },
                },
                headers=unsafe,
            )
            assert added.status_code == 201, added.text
            published = _wait_analysis(client, workspace_id, added.json()["id"])
            assert published["state"] == "succeeded", (word, published)
            node_id = cast(list[str], published["output_node_ids"])[0]
            info = client.get(f"/api/workspaces/{workspace_id}/nodes/{node_id}").json()
            # One set of Concordance columns, however many times it runs.
            assert info["shape"][1] == 2 + len(CONCORDANCE_DATA_BLOCK_CREATION_COLUMNS)


def test_concordance_on_a_stacked_extraction_keeps_its_text_as_conc_source(
    tmp_path: Path,
) -> None:
    """The #244 workflow: the text column is itself CONC_extraction (decided 2026-10-02).

    The Result calls the searched text CONC_source, offers no old Concordance
    column, and the Data Blocks made from it use CONC_source as their document.
    """
    from ldaca_wordflow.analysis.generated_columns import (
        CONCORDANCE_DATA_BLOCK_CREATION_COLUMNS,
    )

    settings = Settings(
        data_root=tmp_path,
        multi_user=False,
        session_cookie_secure=False,
        cors_allowed_origins=("http://testserver",),
        trusted_hosts=("testserver",),
    )
    with TestClient(
        create_app(settings, serve_frontend=False),
        base_url="http://testserver",
    ) as client:
        csrf = client.get("/api/session").json()["csrf_token"]
        unsafe = {"Origin": "http://testserver", "X-CSRF-Token": csrf}
        assert (
            client.post(
                "/api/user-files/uploads",
                params={"path": "stacked.csv"},
                content=(
                    b"CONC_extraction,speaker,CONC_l1\n"
                    b"the housing crisis needs affordability,A,old\n"
                    b"an affordability crisis in rental housing,B,old\n"
                ),
                headers={**unsafe, "Content-Type": "application/octet-stream"},
            ).status_code
            == 201
        )
        workspace_id = client.post(
            "/api/workspaces", json={"name": "Stacked"}, headers=unsafe
        ).json()["id"]
        client.put(f"/api/workspaces/{workspace_id}/open", headers=unsafe)
        node_id = client.post(
            f"/api/workspaces/{workspace_id}/nodes",
            json={"kind": "file", "file_path": "stacked.csv", "name": "Stacked"},
            headers=unsafe,
        ).json()["id"]
        tab_id = client.post(
            f"/api/workspaces/{workspace_id}/tabs",
            json={"kind": "concordance", "name": "affordability"},
            headers=unsafe,
        ).json()["id"]
        run = client.post(
            f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
            json={
                "execution_scope": "run_all",
                "request": {
                    "kind": "concordance_run_all",
                    "source": {
                        "kind": "concordance",
                        "node_ids": [node_id],
                        "node_columns": {node_id: "CONC_extraction"},
                        "search_word": "affordability",
                    },
                },
            },
            headers=unsafe,
        )
        assert run.status_code == 201, run.text
        assert (
            _wait_analysis(client, workspace_id, run.json()["id"])["state"]
            == "succeeded"
        )
        source = client.get(
            f"/api/workspaces/{workspace_id}/analyses/{run.json()['id']}/result"
        ).json()["result"]["sources"][0]
        assert source["document_column"] == "CONC_source"
        # The old CONC_l1 is replaced, so Add to Project does not offer it.
        assert source["metadata_columns"] == ["speaker"]

        for kind, selection in (
            (
                "concordance_match_data_block_creation",
                {
                    "selected_columns": [
                        "CONC_source",
                        "speaker",
                        *CONCORDANCE_DATA_BLOCK_CREATION_COLUMNS,
                    ],
                },
            ),
            (
                "concordance_document_data_block_creation",
                {"selected_metadata_columns": ["speaker"]},
            ),
        ):
            added = client.post(
                f"/api/workspaces/{workspace_id}/tabs/{tab_id}/analyses",
                json={
                    "execution_scope": "supporting",
                    "parent_analysis_id": run.json()["id"],
                    "request": {
                        "kind": kind,
                        "sources": [
                            {
                                "source_node_id": node_id,
                                "new_node_name": kind,
                                **selection,
                            }
                        ],
                    },
                },
                headers=unsafe,
            )
            assert added.status_code == 201, added.text
            published = _wait_analysis(client, workspace_id, added.json()["id"])
            assert published["state"] == "succeeded", (kind, published)
            output_id = cast(list[str], published["output_node_ids"])[0]
            info = client.get(
                f"/api/workspaces/{workspace_id}/nodes/{output_id}"
            ).json()
            assert info["document"] == "CONC_source", kind
            schema = client.get(
                f"/api/workspaces/{workspace_id}/nodes/{output_id}/schema"
            )
            assert schema.status_code == 200, schema.text
            # The schema arrives as Arrow IPC.
            names = pl.read_ipc_stream(BytesIO(schema.content)).columns
            assert names[0] == "CONC_source", names
            assert len(names) == len(set(names)), names
