#![cfg(feature = "data")]
#![allow(clippy::unwrap_used)]
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use wordflow_rs::data::{Client, ClientOptions, Error};

#[derive(Clone, Default)]
struct Requests(
    Arc<Mutex<Vec<(String, String)>>>,
    Arc<tokio::sync::Notify>,
    Arc<tokio::sync::Notify>,
);

struct Server(tokio::task::JoinHandle<()>);
impl Drop for Server {
    fn drop(&mut self) {
        self.0.abort();
    }
}
async fn metadata(
    State(state): State<Requests>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Json<Value> {
    state.0.lock().unwrap().push((
        query["id"].clone(),
        headers
            .get("authorization")
            .map(|s| s.to_str().unwrap().into())
            .unwrap_or_default(),
    ));
    Json(json!({"@graph":[{"@id":"./","@type":"Dataset"}]}))
}
async fn search(Json(body): Json<Value>) -> Json<Value> {
    Json(
        json!({"hits":{"total":{"value":9},"hits":[{"_source":{"@id":"w","name":[{"@value":"Work"}]}}]},"aggregations":{"x":1},"request":body}),
    )
}
async fn file(
    State(state): State<Requests>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    match query.get("path").map(String::as_str) {
        Some("slow") => {
            state.1.notify_one();
            state.2.notified().await;
            "slow".into_response()
        }
        Some("missing") => StatusCode::NOT_FOUND.into_response(),
        _ => "Café".into_response(),
    }
}
async fn server() -> (String, Requests, Server) {
    let state = Requests::default();
    let app = Router::new()
        .route("/api/object/meta", get(metadata))
        .route("/api/search/index/items", post(search))
        .route("/api/stream", get(file))
        .route("/api/object", get(|| async { StatusCode::NOT_FOUND }))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/api", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (url, state, Server(handle))
}
#[tokio::test]
async fn credentials_are_bound_to_views_and_identifiers_are_encoded_once() {
    let (base, state, server) = server().await;
    let client = Client::new(
        None,
        ClientOptions {
            base_url: base,
            ..Default::default()
        },
    )
    .unwrap();
    let a = client.with_api_key(Some("a")).unwrap();
    let b = client.with_api_key(Some("b")).unwrap();
    let id = "arcp://name,thing/é?x=1&y=2";
    let (left, right) = tokio::join!(
        a.get_metadata(id, false, false),
        b.get_metadata(id, false, false)
    );
    left.unwrap();
    right.unwrap();
    let requests = state.0.lock().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests.contains(&(id.into(), "Bearer a".into())));
    assert!(requests.contains(&(id.into(), "Bearer b".into())));
    assert!(!format!("{a:?}").contains("Bearer"));
    drop(server);
}
#[tokio::test]
async fn search_keeps_raw_results_and_aggregations() {
    let (base, _, server) = server().await;
    let client = Client::new(
        None,
        ClientOptions {
            base_url: base,
            ..Default::default()
        },
    )
    .unwrap();
    let page = client.search("keyword", "Café", 2, 4).await.unwrap();
    assert_eq!(page.total, 9);
    assert_eq!(page.raw["aggregations"], json!({"x":1}));
    assert_eq!(page.raw["request"]["from"], 4);
    assert_eq!(page.items[0]["title"], "Work");
    assert!(client.get_object("absent").await.unwrap().is_none());
    drop(server);
}
#[tokio::test]
async fn downloads_have_no_application_byte_budget_and_explicit_timeouts_remain_available() {
    let (base, _, server) = server().await;
    let client = Client::new(
        None,
        ClientOptions {
            base_url: base,
            timeout: Some(Duration::from_millis(50)),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        client
            .download_texts("id", &["x".into(), "y".into()])
            .await
            .unwrap()
            .len(),
        2
    );
    assert!(matches!(
        client.download_texts("id", &["slow".into()]).await,
        Err(Error::Timeout)
    ));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file");
    assert!(client.download_file("id", "missing", &path).await.is_err());
    assert!(!path.exists());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    drop(server);
}
#[tokio::test]
async fn close_cancels_an_inflight_request() {
    let (base, state, server) = server().await;
    let client = Client::new(
        None,
        ClientOptions {
            base_url: base,
            ..Default::default()
        },
    )
    .unwrap();
    let paths = ["slow".into()];
    let operation = client.download_texts("id", &paths);
    let close = async {
        state.1.notified().await;
        client.close();
    };
    let (result, ()) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(operation, close)
    })
    .await
    .unwrap();
    assert!(matches!(result, Err(Error::Cancelled)));
    drop(server);
}

