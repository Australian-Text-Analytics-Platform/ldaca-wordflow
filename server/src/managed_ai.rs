//! Operator-owned configuration stays in the gateway. A worker receives only the
//! selected provider's credential on the authenticated operation that needs it.
use crate::{Result, workers::Gateway};
use axum::{
    Json,
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use std::{collections::BTreeMap, sync::Arc};
use uuid::{Uuid, uuid};
use wordflow_backend::{
    Error,
    ai::{
        Connection, ConnectionInfo, CredentialMode, MANAGED_CONNECTION_HEADER, ManagedConnection,
        ModelInfo, Provider,
    },
};

#[derive(Deserialize)]
struct Settings {
    #[serde(default)]
    providers: Vec<ProviderSettings>,
}

#[derive(Deserialize)]
struct ProviderSettings {
    slug: String,
    configuration_id: Option<Uuid>,
    name: String,
    base_url: String,
    api_key_env: String,
    #[serde(default)]
    models: Vec<String>,
    #[serde(default)]
    model_descriptions: BTreeMap<String, String>,
}

struct Entry {
    connection: ManagedConnection,
    metadata_header: HeaderValue,
    credential_env: String,
    models: Vec<ModelInfo>,
}

#[derive(Clone, Default)]
pub struct ManagedAi(Arc<Vec<Entry>>);

fn credential(variable: &str) -> Result<HeaderValue> {
    let key = std::env::var(variable)
        .ok()
        .filter(|key| !key.trim().is_empty() && key.len() <= 8192)
        .and_then(|key| HeaderValue::from_str(&key).ok())
        .filter(|value| value.to_str().is_ok())
        .map(|mut value| {
            value.set_sensitive(true);
            value
        });
    key.ok_or_else(|| {
        Error::invalid(format!(
            "Missing or invalid managed AI credential {variable}"
        ))
    })
}

impl ManagedAi {
    pub fn from_environment() -> Result<Self> {
        let Some(file) = std::env::var_os("SERVER_AI_PROVIDERS_FILE") else {
            return Ok(Self::default());
        };
        let contents = std::fs::read(&file).map_err(|error| {
            Error::invalid(format!(
                "Could not read managed AI providers file {}: {error}",
                std::path::Path::new(&file).display()
            ))
        })?;
        let settings: Settings = serde_yaml_ng::from_slice(&contents)
            .map_err(|_| Error::invalid("Invalid managed AI providers YAML"))?;
        let mut entries: Vec<Entry> = Vec::new();
        for provider in settings.providers {
            let valid_slug = !provider.slug.is_empty()
                && provider.slug.len() <= 40
                && provider
                    .slug
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-');
            let url = reqwest::Url::parse(&provider.base_url)
                .map_err(|_| Error::invalid("Managed AI providers need a valid HTTPS base URL"))?;
            if !valid_slug
                || provider.name.trim().is_empty()
                || url.scheme() != "https"
                || url.host_str().is_none()
                || !url.username().is_empty()
                || url.password().is_some()
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err(Error::invalid(
                    "Managed AI providers need a valid slug, name, and HTTPS base URL without credentials",
                ));
            }
            if provider.api_key_env.is_empty()
                || !provider
                    .api_key_env
                    .bytes()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
            {
                return Err(Error::invalid(
                    "Managed AI credentials must name an environment variable",
                ));
            }
            credential(&provider.api_key_env)?;
            let id = provider.configuration_id.unwrap_or_else(|| {
                Uuid::new_v5(
                    &uuid!("5f0b8a4e-2b9c-4f7e-9d61-0c3a2e8b7d15"),
                    provider.slug.as_bytes(),
                )
            });
            if entries.iter().any(|entry| entry.connection.id == id)
                || provider.models.iter().any(|model| model.trim().is_empty())
            {
                return Err(Error::invalid(
                    "Managed AI providers need unique identities and nonblank model names",
                ));
            }
            let connection = ManagedConnection {
                id,
                name: provider.name,
                endpoint: url.as_str().trim_end_matches('/').to_owned(),
                models: provider.models,
            };
            let metadata_header =
                HeaderValue::from_str(&hex::encode(serde_json::to_vec(&connection)?))
                    .map_err(|_| Error::invalid("Invalid managed AI connection metadata"))?;
            let models = connection
                .models
                .iter()
                .map(|id| ModelInfo {
                    id: id.clone(),
                    description: provider.model_descriptions.get(id).cloned(),
                })
                .collect();
            entries.push(Entry {
                connection,
                metadata_header,
                credential_env: provider.api_key_env,
                models,
            });
        }
        Ok(Self(Arc::new(entries)))
    }

    pub(crate) fn prepare_request(&self, request: &mut Request) -> Result<Option<Response>> {
        let requested = request.headers_mut().remove("x-wordflow-managed-provider");
        let path = request.uri().path();
        let provider_path = path
            .strip_prefix("/api/ai/providers/")
            .and_then(|path| path.split_once('/'));
        let (id, is_catalogue) = match (request.method(), provider_path) {
            (&Method::GET, Some((id, "models" | "model-catalogue" | "capabilities"))) => {
                (Uuid::parse_str(id).ok(), !path.ends_with("/capabilities"))
            }
            (&Method::POST, _) if is_annotation_inference(path) => (
                requested
                    .as_ref()
                    .and_then(|id| id.to_str().ok())
                    .and_then(|id| Uuid::parse_str(id).ok()),
                false,
            ),
            _ => return Ok(None),
        };
        let Some(entry) = self.0.iter().find(|entry| Some(entry.connection.id) == id) else {
            return Ok(None);
        };
        if is_catalogue && !entry.models.is_empty() {
            let body = if path.ends_with("/models") {
                Json(
                    entry
                        .models
                        .iter()
                        .map(|model| &model.id)
                        .collect::<Vec<_>>(),
                )
                .into_response()
            } else {
                Json(&entry.models).into_response()
            };
            return Ok(Some(
                ([(header::CACHE_CONTROL, "no-store")], body).into_response(),
            ));
        }
        let provider = HeaderValue::from_str(&entry.connection.id.to_string())
            .map_err(|_| Error::invalid("Invalid managed AI provider identity"))?;
        let headers = request.headers_mut();
        headers.insert(MANAGED_CONNECTION_HEADER, entry.metadata_header.clone());
        headers.insert("x-wordflow-ai-provider", provider);
        headers.insert("x-wordflow-ai-key", credential(&entry.credential_env)?);
        Ok(None)
    }
}

