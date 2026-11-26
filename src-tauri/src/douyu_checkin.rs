//! 斗鱼账号级自动签到。
//!
//! 偏好与最近一次结果按斗鱼账号标识分别保存在 `settings_kv`，因此同一台机器
//! 换号登录时不会继承上一个账号的勾选或“今日已签到”结论。调度只在应用运行
//! 期间进行，并按北京时间划分自然日。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, FixedOffset, TimeZone, Timelike, Utc};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

use crate::account::get_cookie;
use crate::db::schema::map_db_err;
use crate::error::{AppError, AppResult};
use crate::models::live::SiteId;
use crate::sites::douyu::{DailyCheckinOutcome, daily_checkin, daily_checkin_account_id};
use crate::state::AppState;

const STATE_KEY: &str = "douyu_checkin_accounts";
const UPDATED_EVENT: &str = "douyu-checkin-updated";
const MAX_DAILY_ATTEMPTS: u32 = 3;
const FIRST_RETRY_DELAY: Duration = Duration::from_secs(15 * 60);
const SECOND_RETRY_DELAY: Duration = Duration::from_secs(60 * 60);
const MIDNIGHT_SETTLE_DELAY: Duration = Duration::from_secs(5);
/// 睡眠/挂起恢复后尽快重新核对日期和到期重试；启用期间不做整夜休眠。
const MAX_ENABLED_WAIT: Duration = Duration::from_secs(5 * 60);

/// 前端设置页使用的签到摘要。日期按北京时间计算，Cookie 与上游原始响应
/// 都不会跨越 IPC 边界。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct DouyuCheckinState {
    pub enabled: bool,
    pub has_cookie: bool,
    pub last_success_date: Option<String>,
    pub last_attempt_date: Option<String>,
    pub last_status: Option<CheckinStatus>,
    pub last_message: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckinStatus {
    Success,
    Already,
    Failed,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct StoredAccountState {
    enabled: bool,
    last_success_date: Option<String>,
    last_attempt_date: Option<String>,
    last_status: Option<CheckinStatus>,
    last_message: Option<String>,
    attempt_count: u32,
    last_attempt_at_ms: Option<i64>,
    auth_rejected: bool,
}

struct AccountSnapshot {
    cookie: String,
    account_key: Option<String>,
    has_cookie: bool,
    stored: StoredAccountState,
}

/// 应用生命周期内的斗鱼签到协调器。
pub struct DouyuCheckinManager {
    wake: Notify,
    last_emitted: Mutex<Option<DouyuCheckinState>>,
}

impl Default for DouyuCheckinManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DouyuCheckinManager {
    pub fn new() -> Self {
        Self {
            wake: Notify::new(),
            last_emitted: Mutex::new(None),
        }
    }

    /// 在 `AppState` 已注册后启动后台调度。
    pub fn attach(self: &Arc<Self>, app: AppHandle) {
        let manager = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            scheduler_loop(app, manager).await;
        });
    }

    pub fn wake(&self) {
        self.wake.notify_one();
    }

    async fn wait(&self, duration: Duration) {
        tokio::select! {
            _ = tokio::time::sleep(duration) => {}
            _ = self.wake.notified() => {}
        }
    }

    pub fn load_state(&self, conn: &Connection) -> AppResult<DouyuCheckinState> {
        load_state_from_conn(conn)
    }

    pub fn set_enabled(
        &self,
        conn: &Connection,
        app: &AppHandle,
        enabled: bool,
    ) -> AppResult<DouyuCheckinState> {
        let state = set_enabled_state(conn, enabled)?;
        self.emit_if_changed(app, &state);
        self.wake();
        Ok(state)
    }

    /// 登录、退出或换号后刷新对外状态，并唤醒调度重新评估。
    pub fn account_changed(&self, conn: &Connection, app: &AppHandle, signed_in: bool) {
        if signed_in && let Err(error) = reset_auth_failure(conn) {
            tracing::warn!(code = %error.code, "reset douyu check-in auth failure");
        }
        if let Ok(state) = self.load_state(conn) {
            self.emit_if_changed(app, &state);
        }
        self.wake();
    }

    fn emit_if_changed(&self, app: &AppHandle, state: &DouyuCheckinState) {
        let Ok(mut last) = self.last_emitted.lock() else {
            return;
        };
        if last.as_ref() == Some(state) {
            return;
        }
        *last = Some(state.clone());
        drop(last);
        if let Err(error) = app.emit(UPDATED_EVENT, ()) {
            tracing::warn!(error = %error, "emit douyu check-in state");
        }
    }
}