#[tokio::test]
async fn redirect_limits_cross_origin_headers_and_bad_responses() {
    let received: Arc<Mutex<Vec<Option<String>>>> = Default::default();
    let target = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let target_url = format!("http://{}", target.local_addr().unwrap());
    let observations = received.clone();
    let destination = Router::new().route(
        "/capture",
        get(move |headers: HeaderMap| {
            let observations = observations.clone();
            async move {
                observations.lock().unwrap().push(
                    headers
                        .get("authorization")
                        .map(|v| v.to_str().unwrap().into()),
                );
                Json(json!({}))
            }
        }),
    );
    let destination_task = Server(tokio::spawn(async move {
        axum::serve(target, destination).await.unwrap();
    }));
    let redirect_url = format!("{target_url}/capture");
    let app = Router::new()
        .route(
            "/api/configuration",
            get(move || {
                let url = redirect_url.clone();
                async move { (StatusCode::FOUND, [("location", url)], "") }
            }),
        )
        .route(
            "/api/version",
            get(|| async { (StatusCode::FOUND, [("location", "/api/version")], "") }),
        )
        .route("/api/object/meta", get(|| async { "invalid json" }))
        .route(
            "/api/authenticated",
            get(|| async { StatusCode::FORBIDDEN }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/api", listener.local_addr().unwrap());
    let task = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    let client = Client::new(
        Some("private-key"),
        ClientOptions {
            base_url: base,
            ..Default::default()
        },
    )
    .unwrap();
    client.configuration().await.unwrap();
    assert_eq!(*received.lock().unwrap(), vec![None]);
    assert!(matches!(
        client.version().await,
        Err(Error::InvalidResponse(_))
    ));
    assert!(matches!(
        client.get_metadata("x", false, false).await,
        Err(Error::InvalidResponse(_))
    ));
    assert!(matches!(
        client.authenticated().await,
        Err(Error::Http(403))
    ));
    drop(task);
    drop(destination_task);
}

#[tokio::test]
async fn catalogue_fetches_only_the_requested_page_of_five() {
    let offsets = Arc::new(Mutex::new(Vec::new()));
    let app = Router::new()
        .route("/api/object", get(|State(offsets): State<Arc<Mutex<Vec<usize>>>>,
            Query(query): Query<HashMap<String, String>>| async move {
            assert_eq!(query["limit"], "5");
            assert_eq!(query["memberOf"], "null");
            assert_eq!(query["conformsTo"], "https://w3id.org/ldac/profile#Collection");
            let offset: usize = query["offset"].parse().unwrap();
            offsets.lock().unwrap().push(offset);
            if offset == 15 { return StatusCode::GATEWAY_TIMEOUT.into_response(); }
            let data: Vec<_> = (offset..(offset + 5).min(1001))
                .map(|i| json!({"crateId":format!("collection-{i:02}"),"name":format!("Collection {i:02}")}))
                .collect();
            Json(json!({"total":1001,"data":data})).into_response()
        }))
        .with_state(offsets.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}/api", listener.local_addr().unwrap());
    let _server = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    let client = Client::new(
        None,
        ClientOptions {
            base_url,
            ..Default::default()
        },
    )
    .unwrap();
    let page = client.collection_page(0).await.unwrap();
    assert_eq!(*offsets.lock().unwrap(), [0]);
    assert_eq!(page.total, 1001);
    assert_eq!(page.items.len(), 5);
    assert_eq!(page.items[0]["id"], "collection-00");
    let page = client.collection_page(10).await.unwrap();
    assert_eq!(page.items.len(), 5);
    assert_eq!(page.items[0]["id"], "collection-10");
    assert!(matches!(
        client.collection_page(15).await,
        Err(Error::Http(504))
    ));
    assert_eq!(client.collection_page(0).await.unwrap().items.len(), 5);
    assert_eq!(client.collection_page(500).await.unwrap().items.len(), 5);
    assert_eq!(client.collection_page(1000).await.unwrap().items.len(), 1);
    assert_eq!(*offsets.lock().unwrap(), [0, 10, 15, 0, 500, 1000]);
}

#[tokio::test]
async fn catalogue_access_members_and_replacement_reports() {
    let app = Router::new()
        .route("/api/object", get(|| async {
            Json(json!({"total":2,"data":[
                {"crateId":"locked","name":"Z restricted","locked":true,"_access":{"group":["Researchers"],"hasAccess":false}},
                {"crateId":"open","name":"A public","locked":false}
            ]}))
        }))
        .route("/api/search/index/items", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["query"]["bool"]["filter"][1]["term"]["_root.@id.keyword"], "collection");
            assert_eq!(body["sort"], json!(["_doc"]));
            assert_eq!(body["_source"], json!(["@id", "_crateId"]));
            Json(json!({"hits":{"total":{"value":3},"hits":[
                {"_source":{"@id":"embedded-a","_crateId":[{"@value":"collection"}]}},
                {"_source":{"@id":"embedded-b","_crateId":[{"@value":"collection"}]}},
                {"_source":{"@id":"member-b","_crateId":[{"@value":"member-b"}]}}
            ]}}))
        }))
        .route("/api/stream", get(|| async { ([("content-type", "text/plain; charset=utf-8")], vec![b'a', 0xff, b'b']) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}/api", listener.local_addr().unwrap());
    let _server = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    let client = Client::new(
        None,
        ClientOptions {
            base_url,
            ..Default::default()
        },
    )
    .unwrap();
    let catalogue = client.collection_page(0).await.unwrap().items;
    assert_eq!(catalogue[0]["id"], "open");
    assert_eq!(catalogue[1]["importable"], false);
    assert_eq!(catalogue[1]["access"], json!(["Researchers"]));
    assert_eq!(
        client.member_crate_ids("collection").await.unwrap(),
        ["collection", "member-b"]
    );
    let paths = vec!["invalid.txt".into()];
    assert!(client.download_texts("collection", &paths).await.is_err());
    let result = client
        .download_texts_with_report("collection", &paths)
        .await
        .unwrap();
    assert_eq!(result.texts["invalid.txt"], "a�b");
    assert_eq!(result.replaced_paths, paths);
    assert_eq!(result.bytes, 3);
}

#[tokio::test]
async fn wordflow_import_requires_accessible_text_instead_of_metadata_fallback() {
    let (base, _, _server) = server().await;
    let client = Client::new(
        None,
        ClientOptions {
            base_url: base,
            ..Default::default()
        },
    )
    .unwrap();
    let krate = wordflow_rs::data::RoCrate::from_value(
        json!({"@graph":[{"@id":"./","@type":"Dataset","name":"No text"}]}),
    )
    .unwrap();
    assert!(matches!(
        client.wordflow_table("collection", &krate).await,
        Err(Error::InvalidInput(_))
    ));
}

#[tokio::test]
async fn configured_legacy_encoding_preserves_utf8_and_decodes_invalid_utf8_without_loss() {
    let app = Router::new().route(
        "/api/stream",
        get(|Query(query): Query<HashMap<String, String>>| async move {
            let bytes = if query["path"] == "legacy.txt" {
                vec![b'1', b'0', 0xa3, b' ', b'3', b'4', 0xb0]
            } else {
                "José’s text".as_bytes().to_vec()
            };
            ([("content-type", "text/plain; charset=UTF-8")], bytes)
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}/api", listener.local_addr().unwrap());
    let _server = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    let client = Client::new(
        None,
        ClientOptions {
            base_url,
            fallback_encoding: Some("windows-1252".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let paths = vec!["legacy.txt".into(), "utf8.txt".into()];
    let texts = client
        .download_texts_with_report("collection", &paths)
        .await
        .unwrap();
    assert_eq!(texts.texts["legacy.txt"], "10£ 34°");
    assert_eq!(texts.texts["utf8.txt"], "José’s text");
    assert!(texts.replaced_paths.is_empty());
}

#[tokio::test]
async fn accepts_metadata_and_documents_larger_than_the_former_default_caps() {
    let app = Router::new()
        .route("/api/object/meta", get(|| async {
            Json(json!({"@graph":[{"@id":"./","@type":"Dataset","description":"m".repeat(9*1024*1024)}]}))
        }))
        .route("/api/stream", get(|| async { "x".repeat(17*1024*1024) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = Client::new(
        None,
        ClientOptions {
            base_url: format!("http://{}/api", listener.local_addr().unwrap()),
            ..Default::default()
        },
    )
    .unwrap();
    let _server = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    assert!(client.options.timeout.is_none());
    let krate = client.get_crate("id", false, true).await.unwrap();
    assert_eq!(
        krate.entity("./").unwrap()["description"]
            .as_str()
            .unwrap()
            .len(),
        9 * 1024 * 1024
    );
    let texts = client
        .download_texts("id", &["large.txt".into()])
        .await
        .unwrap();
    assert_eq!(texts["large.txt"].len(), 17 * 1024 * 1024);
}

#[tokio::test]
async fn member_discovery_continues_beyond_ten_thousand_records() {
    let app=Router::new().route("/api/search/index/items",post(|Json(body):Json<Value>|async move {
        let from=body["from"].as_u64().unwrap();
        Json(json!({"hits":{"total":{"value":10001},"hits":(from..(from+100).min(10001)).map(|i|json!({"_source":{"@id":format!("member-{i}"),"_crateId":format!("crate-{i}")}})).collect::<Vec<_>>()}}))
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = Client::new(
        None,
        ClientOptions {
            base_url: format!("http://{}/api", listener.local_addr().unwrap()),
            ..Default::default()
        },
    )
    .unwrap();
    let _server = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    let ids = client.member_crate_ids("collection").await.unwrap();
    assert_eq!(ids.len(), 10001);
    assert_eq!(ids.last().unwrap(), "crate-10000");
}

#[tokio::test]
async fn download_progress_counts_partial_raw_bytes_and_completed_files() {
    use futures_util::StreamExt;
    use wordflow_rs::data::client::DownloadProgress;
    let app = Router::new().route(
        "/api/stream",
        get(|| async {
            let chunks = futures_util::stream::iter([vec![b'a', 0xff], vec![b'b']]).then(
                |chunk| async move {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                    Ok::<_, std::io::Error>(chunk)
                },
            );
            axum::body::Body::from_stream(chunks)
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}/api", listener.local_addr().unwrap());
    let _server = Server(tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    }));
    let client = Client::new(
        None,
        ClientOptions {
            base_url,
            ..Default::default()
        },
    )
    .unwrap();
    let events = Mutex::new(Vec::new());
    let on_progress = |progress| events.lock().unwrap().push(progress);
    let result = client
        .download_texts_with_progress(
            "collection",
            &["one.txt".into(), "two.txt".into()],
            &on_progress,
        )
        .await
        .unwrap();
    let events = events.into_inner().unwrap();
    assert_eq!(
        events.first(),
        Some(&DownloadProgress {
            total_files: 2,
            ..Default::default()
        })
    );
    assert_eq!(
        events.last(),
        Some(&DownloadProgress {
            downloaded_bytes: 6,
            completed_files: 2,
            total_files: 2
        })
    );
    assert!(events
        .iter()
        .any(|progress| progress.downloaded_bytes > 0 && progress.completed_files == 0));
    assert!(events
        .windows(2)
        .all(|pair| pair[0].downloaded_bytes <= pair[1].downloaded_bytes
            && pair[0].completed_files <= pair[1].completed_files));
    assert_eq!(result.bytes, 6);
    assert_eq!(result.texts["one.txt"], "a�b");
}

#[tokio::test]
async fn failed_or_cancelled_downloads_do_not_report_completed_files() {
    let (base_url, state, _server) = server().await;
    let client = Client::new(
        None,
        ClientOptions {
            base_url,
            ..Default::default()
        },
    )
    .unwrap();
    let events = Mutex::new(Vec::new());
    let report = |progress| events.lock().unwrap().push(progress);
    assert!(matches!(
        client
            .download_texts_with_progress("collection", &["missing".into()], &report)
            .await,
        Err(Error::Http(404))
    ));
    let paths = ["slow".into()];
    let pending = client.download_texts_with_progress("collection", &paths, &report);
    let cancel = async {
        state.1.notified().await;
        client.close();
    };
    let (result, ()) = tokio::join!(pending, cancel);
    assert!(matches!(result, Err(Error::Cancelled)));
    assert!(events
        .into_inner()
        .unwrap()
        .iter()
        .all(|event| event.completed_files == 0));
}
