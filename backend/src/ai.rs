//! Host-owned provider configuration. Project files contain configuration IDs, never secrets.
mod apple;
mod credentials;
pub(crate) mod http;
pub mod inference;
use crate::{Error, error::Result};
use credentials::{OsSecrets, Secrets};
pub use http::ModelInfo;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    io::Write,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Provider {
    Openai,
    Openrouter,
    Anthropic,
    Google,
    Custom,
    Apple,
}
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CredentialMode {
    #[default]
    None,
    Session,
    Remembered,
    Browser,
    Window,
    Config,
}
#[derive(Clone, Debug, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Connection {
    pub id: Uuid,
    pub revision: Uuid,
    pub name: String,
    pub provider: Provider,
    pub endpoint: Option<String>,
    pub credential_mode: CredentialMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub annotation_concurrency: Option<usize>,
}
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct ConnectionInfo {
    #[serde(flatten)]
    #[schema(schema_with = flattened_schema)]
    pub connection: Connection,
    pub has_credential: bool,
    #[schema(required = true)]
    pub credential_error: Option<Error>,
    pub built_in: bool,
}
// Deliberately no Debug or Serialize: inbound keys must not enter logs or response bodies.
#[derive(Default, Deserialize, utoipa::ToSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum CredentialUpdate {
    #[default]
    Keep,
    Session {
        key: String,
    },
    Remember {
        key: String,
    },
    Browser,
    Window,
    Config {
        key: String,
    },
    Remove,
}
#[derive(Deserialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateConnection {
    pub name: String,
    pub provider: Provider,
    pub endpoint: Option<String>,
    #[serde(default)]
    pub credential: CredentialUpdate,
}
#[derive(Deserialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateConnection {
    pub name: String,
    #[serde(default)]
    pub credential: CredentialUpdate,
}
#[derive(Default)]
struct State {
    connections: Option<BTreeMap<Uuid, Connection>>,
    sessions: BTreeMap<Uuid, String>,
}
struct Unavailable;
impl Secrets for Unavailable {
    fn get(&self, _: &str) -> Result<Option<String>> {
        Err(Error::new(
            "credential_store_unavailable",
            "This host has not configured a credential store",
        ))
    }
    fn set(&self, id: &str, _: &str) -> Result<()> {
        self.get(id).map(|_| ())
    }
    fn remove(&self, id: &str) -> Result<()> {
        self.get(id).map(|_| ())
    }
}

/// Metadata sent by the hosted gateway over the private worker socket.
#[derive(Clone, Deserialize, Serialize)]
pub struct ManagedConnection {
    pub id: Uuid,
    pub name: String,
    pub endpoint: String,
    pub models: Vec<String>,
}

pub const MANAGED_CONNECTION_HEADER: &str = "x-wordflow-managed-connection";

type ModelCatalogues = BTreeMap<Uuid, (Uuid, Vec<http::ModelInfo>)>;