enum SchedulerAction {
    Attempt,
    Wait(Duration),
}

async fn scheduler_loop(app: AppHandle, manager: Arc<DouyuCheckinManager>) {
    loop {
        let action = match next_action(&app) {
            Ok((state, action)) => {
                // 日期边界会改变 `last_status` 是否属于今天；即使本轮不发请求，
                // 也要让界面从昨天的失败状态恢复到“今天尚未签到”。
                manager.emit_if_changed(&app, &state);
                action
            }
            Err(error) => {
                tracing::warn!(code = %error.code, "read douyu check-in schedule");
                SchedulerAction::Wait(Duration::from_secs(5 * 60))
            }
        };
        match action {
            SchedulerAction::Attempt => {
                if attempt_once(&app, &manager).await {
                    // 结果已落库；重新读取状态后会得到重试或跨天的等待时间。
                    tokio::time::sleep(Duration::from_secs(1)).await;
                } else {
                    // 准备阶段失败时没有写入尝试次数，必须主动退避，避免忙循环。
                    manager.wait(Duration::from_secs(5 * 60)).await;
                }
            }
            SchedulerAction::Wait(duration) => manager.wait(duration).await,
        }
    }
}

fn next_action(app: &AppHandle) -> AppResult<(DouyuCheckinState, SchedulerAction)> {
    let state = app.state::<AppState>();
    let conn = state.conn()?;
    let snapshot = load_account_snapshot(&conn)?;
    let now_ms = Utc::now().timestamp_millis();
    let state = state_from_snapshot(&snapshot, &beijing_date(now_ms));
    let action = plan_action(now_ms, &snapshot, snapshot.stored.enabled);
    Ok((state, action))
}

fn plan_action(now_ms: i64, snapshot: &AccountSnapshot, enabled: bool) -> SchedulerAction {
    if !enabled
        || !snapshot.has_cookie
        || snapshot.account_key.is_none()
        || snapshot.stored.auth_rejected
    {
        return SchedulerAction::Wait(wait_until_next_beijing_midnight(now_ms));
    }
    if let Some(settle) = midnight_settle_remaining(now_ms) {
        return SchedulerAction::Wait(settle);
    }

    let next_midnight = wait_until_next_beijing_midnight(now_ms);
    let today = beijing_date(now_ms);
    if snapshot.stored.last_success_date.as_deref() == Some(today.as_str()) {
        return SchedulerAction::Wait(next_midnight.min(MAX_ENABLED_WAIT));
    }

    let attempt_count = if snapshot.stored.last_attempt_date.as_deref() == Some(today.as_str()) {
        snapshot.stored.attempt_count
    } else {
        0
    };
    if attempt_count >= MAX_DAILY_ATTEMPTS {
        return SchedulerAction::Wait(next_midnight.min(MAX_ENABLED_WAIT));
    }
    if attempt_count == 0 {
        return SchedulerAction::Attempt;
    }

    let delay = retry_delay(attempt_count);
    let Some(last_attempt_at_ms) = snapshot.stored.last_attempt_at_ms else {
        return SchedulerAction::Attempt;
    };
    let due_at_ms = last_attempt_at_ms.saturating_add(delay.as_millis() as i64);
    if due_at_ms <= now_ms {
        SchedulerAction::Attempt
    } else {
        SchedulerAction::Wait(
            Duration::from_millis((due_at_ms - now_ms) as u64)
                .min(next_midnight)
                .min(MAX_ENABLED_WAIT),
        )
    }
}

