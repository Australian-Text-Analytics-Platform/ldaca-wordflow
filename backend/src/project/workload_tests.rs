//! Exercise production task routes with an offline ONI fixture.
use super::*;
use axum::{
    Json, Router,
    body::Body,
    extract::{Query, State},
    http::{HeaderMap, Request},
    routing::get,
};
use std::{collections::HashMap, time::Duration};
use tokio::{net::TcpListener, sync::Notify, time::timeout};
use tower::ServiceExt;

#[derive(Clone, Default)]
struct Portal {
    entered: Arc<Notify>,
    release: Arc<Notify>,
}
async fn metadata(
    State(portal): State<Portal>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Json<Value> {
    assert_eq!(headers["authorization"], "Bearer private-token");
    if query["id"] == "slow-metadata" {
        portal.entered.notify_one();
        portal.release.notified().await;
    }
    Json(
        serde_json::json!({"@graph":[{"@id":"./","@type":"Dataset"},{"@id":"text.txt","@type":"File","encodingFormat":"text/plain","name":"Example"}]}),
    )
}
async fn document(
    State(portal): State<Portal>,
    Query(query): Query<HashMap<String, String>>,
) -> &'static str {
    if query.get("id").is_some_and(|id| id.ends_with("download")) {
        portal.entered.notify_one();
        portal.release.notified().await;
    }
    "Café 猫"
}
#[tokio::test]
async fn ldaca_route_owns_download_conversion_and_commit_and_cancels_network_stages() {
    let project = ProjectRuntime::new(CancellationToken::new());
    project.create(None).await.unwrap();
    let portal = Portal::default();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = wordflow_rs::data::Client::new(
        None,
        wordflow_rs::data::ClientOptions {
            base_url: format!("http://{}/api", listener.local_addr().unwrap()),
            ..Default::default()
        },
    )
    .unwrap();
    *project.shared.portal.lock().unwrap() = Some(client);
    let routes = Router::new()
        .route("/api/object/meta", get(metadata))
        .route("/api/stream", get(document))
        .with_state(portal.clone());
    let shutdown = CancellationToken::new();
    let stopped = shutdown.clone();
    let server = tokio::spawn(async move {
        axum::serve(listener, routes)
            .with_graceful_shutdown(stopped.cancelled_owned())
            .await
            .unwrap();
    });
    let router = crate::api::router()
        .split_for_parts()
        .0
        .with_state(project.clone());
    for (index, identifier) in ["slow-metadata", "slow-download", "finish-download"]
        .into_iter()
        .enumerate()
    {
        let request = Request::post("/api/project/ldaca/import")
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({"identifier":identifier,"token":"private-token"}).to_string(),
            ))
            .unwrap();
        let caller = tokio::spawn(router.clone().oneshot(request));
        if identifier.starts_with("slow") {
            timeout(Duration::from_secs(5), portal.entered.notified())
                .await
                .unwrap();
            let snapshot = project.tasks();
            let task = snapshot
                .tasks
                .iter()
                .find(|t| !t.state.is_finished())
                .unwrap();
            assert!(
                task.progress
                    .as_ref()
                    .unwrap()
                    .message
                    .contains(if index == 0 {
                        "metadata"
                    } else {
                        "Downloading"
                    })
            );
            project.cancel_task(task.id).unwrap();
            let response = timeout(Duration::from_secs(5), caller)
                .await
                .unwrap()
                .unwrap()
                .unwrap();
            assert_eq!(response.status(), 400);
            assert_eq!(
                response.headers()["x-wordflow-task-id"],
                task.id.to_string()
            );
            assert_eq!(
                project
                    .tasks()
                    .tasks
                    .iter()
                    .find(|t| t.id == task.id)
                    .unwrap()
                    .state,
                crate::TaskState::Cancelled
            );
            portal.release.notify_one();
        } else {
            timeout(Duration::from_secs(5), portal.entered.notified())
                .await
                .unwrap();
            caller.abort();
            let close = project.begin_close().unwrap();
            assert!(close.has_work());
            assert!(project.operation().is_err());
            portal.release.notify_one();
            timeout(Duration::from_secs(5), async {
                while project.tasks().tasks.iter().any(|t| !t.state.is_finished()) {
                    tokio::task::yield_now().await;
                }
            })
            .await
            .unwrap();
            assert!(
                project
                    .tasks()
                    .tasks
                    .iter()
                    .any(|t| t.state == crate::TaskState::Succeeded)
            );
            drop(close);
            assert_eq!(project.graph().await.unwrap().nodes.len(), 1);
        }
        let snapshot = project.tasks();
        assert_eq!(snapshot.tasks.len(), index + 1);
        assert!(
            !serde_json::to_string(&snapshot)
                .unwrap()
                .contains("private-token")
        );
    }
    project.close().await.unwrap();
    shutdown.cancel();
    timeout(Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn ldaca_members_are_atomic_and_invalid_text_is_retained() {
    use axum::{http::StatusCode, response::IntoResponse, routing::post};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    let failing = Arc::new(AtomicBool::new(true));
    let downloads = Arc::new(AtomicUsize::new(0));
    let metadata_failure = failing.clone();
    let download_count = downloads.clone();
    let routes = Router::new()
        .route("/api/object/meta", get(move |Query(query): Query<HashMap<String, String>>| {
            let failing = metadata_failure.clone();
            async move {
                let id = &query["id"];
                if id == "b" && failing.load(Ordering::Relaxed) { return StatusCode::BAD_GATEWAY.into_response(); }
                if matches!(id.as_str(), "empty" | "restricted") {
                    return Json(serde_json::json!({"@graph":[{"@id":"./","@type":"Dataset","_access":{"hasAccess":id!="restricted"}}]})).into_response();
                }
                if id == "collection" {
                    return Json(serde_json::json!({"@graph":[{"@id":"./","@type":"RepositoryCollection","name":"Corpus"}]})).into_response();
                }
                Json(serde_json::json!({"@graph":[
                    {"@id":"./","@type":"Dataset"},
                    {"@id":id,"@type":"RepositoryObject","name":id,"speaker":{"@id":"person"}},
                    {"@id":"person","@type":"Speaker","name":"Pat"},
                    {"@id":"text.txt","@type":"File","encodingFormat":"text/plain","ldac:annotationOf":{"@id":id}}
                ]})).into_response()
            }
        }))
        .route("/api/search/index/items", post(|| async {
            Json(serde_json::json!({"hits":{"total":{"value":2},"hits":[{"_source":{"@id":"a"}},{"_source":{"@id":"b"}}]}}))
        }))
        .route("/api/stream", get(move |Query(query): Query<HashMap<String, String>>| {
            let downloads = download_count.clone();
            async move {
                downloads.fetch_add(1, Ordering::Relaxed);
                assert_eq!(query["path"], "text.txt");
                ([("content-type", "text/plain; charset=utf-8")], vec![b'x', 0xff])
            }
        }));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = wordflow_rs::data::Client::new(
        None,
        wordflow_rs::data::ClientOptions {
            base_url: format!("http://{}/api", listener.local_addr().unwrap()),
            ..Default::default()
        },
    )
    .unwrap();
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    let project = ProjectRuntime::new(CancellationToken::new());
    project.create(None).await.unwrap();
    *project.shared.portal.lock().unwrap() = Some(client);
    let router = crate::api::router()
        .split_for_parts()
        .0
        .with_state(project.clone());
    let request = || {
        Request::post("/api/project/ldaca/import")
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({"identifier":"collection"}).to_string(),
            ))
            .unwrap()
    };
    let failed = router.clone().oneshot(request()).await.unwrap();
    assert_eq!(failed.status(), 400);
    assert!(project.graph().await.unwrap().nodes.is_empty());
    failing.store(false, Ordering::Relaxed);
    let response = router.clone().oneshot(request()).await.unwrap();
    assert_eq!(response.status(), 200);
    let result: Value = serde_json::from_slice(
        &axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(result["table_names"], serde_json::json!(["Corpus"]));
    assert_eq!(
        result["replaced_paths"],
        serde_json::json!(["a: text.txt", "b: text.txt"])
    );
    let rows = project
        .with_project(|p| {
            Ok(p.conn
                .prepare(
                    "SELECT item_name, text, speaker_name FROM data.Corpus ORDER BY item_name",
                )?
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })?
                .collect::<duckdb::Result<Vec<_>>>()?)
        })
        .await
        .unwrap();
    assert_eq!(
        rows,
        [
            ("a".into(), "x�".into(), "Pat".into()),
            ("b".into(), "x�".into(), "Pat".into())
        ]
    );
    let before = downloads.load(Ordering::Relaxed);
    for (body, code) in [
        (
            serde_json::json!({"identifier":"collection","metadata_only":true}),
            None,
        ),
        (
            serde_json::json!({"identifier":"empty"}),
            Some("portal_no_text"),
        ),
        (
            serde_json::json!({"identifier":"restricted"}),
            Some("portal_access_denied"),
        ),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::post("/api/project/ldaca/import")
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), 400);
        if let Some(code) = code {
            let result: Value = serde_json::from_slice(
                &axum::body::to_bytes(response.into_body(), usize::MAX)
                    .await
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(result["error"]["code"], code);
        }
    }
    assert_eq!(downloads.load(Ordering::Relaxed), before);
    assert_eq!(project.graph().await.unwrap().nodes.len(), 1);
    project.close().await.unwrap();
    server.abort();
}