struct Host {
    path: Option<PathBuf>,
    secrets: Arc<dyn Secrets>,
    state: Arc<Mutex<State>>,
    models: Arc<tokio::sync::Mutex<ModelCatalogues>>,
    browser_owned: bool,
    request_key: Option<(Uuid, String)>,
    managed: Option<ManagedConnection>,
    client: reqwest::Client,
}
/// Clone once per project runtime. Hosts provide their own identity and safe configuration path.
/// Construction performs no I/O. All filesystem/keyring work runs on blocking worker threads.
#[derive(Clone)]
pub struct AiConfiguration(Arc<Host>);
impl AiConfiguration {
    pub fn router(&self) -> axum::Router {
        http::router::<Self>()
            .split_for_parts()
            .0
            .with_state(self.clone())
    }
    pub fn new(identity: &str, path: PathBuf) -> Self {
        Self(Arc::new(Host {
            path: Some(path),
            secrets: Arc::new(OsSecrets {
                namespace: format!("{identity}.ai.providers"),
            }),
            state: Arc::new(Mutex::new(State::default())),
            models: Arc::new(tokio::sync::Mutex::new(BTreeMap::new())),
            browser_owned: false,
            request_key: None,
            managed: None,
            client: reqwest::Client::new(),
        }))
    }
    /// Unconfigured runtimes can use explicitly session-only keys, but cannot remember credentials.
    pub fn session_only() -> Self {
        Self(Arc::new(Host {
            path: None,
            secrets: Arc::new(Unavailable),
            state: Arc::new(Mutex::new(State::default())),
            models: Arc::new(tokio::sync::Mutex::new(BTreeMap::new())),
            browser_owned: false,
            request_key: None,
            managed: None,
            client: reqwest::Client::new(),
        }))
    }
    /// Workers own account configuration. Window and legacy browser keys are request scoped.
    pub fn browser_owned(path: PathBuf) -> Self {
        let mut host = Self::session_only();
        if let Some(inner) = Arc::get_mut(&mut host.0) {
            inner.path = Some(path);
            inner.browser_owned = true;
        }
        host
    }
    pub(crate) fn for_request(&self, headers: &axum::http::HeaderMap) -> Result<Self> {
        let request_key = match (
            headers.get("x-wordflow-ai-provider"),
            headers.get("x-wordflow-ai-key"),
        ) {
            (None, None) => None,
            (Some(id), Some(key)) => {
                let id = id
                    .to_str()
                    .ok()
                    .and_then(|id| Uuid::parse_str(id).ok())
                    .ok_or_else(|| Error::invalid("Invalid provider identity"))?;
                let key = key
                    .to_str()
                    .map_err(|_| Error::invalid("Invalid API key"))?;
                validate_key(key)?;
                Some((id, key.to_owned()))
            }
            _ => {
                return Err(Error::invalid(
                    "A provider identity and key must be supplied together",
                ));
            }
        };
        let managed = if self.0.browser_owned {
            headers
                .get(MANAGED_CONNECTION_HEADER)
                .map(|value| {
                    let bytes = hex::decode(value.as_bytes())
                        .map_err(|_| Error::invalid("Invalid managed connection"))?;
                    let managed: ManagedConnection = serde_json::from_slice(&bytes)
                        .map_err(|_| Error::invalid("Invalid managed connection"))?;
                    if request_key.as_ref().map(|(id, _)| *id) != Some(managed.id) {
                        return Err(Error::invalid(
                            "Managed connection identity does not match its credential",
                        ));
                    }
                    validate_endpoint(Provider::Custom, Some(&managed.endpoint))?;
                    Ok(managed)
                })
                .transpose()?
        } else {
            None
        };
        Ok(Self(Arc::new(Host {
            path: self.0.path.clone(),
            secrets: self.0.secrets.clone(),
            state: self.0.state.clone(),
            models: self.0.models.clone(),
            browser_owned: self.0.browser_owned,
            request_key,
            managed,
            client: self.0.client.clone(),
        })))
    }
    async fn access<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Host, &mut State) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let host = self.0.clone();
        tokio::task::spawn_blocking(move || {
            // Serializes entry mutations and metadata persistence, including requests from other windows.
            let mut state = host
                .state
                .lock()
                .map_err(|_| Error::new("worker_failed", "Provider configuration lock poisoned"))?;
            if state.connections.is_none() {
                let rows: Vec<Connection> = match &host.path {
                    Some(path) => match std::fs::read(path) {
                        Ok(bytes) => serde_json::from_slice(&bytes)?,
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
                        Err(error) => return Err(error.into()),
                    },
                    None => Vec::new(),
                };
                let mut connections = BTreeMap::new();
                for row in rows {
                    if host.browser_owned
                        && !matches!(
                            row.credential_mode,
                            CredentialMode::None
                                | CredentialMode::Browser
                                | CredentialMode::Window
                                | CredentialMode::Config
                        )
                    {
                        return Err(Error::invalid("Unsupported worker credential mode"));
                    }
                    validate_name(&row.name)?;
                    validate_endpoint(row.provider, row.endpoint.as_deref())?;
                    if connections.insert(row.id, row).is_some() {
                        return Err(Error::invalid("Duplicate provider configuration ID"));
                    }
                }
                state.connections = Some(connections);
            }
            work(&host, &mut state)
        })
        .await?
    }
    pub async fn list(&self) -> Result<Vec<ConnectionInfo>> {
        self.access(|host, state| {
            let rows = connections(state)?
                .values()
                .map(|row| info(host, state, row.clone()))
                .collect::<Vec<_>>();
            #[cfg(target_os = "macos")]
            let rows = {
                let mut rows = rows;
                rows.insert(0, apple::info());
                rows
            };
            Ok(rows)
        })
        .await
    }
    pub async fn create(&self, request: CreateConnection) -> Result<ConnectionInfo> {
        self.access(move |host, state| {
            if request.provider == Provider::Apple {
                return Err(Error::invalid(
                    "Use the built-in Apple Foundation Models connection",
                ));
            }
            validate_name(&request.name)?;
            validate_endpoint(request.provider, request.endpoint.as_deref())?;
            let mut row = Connection {
                id: Uuid::new_v4(),
                revision: Uuid::new_v4(),
                name: request.name.trim().into(),
                provider: request.provider,
                endpoint: request.endpoint.map(|s| s.trim_end_matches('/').into()),
                credential_mode: CredentialMode::None,
                annotation_concurrency: None,
            };
            change_credential(host, state, &mut row, request.credential)?;
            let mut next = connections(state)?.clone();
            next.insert(row.id, row.clone());
            if let Err(error) = persist(host, &next) {
                state.sessions.remove(&row.id);
                let empty = Connection {
                    credential_mode: CredentialMode::None,
                    ..row.clone()
                };
                restore_credential(host, state, &empty, &row, None)?;
                return Err(error);
            }
            state.connections = Some(next);
            Ok(info(host, state, row))
        })
        .await
    }
    pub async fn update(&self, id: Uuid, request: UpdateConnection) -> Result<ConnectionInfo> {
        self.access(move |host, state| {
            validate_name(&request.name)?;
            let original = connection(state, id)?;
            let changing = !matches!(request.credential, CredentialUpdate::Keep);
            let previous = changing
                .then(|| credential(host, state, &original))
                .transpose()?;
            let mut row = original.clone();
            row.name = request.name.trim().into();
            row.revision = Uuid::new_v4();
            change_credential(host, state, &mut row, request.credential)?;
            let mut next = connections(state)?.clone();
            next.insert(id, row.clone());
            if let Err(error) = persist(host, &next) {
                if let Some(previous) = previous {
                    restore_credential(host, state, &original, &row, previous)?;
                }
                return Err(error);
            }
            state.connections = Some(next);
            Ok(info(host, state, row))
        })
        .await
    }
    pub(crate) async fn annotation_concurrency(
        &self,
        id: Uuid,
        concurrency: usize,
    ) -> Result<ConnectionInfo> {
        self.access(move |host, state| {
            let mut row = connection(state, id)?;
            if !(1..=32).contains(&concurrency) {
                return Err(Error::invalid("Choose concurrency 1–32"));
            }
            row.annotation_concurrency = Some(concurrency);
            let mut next = connections(state)?.clone();
            next.insert(id, row.clone());
            persist(host, &next)?;
            state.connections = Some(next);
            Ok(info(host, state, row))
        })
        .await
    }
    pub async fn remove(&self, id: Uuid) -> Result<()> {
        self.access(move |host, state| {
            let row = connection(state, id)?;
            let previous = credential(host, state, &row)?;
            if let Some(store) = persistent_store(row.credential_mode) {
                store.write(host, &id.to_string(), None)?;
            }
            let mut next = connections(state)?.clone();
            next.remove(&id);
            if let Err(error) = persist(host, &next) {
                restore_credential(host, state, &row, &row, previous)?;
                return Err(error);
            }
            state.connections = Some(next);
            state.sessions.remove(&id);
            Ok(())
        })
        .await
    }
    pub(crate) async fn portal_token(&self) -> Result<Option<String>> {
        self.access(|host, _| Ok(read_saved(host)?.remove("ldaca")))
            .await
    }

    pub(crate) async fn save_portal_token(&self, token: Option<String>) -> Result<()> {
        if let Some(token) = &token {
            validate_key(token)?;
        }
        self.access(move |host, _| write_saved(host, "ldaca", token.as_deref()))
            .await
    }

    pub(crate) async fn apply_inference_defaults(
        &self,
        input: &mut inference::Inference,
    ) -> Result<()> {
        if input.concurrency == 0 {
            let id = input.provider;
            input.concurrency = if id == apple::ID {
                1
            } else if self
                .0
                .managed
                .as_ref()
                .is_some_and(|managed| managed.id == id)
            {
                inference::capabilities(Provider::Custom, "").default_concurrency
            } else {
                self.access(move |_, state| {
                    let row = connection(state, id)?;
                    Ok(row.annotation_concurrency.unwrap_or_else(|| {
                        inference::capabilities(row.provider, "").default_concurrency
                    }))
                })
                .await?
            };
        }
        Ok(())
    }

    pub(crate) fn validate_managed_model(&self, id: Uuid, model: &str) -> Result<()> {
        if let Some(managed) = self.0.managed.as_ref().filter(|managed| managed.id == id)
            && !managed.models.is_empty()
            && !managed.models.iter().any(|allowed| allowed == model)
        {
            return Err(Error::invalid(
                "Choose a model offered by this managed AI connection",
            ));
        }
        Ok(())
    }

    pub(crate) async fn provider(&self, id: Uuid) -> Result<Provider> {
        if self
            .0
            .managed
            .as_ref()
            .is_some_and(|managed| managed.id == id)
        {
            return Ok(Provider::Custom);
        }
        if id == apple::ID {
            return Ok(Provider::Apple);
        }
        self.access(move |_host, state| Ok(connection(state, id)?.provider))
            .await
    }
    pub(crate) async fn resolve(&self, id: Uuid) -> Result<(Connection, Option<String>)> {
        if let Some(managed) = self.0.managed.as_ref().filter(|managed| managed.id == id) {
            return Ok((
                Connection {
                    id,
                    revision: id,
                    name: managed.name.clone(),
                    provider: Provider::Custom,
                    endpoint: Some(managed.endpoint.clone()),
                    credential_mode: CredentialMode::Window,
                    annotation_concurrency: None,
                },
                self.0.request_key.as_ref().map(|(_, key)| key.clone()),
            ));
        }
        if id == apple::ID {
            tokio::task::spawn_blocking(apple::availability).await??;
            return Ok((apple::connection(), None));
        }
        self.access(move |host, state| {
            let row = connection(state, id)?;
            let key = if matches!(
                row.credential_mode,
                CredentialMode::Browser | CredentialMode::Window
            ) {
                host.request_key
                    .as_ref()
                    .filter(|(provider, _)| *provider == id)
                    .map(|(_, key)| key.clone())
            } else {
                credential(host, state, &row)?
            };
            if row.provider != Provider::Custom && key.is_none() {
                return Err(Error::new(
                    "provider_credential_required",
                    "This provider connection needs an API key",
                ));
            }
            Ok((row, key))
        })
        .await
    }
}
pub fn clear_test_credentials() -> Result<()> {
    credentials::clear_test_credentials()
}
fn connections(state: &State) -> Result<&BTreeMap<Uuid, Connection>> {
    state
        .connections
        .as_ref()
        .ok_or_else(|| Error::new("worker_failed", "Provider configuration is not loaded"))
}
fn connection(state: &State, id: Uuid) -> Result<Connection> {
    connections(state)?.get(&id).cloned().ok_or_else(|| {
        Error::new(
            "provider_not_found",
            "The selected provider connection no longer exists",
        )
    })
}
fn credential(host: &Host, state: &State, row: &Connection) -> Result<Option<String>> {
    match row.credential_mode {
        CredentialMode::None | CredentialMode::Browser | CredentialMode::Window => Ok(None),
        CredentialMode::Config => Ok(read_saved(host)?.remove(&row.id.to_string())),
        CredentialMode::Session => Ok(state.sessions.get(&row.id).cloned()),
        CredentialMode::Remembered => host.secrets.get(&row.id.to_string()),
    }
}
fn info(host: &Host, state: &State, mut row: Connection) -> ConnectionInfo {
    let credential = credential(host, state, &row);
    row.annotation_concurrency
        .get_or_insert(inference::capabilities(row.provider, "").default_concurrency);
    ConnectionInfo {
        connection: row,
        has_credential: credential.as_ref().is_ok_and(Option::is_some),
        credential_error: credential.err(),
        built_in: false,
    }
}
fn validate_name(name: &str) -> Result<()> {
    if name.trim().is_empty() {
        return Err(Error::invalid("Enter a provider connection name"));
    }
    Ok(())
}
fn validate_endpoint(provider: Provider, endpoint: Option<&str>) -> Result<()> {
    if provider != Provider::Custom {
        if endpoint.is_some() {
            return Err(Error::invalid("Only Custom connections accept an endpoint"));
        }
        return Ok(());
    }
    let url =
        reqwest::Url::parse(endpoint.ok_or_else(|| Error::invalid("Enter a Custom API endpoint"))?)
            .map_err(|_| Error::invalid("Enter a valid Custom API endpoint"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(Error::invalid(
            "Custom endpoints must be HTTP(S) URLs without embedded credentials, query strings or fragments",
        ));
    }
    Ok(())
}
fn change_credential(
    host: &Host,
    state: &mut State,
    row: &mut Connection,
    update: CredentialUpdate,
) -> Result<()> {
    if host.browser_owned
        && matches!(
            update,
            CredentialUpdate::Session { .. } | CredentialUpdate::Remember { .. }
        )
    {
        return Err(Error::invalid(
            "This host stores provider keys in the authenticated browser only",
        ));
    }
    let (mode, key) = match update {
        CredentialUpdate::Keep => return Ok(()),
        CredentialUpdate::Browser if host.browser_owned => (CredentialMode::Browser, None),
        CredentialUpdate::Browser => {
            return Err(Error::invalid(
                "Browser credentials require multi-user mode",
            ));
        }
        CredentialUpdate::Window => (CredentialMode::Window, None),
        CredentialUpdate::Config { key } => (CredentialMode::Config, Some(key)),
        CredentialUpdate::Remember { key } => (CredentialMode::Remembered, Some(key)),
        CredentialUpdate::Session { key } => (CredentialMode::Session, Some(key)),
        CredentialUpdate::Remove => (CredentialMode::None, None),
    };
    if let Some(key) = &key {
        validate_key(key)?;
    }
    let id = row.id.to_string();
    let previous = persistent_store(row.credential_mode);
    let next = persistent_store(mode);
    if let Some(next) = next {
        next.write(host, &id, key.as_deref())?;
    }
    if previous != next
        && let Some(previous) = previous
        && let Err(error) = previous.write(host, &id, None)
    {
        if let Some(next) = next {
            next.write(host, &id, None)?;
        }
        return Err(error);
    }
    state.sessions.remove(&row.id);
    if mode == CredentialMode::Session
        && let Some(key) = key
    {
        state.sessions.insert(row.id, key);
    }
    row.credential_mode = mode;
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PersistentCredential {
    Os,
    Config,
}
fn persistent_store(mode: CredentialMode) -> Option<PersistentCredential> {
    match mode {
        CredentialMode::Remembered => Some(PersistentCredential::Os),
        CredentialMode::Config => Some(PersistentCredential::Config),
        _ => None,
    }
}
impl PersistentCredential {
    fn write(self, host: &Host, id: &str, value: Option<&str>) -> Result<()> {
        match (self, value) {
            (Self::Os, Some(key)) => host.secrets.set(id, key),
            (Self::Os, None) => host.secrets.remove(id),
            (Self::Config, value) => write_saved(host, id, value),
        }
    }
}

fn credential_path(host: &Host) -> Option<PathBuf> {
    host.path
        .as_ref()
        .map(|path| path.with_file_name("credentials.json"))
}
fn read_saved(host: &Host) -> Result<BTreeMap<String, String>> {
    let Some(path) = credential_path(host) else {
        return Ok(BTreeMap::new());
    };
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| Error::invalid("The saved credential configuration could not be read")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(error) => Err(error.into()),
    }
}

fn write_saved(host: &Host, id: &str, value: Option<&str>) -> Result<()> {
    let path =
        credential_path(host).ok_or_else(|| Error::invalid("This host cannot save credentials"))?;
    let mut next = read_saved(host)?;
    if let Some(value) = value {
        next.insert(id.to_owned(), value.to_owned());
    } else if next.remove(id).is_none() {
        return Ok(());
    }
    persist_json(&path, &next)
}

// Restore the previous secret if committing the nonsecret connection metadata fails.
fn restore_credential(
    host: &Host,
    state: &mut State,
    old: &Connection,
    new: &Connection,
    key: Option<String>,
) -> Result<()> {
    let id = old.id.to_string();
    let previous = persistent_store(old.credential_mode);
    let attempted = persistent_store(new.credential_mode);
    if let Some(previous) = previous {
        previous.write(host, &id, key.as_deref())?;
    }
    if previous != attempted
        && let Some(attempted) = attempted
    {
        attempted.write(host, &id, None)?;
    }
    state.sessions.remove(&old.id);
    if old.credential_mode == CredentialMode::Session
        && let Some(key) = key
    {
        state.sessions.insert(old.id, key);
    }
    Ok(())
}
fn validate_key(key: &str) -> Result<()> {
    if key.trim().is_empty() || key.len() > 8192 || key.contains(['\r', '\n', '\0']) {
        Err(Error::invalid("Enter a nonblank API key, or choose Remove"))
    } else {
        Ok(())
    }
}
fn persist(host: &Host, rows: &BTreeMap<Uuid, Connection>) -> Result<()> {
    if let Some(path) = &host.path {
        persist_json(path, &rows.values().collect::<Vec<_>>())?;
    }
    Ok(())
}

fn persist_json(path: &std::path::Path, value: &impl Serialize) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| Error::invalid("Configuration path has no parent"))?;
    std::fs::create_dir_all(parent)?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut temporary, value)?;
    temporary.flush()?;
    temporary.as_file().sync_all()?;
    temporary
        .persist(path)
        .map_err(|error| Error::from(error.error))?;
    Ok(())
}