fn retry_delay(attempt_count: u32) -> Duration {
    if attempt_count <= 1 {
        FIRST_RETRY_DELAY
    } else {
        SECOND_RETRY_DELAY
    }
}

/// 返回 `true` 表示本次调度已经得到可持久化的结论，或已不再需要签到；
/// 返回 `false` 表示在发出请求前/落库时失败，调用方应退避后重试。
async fn attempt_once(app: &AppHandle, manager: &Arc<DouyuCheckinManager>) -> bool {
    let (cookie, route, account_key, attempt_date, attempt_started_ms) = {
        let state = app.state::<AppState>();
        let conn = match state.conn() {
            Ok(conn) => conn,
            Err(_) => return false,
        };
        let snapshot = match load_account_snapshot(&conn) {
            Ok(snapshot) => snapshot,
            Err(_) => return false,
        };
        // 调度计算与真正发请求之间可能有设置或账号变化，发请求前重查。
        if !matches!(
            plan_action(
                Utc::now().timestamp_millis(),
                &snapshot,
                snapshot.stored.enabled
            ),
            SchedulerAction::Attempt
        ) {
            return true;
        }
        let Some(account_key) = snapshot.account_key else {
            return true;
        };
        let route = match crate::settings::get(&conn) {
            Ok(settings) => settings.proxy_route(),
            Err(_) => return false,
        };
        let attempt_started_ms = Utc::now().timestamp_millis();
        let attempt_date = beijing_date(attempt_started_ms);
        (
            snapshot.cookie,
            route,
            account_key,
            attempt_date,
            attempt_started_ms,
        )
    };

    let result = daily_checkin(&cookie, &route).await;

    let state = app.state::<AppState>();
    let conn = match state.conn() {
        Ok(conn) => conn,
        Err(_) => return false,
    };
    // 登录、退出或重新授权可能发生在网络请求期间。旧 Cookie 的结果不能覆盖
    // 同一 UID 的新会话，更不能用旧凭据的失败覆盖刚恢复的完整 Cookie。
    let current_cookie = match get_cookie(&conn, &SiteId::Douyu) {
        Ok(cookie) => cookie.unwrap_or_default(),
        Err(_) => return false,
    };
    if current_cookie.trim() != cookie.trim() {
        if let Ok(state) = manager.load_state(&conn) {
            manager.emit_if_changed(app, &state);
        }
        return true;
    }

    let saved = if let Err(error) = record_result(
        &conn,
        &account_key,
        attempt_date,
        attempt_started_ms,
        result,
    ) {
        tracing::warn!(code = %error.code, "save douyu check-in result");
        false
    } else {
        true
    };
    let _ = manager.load_state(&conn).map(|state| {
        manager.emit_if_changed(app, &state);
    });
    saved
}

