use tauri::{AppHandle, State};

use crate::douyu_checkin::DouyuCheckinState;
use crate::error::AppResult;
use crate::state::AppState;

#[tauri::command]
pub fn douyu_checkin_status(state: State<'_, AppState>) -> AppResult<DouyuCheckinState> {
    let conn = state.conn()?;
    state.douyu_checkin.load_state(&conn)
}

#[tauri::command]
pub fn douyu_checkin_set_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> AppResult<DouyuCheckinState> {
    let conn = state.conn()?;
    state.douyu_checkin.set_enabled(&conn, &app, enabled)
}
