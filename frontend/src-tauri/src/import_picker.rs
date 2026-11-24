//! macOS can select files and folders together, unlike the dialog plugin's two modes.
#[tauri::command]
pub(crate) async fn pick_import_sources(
    window: tauri::WebviewWindow,
) -> Result<Option<Vec<String>>, String> {
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        let parent = window.clone();
        window
            .run_on_main_thread(move || {
                let result = macos::show(&parent, send);
                if let Err(error) = result {
                    tracing::warn!("Could not open import picker: {error}");
                }
            })
            .map_err(|error| error.to_string())?;
        receive
            .await
            .map_err(|_| "Import picker closed unexpectedly".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("Mixed file and folder selection is unavailable on this platform".to_string())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseCancel, NSModalResponseOK, NSOpenPanel, NSWindow};
    use objc2_foundation::NSString;
    use std::cell::RefCell;
    use tokio::sync::oneshot;

    pub(super) fn show(
        window: &tauri::WebviewWindow,
        send: oneshot::Sender<Result<Option<Vec<String>>, String>>,
    ) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("Import picker requires the main thread")?;
        let native = window.ns_window().map_err(|error| error.to_string())?;
        // SAFETY: Tauri provides this window's live NSWindow; this closure runs on AppKit's main thread.
        let parent = unsafe { &*native.cast::<NSWindow>() };
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseFiles(true);
        panel.setCanChooseDirectories(true);
        panel.setAllowsMultipleSelection(true);
        panel.setCanCreateDirectories(false);
        panel.setPrompt(Some(&NSString::from_str("Select")));
        panel.setMessage(Some(&NSString::from_str(
            "Select data files or folders to import",
        )));
        let selected_panel = panel.clone();
        let send = RefCell::new(Some(send));
        let completion = block2::RcBlock::new(move |response| {
            let result = if response == NSModalResponseOK {
                selected_panel
                    .URLs()
                    .iter()
                    .map(|url| {
                        url.to_file_path()
                            .and_then(|path| path.into_os_string().into_string().ok())
                            .ok_or_else(|| "Selected path is not valid UTF-8".to_string())
                    })
                    .collect::<Result<Vec<_>, _>>()
                    .map(Some)
            } else if response == NSModalResponseCancel {
                Ok(None)
            } else {
                Err("Could not display the import picker".to_string())
            };
            selected_panel.orderOut(None);
            if let Some(send) = send.borrow_mut().take() {
                let _ = send.send(result);
            }
        });
        panel.beginSheetModalForWindow_completionHandler(parent, &completion);
        Ok(())
    }
}