fn record_result(
    conn: &Connection,
    account_key: &str,
    attempt_date: String,
    now_ms: i64,
    result: AppResult<DailyCheckinOutcome>,
) -> AppResult<()> {
    let mut accounts = load_accounts(conn)?;
    let stored = accounts.entry(account_key.to_owned()).or_default();
    let previous_attempts = if stored.last_attempt_date.as_deref() == Some(attempt_date.as_str()) {
        stored.attempt_count
    } else {
        0
    };
    stored.last_attempt_date = Some(attempt_date);
    stored.last_attempt_at_ms = Some(now_ms);
    stored.auth_rejected = result
        .as_ref()
        .is_err_and(|error| error.code == "douyu_checkin_auth_required");

    match result {
        Ok(DailyCheckinOutcome::Checked) => {
            stored.last_success_date = stored.last_attempt_date.clone();
            stored.last_status = Some(CheckinStatus::Success);
            stored.last_message = Some("签到成功".into());
            stored.attempt_count = 0;
        }
        Ok(DailyCheckinOutcome::AlreadyChecked) => {
            stored.last_success_date = stored.last_attempt_date.clone();
            stored.last_status = Some(CheckinStatus::Already);
            stored.last_message = Some("今日已签到".into());
            stored.attempt_count = 0;
        }
        Err(error) => {
            stored.attempt_count = if error.retryable {
                previous_attempts.saturating_add(1).min(MAX_DAILY_ATTEMPTS)
            } else {
                MAX_DAILY_ATTEMPTS
            };
            let will_retry = error.retryable && stored.attempt_count < MAX_DAILY_ATTEMPTS;
            stored.last_status = Some(CheckinStatus::Failed);
            stored.last_message = Some(checkin_failure_message(&error, will_retry));
            tracing::warn!(
                code = %error.code,
                retryable = error.retryable,
                "douyu check-in failed"
            );
        }
    }

    save_accounts(conn, &accounts)
}

fn reset_auth_failure(conn: &Connection) -> AppResult<()> {
    let snapshot = load_account_snapshot(conn)?;
    if let Some(account_key) = snapshot.account_key
        && snapshot.stored.auth_rejected
    {
        let mut accounts = load_accounts(conn)?;
        let stored = accounts.entry(account_key).or_default();
        stored.auth_rejected = false;
        stored.last_attempt_date = None;
        stored.last_attempt_at_ms = None;
        stored.last_status = None;
        stored.last_message = None;
        stored.attempt_count = 0;
        save_accounts(conn, &accounts)?;
    }
    Ok(())
}

/// 只向 UI 提供可行动的中文摘要；不落库也不透出上游原始响应。
fn checkin_failure_message(error: &AppError, will_retry: bool) -> String {
    if error.code == "douyu_checkin_auth_required" {
        "登录已失效，请重新登录".into()
    } else if error.code == "douyu_checkin_unconfirmed" {
        "斗鱼未确认签到结果，今日不再自动重试，请在斗鱼客户端核对".into()
    } else if will_retry {
        "签到失败，稍后将自动重试".into()
    } else {
        "签到失败，今日不再自动重试".into()
    }
}

fn set_enabled_state(conn: &Connection, enabled: bool) -> AppResult<DouyuCheckinState> {
    let mut snapshot = load_account_snapshot(conn)?;
    let today = today_beijing();
    if enabled && (!snapshot.has_cookie || snapshot.account_key.is_none()) {
        return Err(AppError::new(
            "douyu_checkin_login_required",
            "登录凭据不完整，请重新扫码登录或粘贴完整 Cookie 后再开启自动签到",
        )
        .with_site("douyu"));
    }

    let Some(account_key) = snapshot.account_key.as_deref() else {
        return Ok(state_from_snapshot(&snapshot, &today));
    };
    if snapshot.stored.enabled != enabled {
        let mut accounts = load_accounts(conn)?;
        accounts.entry(account_key.to_owned()).or_default().enabled = enabled;
        save_accounts(conn, &accounts)?;
        snapshot.stored.enabled = enabled;
    }
    Ok(state_from_snapshot(&snapshot, &today))
}

fn load_state_from_conn(conn: &Connection) -> AppResult<DouyuCheckinState> {
    Ok(state_from_snapshot(
        &load_account_snapshot(conn)?,
        &today_beijing(),
    ))
}

fn state_from_snapshot(snapshot: &AccountSnapshot, today: &str) -> DouyuCheckinState {
    let show_result = snapshot.stored.last_attempt_date.as_deref() == Some(today)
        || snapshot.stored.auth_rejected;
    DouyuCheckinState {
        enabled: snapshot.stored.enabled,
        has_cookie: snapshot.has_cookie,
        last_success_date: snapshot.stored.last_success_date.clone(),
        last_attempt_date: snapshot.stored.last_attempt_date.clone(),
        last_status: if show_result {
            snapshot.stored.last_status
        } else {
            None
        },
        last_message: if show_result {
            snapshot.stored.last_message.clone()
        } else {
            None
        },
    }
}

