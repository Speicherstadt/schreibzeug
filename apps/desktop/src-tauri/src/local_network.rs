//! Die Startseite fragt selbst bei der eingetippten Adresse an, ob dort ein Server antwortet (src/main.ts
//! `reachable`). Liegt er im eigenen Netz oder auf diesem Computer, fragt Chromium vorher die Person, im Namen von
//! „http://tauri.localhost“ (https://wicg.github.io/local-network-access/). Solange sie nicht antwortet, und für
//! immer nach „Blockieren“, hieße es, dort antworte kein Server.

use cef::{
    CefString, ContentSettingTypes, ContentSettingValues, ImplBrowser, ImplBrowserHost,
    ImplRequestContext,
};
use tauri::WebviewWindow;

/// Woher die Startseite kommt (tauri `WebviewUrl::App` unter Linux).
const START_ORIGIN: &str = "http://tauri.localhost";

/// Erlaubt es der Startseite, auch nach einem früheren „Blockieren“. Nur ihr: Mit einer Vorgabe für alle
/// (`default_content_setting`) käme die Seite jedes verbundenen Servers ohne Frage ins eigene Netz.
pub fn allow_for_start_page(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        let context = webview
            .downcast_ref::<tauri_runtime_cef::Webview>()
            .and_then(|webview| webview.browser().host())
            .and_then(|host| host.request_context());
        let Some(context) = context else {
            return;
        };
        let start = CefString::from(START_ORIGIN);
        for setting in [
            ContentSettingTypes::LOCAL_NETWORK,
            ContentSettingTypes::LOOPBACK_NETWORK,
        ] {
            context.set_content_setting(
                Some(&start),
                Some(&start),
                setting,
                ContentSettingValues::ALLOW,
            );
        }
    })
}
