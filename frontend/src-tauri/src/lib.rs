mod app_storage;
mod desktop_updater;
mod documents;
mod download;
#[cfg(feature = "e2e")]
mod e2e_profile;
mod events;
mod feedback;
#[cfg(target_os = "macos")]
mod macos_quit;
mod native_help;
mod import_picker;
mod recent_projects;
mod supervisor;

use std::io;

use tauri::menu::HELP_SUBMENU_ID;
use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::{Manager, WebviewWindow};

#[tauri::command]
fn get_backend_status(
    window: WebviewWindow,
) -> Result<supervisor::BackendStatus, wordflow_backend::Error> {
    Ok(documents::document(&window)?.backend.snapshot())
}

fn boxed_error(message: impl Into<String>) -> Box<dyn std::error::Error> {
    Box::new(io::Error::other(message.into()))
}

const CHECK_FOR_UPDATES_MENU_ID: &str = "check-for-updates";
const RELOAD_MENU_ID: &str = "reload-project-window";

fn install_application_menu(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let menu = Menu::default(app)?;
    let check_for_updates =
        MenuItemBuilder::with_id(CHECK_FOR_UPDATES_MENU_ID, "Check for Updates…")
            .enabled(desktop_updater::updates_available(app.config()))
            .build(app)?;
    let reload = MenuItemBuilder::with_id(RELOAD_MENU_ID, "Reload")
        .accelerator("CmdOrCtrl+R")
        .build(app)?;
    let window_menu = menu
        .get(WINDOW_SUBMENU_ID)
        .and_then(|item| item.as_submenu().cloned())
        .ok_or_else(|| boxed_error("Default Window menu not found"))?;
    window_menu.append(&reload)?;

    #[cfg(target_os = "macos")]
    {
        let application_menu = menu
            .items()?
            .into_iter()
            .next()
            .and_then(|item| item.as_submenu().cloned())
            .ok_or_else(|| boxed_error("Default macOS application menu not found"))?;
        application_menu.insert(&check_for_updates, 1)?;
    }
    let file_menu = match menu
        .items()?
        .into_iter()
        .filter_map(|item| item.as_submenu().cloned())
        .find(|item| item.text().ok().as_deref() == Some("File"))
    {
        Some(menu) => menu,
        None => {
            let file = Submenu::new(app, "File", true)?;
            menu.prepend(&file)?;
            file
        }
    };
    // Tauri's default close item also adds macOS Close All. Use the document coordinator only.
    for submenu in [&file_menu, &window_menu] {
        for item in submenu.items()? {
            if item
                .as_predefined_menuitem()
                .is_some_and(|item| item.text().ok().as_deref() == Some("Close Window"))
            {
                submenu.remove(&item)?;
            }
        }
    }
    let new = MenuItemBuilder::with_id("project-new", "New Project")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let open = MenuItemBuilder::with_id("project-open", "Open…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let save = MenuItemBuilder::with_id("project-save", "Save")
        .accelerator("CmdOrCtrl+S")
        .build(app)?;
    let save_as = MenuItemBuilder::with_id("project-save-as", "Save As…")
        .accelerator("CmdOrCtrl+Shift+S")
        .build(app)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let close = MenuItemBuilder::with_id("project-close", "Close Project")
        .accelerator("CmdOrCtrl+W")
        .build(app)?;
    file_menu.prepend_items(&[&new, &open, &save, &save_as, &close, &separator])?;

    #[cfg(not(target_os = "macos"))]
    {
        let help_menu = menu
            .get(HELP_SUBMENU_ID)
            .and_then(|item| item.as_submenu().cloned())
            .ok_or_else(|| boxed_error("Default Help menu not found"))?;
        let separator = PredefinedMenuItem::separator(app)?;
        help_menu.prepend_items(&[&check_for_updates, &separator])?;
    }

    app.set_menu(menu)?;
    let feedback = MenuItemBuilder::with_id("send-feedback", "Send feedback…").build(app)?;
    if let Some(help) = app
        .menu()
        .and_then(|menu| menu.get(HELP_SUBMENU_ID))
        .and_then(|item| item.as_submenu().cloned())
    {
        let home = MenuItemBuilder::with_id("wordflow-help", "Wordflow Help").build(app)?;
        help.prepend(&home)?;
        help.append(&feedback)?;
    }
    Ok(())
}

/// Assemble and run the desktop shell around the React app and local backend.
///
/// Called only by `main.rs`. Backend lifecycle, updates, and native downloads
/// live in focused modules; this function owns
/// Tauri wiring and the ordering between those domains.
pub fn run() {
    let context = tauri::generate_context!();
    if let Err(error) = app_storage::validate_identity(&context.config().identifier) {
        eprintln!("Cannot isolate application storage: {error}");
        std::process::exit(1);
    }
    #[cfg(all(feature = "e2e", target_os = "macos"))]
    if std::env::var_os("WORDFLOW_E2E_CLEANUP_STORE").is_some() {
        e2e_profile::remove_store_process(context);
        return;
    }
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .with_writer(std::io::stderr)
        .try_init();
    let builder = tauri::Builder::default()
        .manage(documents::Documents::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            documents::open_paths(
                app,
                documents::argument_paths(args, std::path::Path::new(&cwd)),
            );
        }));

    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio_webdriver::init())
        .plugin(tauri_plugin_wdio::init());

    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(desktop_updater::DesktopUpdaterState::default())
        .invoke_handler(tauri::generate_handler![
            get_backend_status,
            import_picker::pick_import_sources,
            native_help::take_pending_help,
            feedback::open_feedback,
            feedback::open_external_link,
            app_storage::get_preferences,
            app_storage::patch_preferences,
            app_storage::reset_preferences,
            app_storage::get_storage_locations,
            app_storage::open_storage_directory,
            desktop_updater::get_updater_snapshot,
            desktop_updater::check_for_updates,
            desktop_updater::download_update,
            desktop_updater::install_update,
            desktop_updater::dismiss_update,
            desktop_updater::open_update_link,
            desktop_updater::get_update_preferences,
            desktop_updater::set_automatic_update_checks,
            download::save_node_export,
            download::save_export,
            download::save_frequency_export,
            download::save_generated_export,
        ])
        .setup(|app| {
            tracing::info!("Initializing desktop shell");
            let directories = app_storage::directories(app.handle())?;
            directories.create()?;
            let provider_path = directories.config.join("ai-providers.json");
            app.manage(directories);
            app.manage(app_storage::PreferencesState::default());
            #[cfg(feature = "e2e")]
            app.manage(e2e_profile::Profile::new()?);
            app.manage(wordflow_backend::AiConfiguration::new(
                &app.config().identifier,
                provider_path,
            ));
            install_application_menu(app.handle())?;
            #[cfg(target_os = "macos")]
            macos_quit::install(app.handle())?;
            #[cfg(target_os = "macos")]
            native_help::install(app.handle())?;
            documents::open_paths(
                app.handle(),
                documents::argument_paths(std::env::args(), &std::env::current_dir()?),
            );
            documents::ensure_window(app.handle());
            app.on_menu_event(|app_handle, event| {
                documents::menu_action(app_handle, event.id().as_ref());
                if event.id() == "send-feedback" {
                    feedback::show_from_menu(app_handle.clone());
                }
                if event.id() == "wordflow-help" {
                    documents::show_help(app_handle, native_help::home());
                }
                if event.id() == CHECK_FOR_UPDATES_MENU_ID {
                    desktop_updater::show_manual_check(app_handle.clone());
                }
                if event.id() == RELOAD_MENU_ID {
                    if let Some(window) = documents::focused(app_handle) {
                        documents::reload(window);
                    }
                }
            });
            desktop_updater::schedule_automatic_check(app.handle().clone());
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                documents::webview_unloaded(webview.app_handle(), webview.label());
            }
        })
        .on_window_event(|window, event| {
            if window.label().starts_with("feedback-") {
                return;
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                documents::webview_unloaded(window.app_handle(), window.label());
            }
            if desktop_updater::handle_window_event(window, event) {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                }
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Some(view) = window.app_handle().get_webview_window(window.label()) {
                    if documents::request_close(&view) {
                        api.prevent_close();
                    }
                }
            }
        })
        .build(context);

    match app {
        Ok(app) => app.run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { ref urls } = event {
                documents::open_paths(
                    app_handle,
                    urls.iter().filter_map(|url| url.to_file_path().ok()),
                );
            }
            if let tauri::RunEvent::Ready = event {
                documents::ensure_window(app_handle);
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = event
            {
                documents::ensure_window(app_handle);
            }
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                #[cfg(target_os = "macos")]
                if code.is_none() {
                    api.prevent_exit();
                    return;
                }
                if documents::intercept_exit(app_handle, code.unwrap_or(0)) {
                    api.prevent_exit();
                }
            }
        }),
        Err(error) => eprintln!("Error while building Tauri application: {error}"),
    }
}