fn load_account_snapshot(conn: &Connection) -> AppResult<AccountSnapshot> {
    let cookie = get_cookie(conn, &SiteId::Douyu)?.unwrap_or_default();
    let has_cookie = !cookie.trim().is_empty();
    let account_key = daily_checkin_account_id(&cookie);
    let stored = match account_key.as_deref() {
        Some(key) => load_accounts(conn)?.remove(key).unwrap_or_default(),
        None => StoredAccountState::default(),
    };
    Ok(AccountSnapshot {
        cookie,
        account_key,
        has_cookie,
        stored,
    })
}

fn load_accounts(conn: &Connection) -> AppResult<HashMap<String, StoredAccountState>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings_kv WHERE key = ?1",
            params![STATE_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(map_db_err)?;
    let Some(raw) = raw else {
        return Ok(HashMap::new());
    };
    serde_json::from_str(&raw).map_err(|error| {
        tracing::warn!(error = %error, "decode douyu check-in state");
        AppError::new("douyu_checkin_state_invalid", "本地签到状态无法读取")
    })
}

fn save_accounts(
    conn: &Connection,
    accounts: &HashMap<String, StoredAccountState>,
) -> AppResult<()> {
    let json = serde_json::to_string(accounts).map_err(|error| {
        AppError::new(
            "douyu_checkin_state_encode",
            format!("encode douyu check-in state: {error}"),
        )
    })?;
    conn.execute(
        "INSERT INTO settings_kv (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![STATE_KEY, json],
    )
    .map_err(map_db_err)?;
    Ok(())
}

fn beijing_offset() -> FixedOffset {
    FixedOffset::east_opt(8 * 60 * 60).expect("北京时间固定为 UTC+8")
}

fn beijing_date(timestamp_ms: i64) -> String {
    DateTime::from_timestamp_millis(timestamp_ms)
        .unwrap_or_else(Utc::now)
        .with_timezone(&beijing_offset())
        .format("%Y-%m-%d")
        .to_string()
}

fn today_beijing() -> String {
    beijing_date(Utc::now().timestamp_millis())
}

fn wait_until_next_beijing_midnight(now_ms: i64) -> Duration {
    let offset = beijing_offset();
    let Some(now) = DateTime::from_timestamp_millis(now_ms).map(|now| now.with_timezone(&offset))
    else {
        return Duration::from_secs(60 * 60);
    };
    let Some(next_day) = now.date_naive().succ_opt() else {
        return Duration::from_secs(24 * 60 * 60);
    };
    let Some(next_midnight) = next_day.and_hms_opt(0, 0, 0) else {
        return Duration::from_secs(24 * 60 * 60);
    };
    let Some(next_midnight) = offset.from_local_datetime(&next_midnight).single() else {
        return Duration::from_secs(24 * 60 * 60);
    };
    (next_midnight - now)
        .to_std()
        .map(|duration| duration + MIDNIGHT_SETTLE_DELAY)
        .unwrap_or_else(|_| Duration::from_secs(60))
}