#[tokio::test]
async fn ldaca_browse_fetches_one_page_and_keeps_earlier_pages_independent() {
    let project = ProjectRuntime::new(CancellationToken::new());
    let offsets = Arc::new(std::sync::Mutex::new(Vec::new()));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    *project.shared.portal.lock().unwrap() = Some(
        wordflow_rs::data::Client::new(
            None,
            wordflow_rs::data::ClientOptions {
                base_url: format!("http://{}/api", listener.local_addr().unwrap()),
                ..Default::default()
            },
        )
        .unwrap(),
    );
    let routes = Router::new().route("/api/object", get(
        |State(offsets): State<Arc<std::sync::Mutex<Vec<u64>>>>,
         Query(query): Query<HashMap<String, String>>| async move {
            assert_eq!(query["limit"], "5");
            let offset: u64 = query["offset"].parse().unwrap();
            offsets.lock().unwrap().push(offset);
            if offset == 5 {
                return (axum::http::StatusCode::GATEWAY_TIMEOUT, Json(serde_json::json!({})));
            }
            (axum::http::StatusCode::OK, Json(serde_json::json!({"total":17,"data":
                (0..5).map(|i| serde_json::json!({"crateId":format!("collection-{i}"),"name":format!("Collection {i}")})).collect::<Vec<_>>()
            })))
        }
    )).with_state(offsets.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    let router = crate::api::router().split_for_parts().0.with_state(project);
    for (body, expected) in [
        (serde_json::json!({}), 200),
        (serde_json::json!({"offset":5}), 400),
        (serde_json::json!({"offset":0}), 200),
        (serde_json::json!({"offset":500}), 200),
    ] {
        let response = router
            .clone()
            .oneshot(
                Request::post("/api/project/ldaca/browse")
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), expected);
        let body: serde_json::Value = serde_json::from_slice(
            &axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap(),
        )
        .unwrap();
        if expected == 200 {
            assert_eq!(body["total"], 17);
            assert_eq!(body["items"].as_array().unwrap().len(), 5);
        }
    }
    assert_eq!(*offsets.lock().unwrap(), [0, 5, 0, 500]);
    server.abort();
}