fn is_annotation_inference(path: &str) -> bool {
    let path = if let Some((project, path)) = path
        .strip_prefix("/project/")
        .and_then(|rest| rest.split_once('/'))
    {
        if Uuid::parse_str(project).is_err() {
            return false;
        }
        path
    } else {
        path.trim_start_matches('/')
    };
    path.strip_prefix("api/project/tabs/")
        .and_then(|rest| rest.split_once('/'))
        .is_some_and(|(tab, operation)| {
            Uuid::parse_str(tab).is_ok()
                && matches!(
                    operation,
                    "annotation" | "annotation/preview" | "annotation/code-designer"
                )
        })
}

#[utoipa::path(get, path = "/api/ai/managed-providers", operation_id = "managed_ai_list", responses((status = 200, body = Vec<ConnectionInfo>)))]
pub(crate) async fn list(
    State(gateway): State<Gateway>,
    headers: HeaderMap,
) -> Result<impl IntoResponse> {
    gateway.auth.authenticate(&headers).await?;
    let providers: Vec<_> = gateway
        .managed_ai
        .0
        .iter()
        .map(|entry| {
            let managed = &entry.connection;
            ConnectionInfo {
                connection: Connection {
                    id: managed.id,
                    revision: managed.id,
                    name: managed.name.clone(),
                    endpoint: Some(managed.endpoint.clone()),
                    provider: Provider::Custom,
                    credential_mode: CredentialMode::None,
                    annotation_concurrency: None,
                },
                has_credential: true,
                credential_error: None,
                built_in: true,
            }
        })
        .collect();
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(providers)))
}

pub fn contract() -> utoipa::openapi::OpenApi {
    #[derive(utoipa::OpenApi)]
    #[openapi(paths(list))]
    struct Contract;
    <Contract as utoipa::OpenApi>::openapi()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::{Body, to_bytes};

    #[tokio::test]
    async fn configured_catalogue_serves_models_without_forwarding_credentials() {
        let settings: Settings = serde_yaml_ng::from_str(
            r#"
providers:
  - slug: example
    name: Research LLM
    base_url: https://llm.example.edu/v1
    api_key_env: AN_UNUSED_TEST_CREDENTIAL
    models: [model-one]
    model_descriptions:
      model-one: Plain text description.
    send_user: email
    default_model: model-one
"#,
        )
        .unwrap();
        let provider = &settings.providers[0];
        let id = Uuid::new_v4();
        let managed = ManagedAi(Arc::new(vec![Entry {
            connection: ManagedConnection {
                id,
                name: provider.name.clone(),
                endpoint: provider.base_url.clone(),
                models: provider.models.clone(),
            },
            metadata_header: HeaderValue::from_static("unused"),
            credential_env: provider.api_key_env.clone(),
            models: vec![ModelInfo {
                id: provider.models[0].clone(),
                description: provider
                    .model_descriptions
                    .get(&provider.models[0])
                    .cloned(),
            }],
        }]));
        let mut request = Request::builder()
            .uri(format!("/api/ai/providers/{id}/model-catalogue"))
            .body(Body::empty())
            .unwrap();
        let response = managed.prepare_request(&mut request).unwrap().unwrap();
        assert!(!request.headers().contains_key("x-wordflow-ai-key"));
        let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
        let values: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(values[0]["description"], "Plain text description.");

        let mut unrelated = Request::builder()
            .method("POST")
            .uri("/api/server/project")
            .header("x-wordflow-managed-provider", id.to_string())
            .body(Body::empty())
            .unwrap();
        assert!(managed.prepare_request(&mut unrelated).unwrap().is_none());
        assert!(unrelated.headers().is_empty());
    }
}