/// 午夜刚过时先让服务端的自然日切换稳定下来，避免 00:00:00 的请求
/// 与仍在途的前一天请求交叉。
fn midnight_settle_remaining(now_ms: i64) -> Option<Duration> {
    let now = DateTime::from_timestamp_millis(now_ms)?.with_timezone(&beijing_offset());
    let elapsed = now.time().num_seconds_from_midnight() as u64;
    (elapsed < MIDNIGHT_SETTLE_DELAY.as_secs())
        .then(|| MIDNIGHT_SETTLE_DELAY - Duration::from_secs(elapsed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::schema::open_in_memory;

    fn snapshot(enabled: bool) -> AccountSnapshot {
        AccountSnapshot {
            cookie: "acf_uid=1; acf_stk=token; acf_biz=1; acf_ct=ct; acf_ltkid=login".into(),
            account_key: Some("1".into()),
            has_cookie: true,
            stored: StoredAccountState {
                enabled,
                ..StoredAccountState::default()
            },
        }
    }

    #[test]
    fn attempts_are_daily_and_retries_are_bounded() {
        let now = 1_767_240_000_000; // 2026-01-01 12:00:00 +08:00
        let today = beijing_date(now);
        let mut account = snapshot(true);
        assert!(matches!(
            plan_action(now, &account, true),
            SchedulerAction::Attempt
        ));

        account.stored.last_success_date = Some(today.clone());
        assert!(matches!(
            plan_action(now, &account, true),
            SchedulerAction::Wait(duration) if duration == MAX_ENABLED_WAIT
        ));

        account.stored.last_success_date = None;
        account.stored.last_attempt_date = Some(today.clone());
        account.stored.attempt_count = 1;
        account.stored.last_attempt_at_ms = Some(now);
        assert!(matches!(
            plan_action(now, &account, true),
            SchedulerAction::Wait(duration) if duration == MAX_ENABLED_WAIT
        ));
        assert!(matches!(
            plan_action(now + FIRST_RETRY_DELAY.as_millis() as i64, &account, true),
            SchedulerAction::Attempt
        ));

        account.stored.attempt_count = MAX_DAILY_ATTEMPTS;
        assert!(matches!(
            plan_action(now, &account, true),
            SchedulerAction::Wait(_)
        ));
        assert!(matches!(
            plan_action(now, &account, false),
            SchedulerAction::Wait(_)
        ));
    }

    #[test]
    fn midnight_takes_priority_over_a_later_retry_deadline() {
        // 23:56:40 +08:00，下一次重试要 15 分钟，跨天只剩 200 秒。
        let now = 1_767_283_000_000;
        let today = beijing_date(now);
        let mut account = snapshot(true);
        account.stored.last_attempt_date = Some(today);
        account.stored.attempt_count = 1;
        account.stored.last_attempt_at_ms = Some(now);

        assert!(matches!(
            plan_action(now, &account, true),
            SchedulerAction::Wait(duration)
                if duration == Duration::from_secs(200) + MIDNIGHT_SETTLE_DELAY
        ));
        assert!(matches!(
            plan_action(now + (200 * 1_000), &account, true),
            SchedulerAction::Wait(duration) if duration == MIDNIGHT_SETTLE_DELAY
        ));
        assert!(matches!(
            plan_action(
                now + (200 * 1_000) + MIDNIGHT_SETTLE_DELAY.as_millis() as i64,
                &account,
                true
            ),
            SchedulerAction::Attempt
        ));
    }

    #[test]
    fn results_are_isolated_by_account_and_do_not_leak_old_failures_into_today() {
        let conn = open_in_memory().unwrap();
        let today = today_beijing();
        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=1; acf_username=a; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        record_result(
            &conn,
            "1",
            today,
            Utc::now().timestamp_millis(),
            Ok(DailyCheckinOutcome::Checked),
        )
        .unwrap();

        let manager = DouyuCheckinManager::new();
        let first = manager.load_state(&conn).unwrap();
        assert!(first.last_success_date.is_some());
        assert_eq!(first.last_status, Some(CheckinStatus::Success));

        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=2; acf_username=b; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        let second = manager.load_state(&conn).unwrap();
        assert!(!second.enabled);
        assert!(second.last_success_date.is_none());
        assert!(second.last_status.is_none());
    }

    #[test]
    fn stored_failure_from_a_previous_day_is_not_presented_as_today() {
        let conn = open_in_memory().unwrap();
        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=1; acf_username=a; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        let mut accounts = HashMap::new();
        accounts.insert(
            "1".into(),
            StoredAccountState {
                enabled: true,
                last_attempt_date: Some("2000-01-01".into()),
                last_status: Some(CheckinStatus::Failed),
                last_message: Some("旧失败".into()),
                ..StoredAccountState::default()
            },
        );
        save_accounts(&conn, &accounts).unwrap();

        let state = DouyuCheckinManager::new().load_state(&conn).unwrap();
        assert_eq!(state.last_attempt_date.as_deref(), Some("2000-01-01"));
        assert_eq!(state.last_status, None);
        assert_eq!(state.last_message, None);
    }

    #[test]
    fn enabled_state_is_saved_per_account() {
        let conn = open_in_memory().unwrap();
        assert_eq!(
            set_enabled_state(&conn, true).unwrap_err().code,
            "douyu_checkin_login_required"
        );
        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=1; acf_username=a; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        assert!(set_enabled_state(&conn, true).unwrap().enabled);

        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=2; acf_username=b; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        let second = set_enabled_state(&conn, false).unwrap();
        assert!(!second.enabled);

        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=1; acf_username=a; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        assert!(set_enabled_state(&conn, true).unwrap().enabled);
    }

    #[test]
    fn complete_cookie_restores_the_same_accounts_enabled_state() {
        let conn = open_in_memory().unwrap();
        let complete = "acf_uid=1; acf_username=a; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y";
        crate::account::set_cookie(&conn, &SiteId::Douyu, complete).unwrap();
        assert!(set_enabled_state(&conn, true).unwrap().enabled);

        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_username=a; acf_stk=x; acf_ltkid=y",
        )
        .unwrap();
        let incomplete = set_enabled_state(&conn, false).unwrap();
        assert!(incomplete.has_cookie);
        assert!(!incomplete.enabled);

        crate::account::set_cookie(&conn, &SiteId::Douyu, complete).unwrap();
        assert!(set_enabled_state(&conn, true).unwrap().enabled);
    }

    #[test]
    fn retryable_failures_use_three_attempts_and_non_retryable_stops() {
        let conn = open_in_memory().unwrap();
        let now = 1_767_240_000_000;
        let today = beijing_date(now);
        let retryable = || AppError::new("douyu_checkin_network", "network").retryable();

        record_result(&conn, "1", today.clone(), now, Err(retryable())).unwrap();
        let accounts = load_accounts(&conn).unwrap();
        assert_eq!(accounts["1"].attempt_count, 1);
        assert_eq!(
            accounts["1"].last_message.as_deref(),
            Some("签到失败，稍后将自动重试")
        );

        record_result(&conn, "1", today.clone(), now, Err(retryable())).unwrap();
        record_result(&conn, "1", today.clone(), now, Err(retryable())).unwrap();
        let accounts = load_accounts(&conn).unwrap();
        assert_eq!(accounts["1"].attempt_count, MAX_DAILY_ATTEMPTS);
        assert_eq!(
            accounts["1"].last_message.as_deref(),
            Some("签到失败，今日不再自动重试")
        );

        let tomorrow = beijing_date(now + 24 * 60 * 60 * 1_000);
        record_result(
            &conn,
            "1",
            tomorrow,
            now + 24 * 60 * 60 * 1_000,
            Err(AppError::new("douyu_checkin_rejected", "rejected")),
        )
        .unwrap();
        let accounts = load_accounts(&conn).unwrap();
        assert_eq!(accounts["1"].attempt_count, MAX_DAILY_ATTEMPTS);
    }

    #[test]
    fn auth_failures_have_a_generic_actionable_message() {
        assert_eq!(
            checkin_failure_message(
                &AppError::new("douyu_checkin_auth_required", "upstream raw detail"),
                false
            ),
            "登录已失效，请重新登录"
        );
        assert_eq!(
            checkin_failure_message(
                &AppError::new("douyu_checkin_network", "upstream raw detail").retryable(),
                true
            ),
            "签到失败，稍后将自动重试"
        );
    }

    #[test]
    fn unconfirmed_checkin_is_not_replayed_or_presented_as_success() {
        let conn = open_in_memory().unwrap();
        crate::account::set_cookie(&conn, &SiteId::Douyu, &snapshot(true).cookie).unwrap();
        set_enabled_state(&conn, true).unwrap();
        let now = 1_767_240_000_000;
        let today = beijing_date(now);
        record_result(
            &conn,
            "1",
            today.clone(),
            now,
            Err(AppError::new("douyu_checkin_unconfirmed", "unknown result")),
        )
        .unwrap();

        let account = load_account_snapshot(&conn).unwrap();
        let state = state_from_snapshot(&account, &today);
        assert!(state.last_success_date.is_none());
        assert_eq!(state.last_status, Some(CheckinStatus::Failed));
        assert_eq!(
            state.last_message.as_deref(),
            Some("斗鱼未确认签到结果，今日不再自动重试，请在斗鱼客户端核对")
        );
        assert!(matches!(
            plan_action(now + SECOND_RETRY_DELAY.as_millis() as i64, &account, true),
            SchedulerAction::Wait(_)
        ));
        assert!(matches!(
            plan_action(now + 24 * 60 * 60 * 1_000, &account, true),
            SchedulerAction::Attempt
        ));
    }

    #[test]
    fn renewed_login_allows_a_new_attempt_after_authentication_failure() {
        let conn = open_in_memory().unwrap();
        let cookie = "acf_uid=1; acf_stk=token; acf_biz=1; acf_ct=ct; acf_ltkid=login";
        crate::account::set_cookie(&conn, &SiteId::Douyu, cookie).unwrap();
        set_enabled_state(&conn, true).unwrap();
        let now = 1_767_240_000_000;
        record_result(
            &conn,
            "1",
            beijing_date(now),
            now,
            Err(AppError::new("douyu_checkin_auth_required", "expired")),
        )
        .unwrap();
        let snapshot = load_account_snapshot(&conn).unwrap();
        assert!(matches!(
            plan_action(now, &snapshot, true),
            SchedulerAction::Wait(_)
        ));
        assert!(matches!(
            plan_action(now + 86_400_000, &snapshot, true),
            SchedulerAction::Wait(_)
        ));

        reset_auth_failure(&conn).unwrap();
        let snapshot = load_account_snapshot(&conn).unwrap();
        assert!(snapshot.stored.enabled);
        assert!(matches!(
            plan_action(now, &snapshot, true),
            SchedulerAction::Attempt
        ));
    }

    #[test]
    fn corrupt_local_state_reports_without_echoing_its_contents() {
        let conn = open_in_memory().unwrap();
        crate::account::set_cookie(
            &conn,
            &SiteId::Douyu,
            "acf_uid=1; acf_stk=x; acf_biz=1; acf_ct=ct; acf_ltkid=y",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO settings_kv (key, value) VALUES (?1, ?2)",
            params![STATE_KEY, r#"{"1":{"acf_stk":"secret"},"#],
        )
        .unwrap();
        let error = DouyuCheckinManager::new().load_state(&conn).unwrap_err();
        assert_eq!(error.code, "douyu_checkin_state_invalid");
        assert!(!error.message.contains("secret"));
    }

    #[test]
    fn next_midnight_is_calculated_in_beijing_time() {
        let now = 1_767_240_000_000; // 2026-01-01 12:00:00 +08:00
        assert_eq!(beijing_date(now), "2026-01-01");
        let wait = wait_until_next_beijing_midnight(now);
        assert_eq!(
            wait,
            Duration::from_secs(12 * 60 * 60) + MIDNIGHT_SETTLE_DELAY
        );
    }
}