#[tokio::test]
async fn ldaca_embedded_items_use_the_containing_crate_and_import_once_per_item() {
    use axum::routing::post;
    use std::sync::atomic::{AtomicUsize, Ordering};
    const ID: &str = "arcp://name,hdl10.25949~24769173.v1";
    let downloads = Arc::new(AtomicUsize::new(0));
    let count = downloads.clone();
    let routes = Router::new()
        .route("/api/object/meta", get(|Query(query): Query<HashMap<String, String>>| async move {
            assert_eq!(query["id"], ID);
            Json(serde_json::json!({"@graph":[
                {"@id":"ro-crate-metadata.json","@type":"CreativeWork","about":{"@id":ID}},
                {"@id":ID,"@type":"RepositoryCollection","name":"Embedded corpus"},
                {"@id":"item-a","@type":"RepositoryObject","name":"A","ldac:mainText":{"@id":"a.txt"},"ldac:indexableText":{"@id":"a-plain.txt"},"hasPart":[{"@id":"a.txt"},{"@id":"a-plain.txt"}]},
                {"@id":"item-b","@type":"RepositoryObject","name":"B","ldac:indexableText":{"@id":"b-plain.txt"}},
                {"@id":"a.txt","@type":"File","encodingFormat":"text/plain"},
                {"@id":"a-plain.txt","@type":"File","encodingFormat":"text/plain"},
                {"@id":"b-plain.txt","@type":"File","encodingFormat":"text/plain"}
            ]}))
        }))
        .route("/api/search/index/items", post(|| async {
            Json(serde_json::json!({"hits":{"total":{"value":2},"hits":[
                {"_source":{"@id":"item-a","_crateId":[{"@value":ID}]}},
                {"_source":{"@id":"item-b","_crateId":[{"@value":ID}]}}
            ]}}))
        }))
        .route("/api/stream", get(move |Query(query): Query<HashMap<String, String>>| {
            let count=count.clone();
            async move {
                assert_eq!(query["id"],ID);
                assert!(matches!(query["path"].as_str(),"a.txt"|"b-plain.txt"));
                count.fetch_add(1,Ordering::Relaxed);
                "exact source text"
            }
        }));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let project = ProjectRuntime::new(CancellationToken::new());
    project.create(None).await.unwrap();
    *project.shared.portal.lock().unwrap() = Some(
        wordflow_rs::data::Client::new(
            None,
            wordflow_rs::data::ClientOptions {
                base_url: format!("http://{}/api", listener.local_addr().unwrap()),
                ..Default::default()
            },
        )
        .unwrap(),
    );
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    let router = crate::api::router()
        .split_for_parts()
        .0
        .with_state(project.clone());
    let response = router
        .oneshot(
            Request::post("/api/project/ldaca/import")
                .header("content-type", "application/json")
                .body(Body::from(serde_json::json!({"identifier":ID}).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let result: Value = serde_json::from_slice(
        &axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(result["table_names"].as_array().unwrap().len(), 1);
    assert_eq!(downloads.load(Ordering::Relaxed), 2);
    let name = result["table_names"][0].as_str().unwrap().to_owned();
    project
        .with_project(move |p| {
            let count: i64 = p.conn.query_row(
                &format!("SELECT count(*) FROM data.{}", crate::query::quote(&name)),
                [],
                |row| row.get(0),
            )?;
            assert_eq!(count, 2);
            Ok(())
        })
        .await
        .unwrap();
    project.close().await.unwrap();
    server.abort();
}