fn flattened_schema() -> utoipa::openapi::RefOr<utoipa::openapi::Schema> {
    crate::openapi::flattened::<Connection>()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct MemorySecrets(Mutex<BTreeMap<String, String>>);
    impl Secrets for MemorySecrets {
        fn get(&self, id: &str) -> Result<Option<String>> {
            Ok(self.0.lock().unwrap().get(id).cloned())
        }
        fn set(&self, id: &str, value: &str) -> Result<()> {
            self.0.lock().unwrap().insert(id.into(), value.into());
            Ok(())
        }
        fn remove(&self, id: &str) -> Result<()> {
            self.0.lock().unwrap().remove(id);
            Ok(())
        }
    }
    fn configured(path: PathBuf) -> AiConfiguration {
        AiConfiguration(Arc::new(Host {
            path: Some(path),
            secrets: Arc::<MemorySecrets>::default(),
            state: Arc::new(Mutex::new(State::default())),
            models: Arc::new(tokio::sync::Mutex::new(BTreeMap::new())),
            browser_owned: false,
            request_key: None,
            managed: None,
            client: reqwest::Client::new(),
        }))
    }
    fn create(credential: CredentialUpdate) -> CreateConnection {
        CreateConnection {
            name: "Local research".into(),
            provider: Provider::Custom,
            endpoint: Some("http://127.0.0.1:8000/v1".into()),
            credential,
        }
    }
    #[tokio::test]
    async fn saved_credentials_reopen_only_for_their_owner_and_move_to_window() {
        let directory = tempfile::tempdir().unwrap();
        let a = directory.path().join("a/providers.json");
        let b = directory.path().join("b/providers.json");
        let host = AiConfiguration::browser_owned(a.clone());
        host.save_portal_token(Some("portal-test".into()))
            .await
            .unwrap();
        let row = host
            .create(create(CredentialUpdate::Config {
                key: "provider-test".into(),
            }))
            .await
            .unwrap();
        let id = row.connection.id;
        assert!(row.has_credential);
        assert!(
            !std::fs::read_to_string(&a)
                .unwrap()
                .contains("provider-test")
        );
        assert!(
            AiConfiguration::browser_owned(b)
                .portal_token()
                .await
                .unwrap()
                .is_none()
        );
        let reopened = AiConfiguration::browser_owned(a.clone());
        assert_eq!(
            reopened.portal_token().await.unwrap().as_deref(),
            Some("portal-test")
        );
        assert_eq!(
            reopened.resolve(id).await.unwrap().1.as_deref(),
            Some("provider-test")
        );
        reopened
            .update(
                id,
                UpdateConnection {
                    name: row.connection.name,
                    credential: CredentialUpdate::Window,
                },
            )
            .await
            .unwrap();
        assert!(reopened.resolve(id).await.unwrap().1.is_none());
        let headers = axum::http::HeaderMap::from_iter([
            (
                axum::http::HeaderName::from_static("x-wordflow-ai-provider"),
                id.to_string().parse().unwrap(),
            ),
            (
                axum::http::HeaderName::from_static("x-wordflow-ai-key"),
                "window-test".parse().unwrap(),
            ),
        ]);
        assert_eq!(
            reopened
                .for_request(&headers)
                .unwrap()
                .resolve(id)
                .await
                .unwrap()
                .1
                .as_deref(),
            Some("window-test")
        );
        assert!(
            !std::fs::read_to_string(a.with_file_name("credentials.json"))
                .unwrap()
                .contains("provider-test")
        );
    }

    #[tokio::test]
    async fn annotation_concurrency_is_per_connection_and_survives_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("providers.json");
        let host = configured(path.clone());
        let first = host
            .create(create(CredentialUpdate::Keep))
            .await
            .unwrap()
            .connection
            .id;
        let second = host
            .create(create(CredentialUpdate::Keep))
            .await
            .unwrap()
            .connection
            .id;
        host.annotation_concurrency(first, 32).await.unwrap();
        assert!(host.annotation_concurrency(second, 33).await.is_err());
        let reopened = configured(path);
        let rows = reopened.list().await.unwrap();
        assert_eq!(
            rows.iter()
                .find(|r| r.connection.id == first)
                .unwrap()
                .connection
                .annotation_concurrency,
            Some(32)
        );
        assert_eq!(
            rows.iter()
                .find(|r| r.connection.id == second)
                .unwrap()
                .connection
                .annotation_concurrency,
            Some(2)
        );
    }
    #[tokio::test]
    async fn browser_keys_are_request_scoped_and_never_enter_metadata_or_other_operations() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("providers.json");
        let host = AiConfiguration::browser_owned(path.clone());
        let row = host
            .create(CreateConnection {
                name: "Browser OpenAI".into(),
                provider: Provider::Openai,
                endpoint: None,
                credential: CredentialUpdate::Browser,
            })
            .await
            .unwrap();
        let id = row.connection.id;
        let mut headers = axum::http::HeaderMap::new();
        headers.insert("x-wordflow-ai-provider", id.to_string().parse().unwrap());
        headers.insert("x-wordflow-ai-key", "ephemeral-test-key".parse().unwrap());
        let scoped = host.for_request(&headers).unwrap();
        assert_eq!(
            scoped.resolve(id).await.unwrap().1.as_deref(),
            Some("ephemeral-test-key")
        );
        assert_eq!(
            host.resolve(id).await.unwrap_err().code,
            "provider_credential_required"
        );
        assert!(!host.list().await.unwrap()[0].has_credential);
        assert!(
            !std::fs::read_to_string(path)
                .unwrap()
                .contains("ephemeral-test-key")
        );
        assert!(
            host.create(create(CredentialUpdate::Remember {
                key: "never-store-me".into()
            }))
            .await
            .is_err()
        );
    }
    #[tokio::test]
    async fn capability_metadata_does_not_require_credentials() {
        let host = AiConfiguration::session_only();
        let row = host
            .create(CreateConnection {
                name: "OpenAI".into(),
                provider: Provider::Openai,
                endpoint: None,
                credential: CredentialUpdate::Keep,
            })
            .await
            .unwrap();
        assert_eq!(
            host.provider(row.connection.id).await.unwrap(),
            Provider::Openai
        );
        assert_eq!(
            host.resolve(row.connection.id).await.unwrap_err().code,
            "provider_credential_required"
        );
    }
    #[tokio::test]
    async fn session_secrets_are_shared_between_windows_but_never_persisted_or_returned() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("connections.json");
        let host = configured(path.clone());
        let window = host.clone();
        let row = host
            .create(create(CredentialUpdate::Session {
                key: "session-super-secret".into(),
            }))
            .await
            .unwrap();
        assert!(row.has_credential);
        assert!(
            !serde_json::to_string(&row)
                .unwrap()
                .contains("session-super-secret")
        );
        assert!(
            !std::fs::read_to_string(&path)
                .unwrap()
                .contains("session-super-secret")
        );
        assert_eq!(
            window
                .resolve(row.connection.id)
                .await
                .unwrap()
                .1
                .as_deref(),
            Some("session-super-secret")
        );
        let reopened = configured(path);
        assert!(!reopened.list().await.unwrap()[0].has_credential);
        host.remove(row.connection.id).await.unwrap();
        assert_eq!(
            window.resolve(row.connection.id).await.unwrap_err().code,
            "provider_not_found"
        );
    }
    #[tokio::test]
    async fn remembered_keys_use_store_and_updates_cannot_change_endpoint_or_provider() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("connections.json");
        let host = configured(path.clone());
        let row = host
            .create(create(CredentialUpdate::Remember {
                key: "remembered-super-secret".into(),
            }))
            .await
            .unwrap();
        assert!(
            !std::fs::read_to_string(path)
                .unwrap()
                .contains("remembered-super-secret")
        );
        assert_eq!(
            host.0
                .secrets
                .get(&row.connection.id.to_string())
                .unwrap()
                .as_deref(),
            Some("remembered-super-secret")
        );
        let changed = host
            .update(
                row.connection.id,
                UpdateConnection {
                    name: "Renamed".into(),
                    credential: CredentialUpdate::Keep,
                },
            )
            .await
            .unwrap();
        assert_ne!(changed.connection.revision, row.connection.revision);
        assert_eq!(changed.connection.endpoint, row.connection.endpoint);
        assert!(
            serde_json::from_value::<UpdateConnection>(
                serde_json::json!({"name":"Other", "endpoint":"https://example.org"})
            )
            .is_err()
        );
        host.update(
            row.connection.id,
            UpdateConnection {
                name: "Renamed".into(),
                credential: CredentialUpdate::Remove,
            },
        )
        .await
        .unwrap();
        assert!(
            host.0
                .secrets
                .get(&row.connection.id.to_string())
                .unwrap()
                .is_none()
        );
    }
    #[tokio::test]
    async fn unavailable_store_never_falls_back_to_plaintext_or_implicit_session() {
        let host = AiConfiguration::session_only();
        assert_eq!(
            host.create(create(CredentialUpdate::Remember {
                key: "secret".into()
            }))
            .await
            .unwrap_err()
            .code,
            "credential_store_unavailable"
        );
        assert!(host.list().await.unwrap().iter().all(|row| row.built_in));
        let row = host
            .create(create(CredentialUpdate::Session {
                key: "secret".into(),
            }))
            .await
            .unwrap();
        assert!(row.has_credential);
    }
    #[tokio::test]
    async fn failed_metadata_commit_restores_remembered_and_session_credentials() {
        for mode in [CredentialMode::Remembered, CredentialMode::Session] {
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("connections.json");
            let host = configured(path.clone());
            let row = host
                .create(create(if mode == CredentialMode::Remembered {
                    CredentialUpdate::Remember {
                        key: "previous-key".into(),
                    }
                } else {
                    CredentialUpdate::Session {
                        key: "previous-key".into(),
                    }
                }))
                .await
                .unwrap();
            std::fs::remove_file(&path).unwrap();
            std::fs::create_dir(&path).unwrap(); // Force the final atomic metadata rename to fail.
            assert!(
                host.update(
                    row.connection.id,
                    UpdateConnection {
                        name: "Changed".into(),
                        credential: CredentialUpdate::Remember {
                            key: "replacement-key".into()
                        }
                    }
                )
                .await
                .is_err()
            );
            let (current, key) = host.resolve(row.connection.id).await.unwrap();
            assert_eq!(current.name, row.connection.name);
            assert_eq!(current.credential_mode, mode);
            assert_eq!(key.as_deref(), Some("previous-key"));
            assert!(host.remove(row.connection.id).await.is_err());
            assert_eq!(
                host.resolve(row.connection.id).await.unwrap().1.as_deref(),
                Some("previous-key")
            );
        }
    }
    #[test]
    fn endpoint_validation_rejects_embedded_secrets_and_non_http_schemes() {
        for endpoint in [
            "file:///tmp/test",
            "http://user:secret@localhost/v1",
            "https://localhost/v1?key=secret",
            "https://localhost/#secret",
        ] {
            assert!(validate_endpoint(Provider::Custom, Some(endpoint)).is_err());
        }
        assert!(validate_endpoint(Provider::Custom, Some("http://localhost:1234/v1")).is_ok());
        assert!(validate_endpoint(Provider::Openai, Some("https://localhost")).is_err());
    }
}
