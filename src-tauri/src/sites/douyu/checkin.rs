use reqwest::header::{ACCEPT, HeaderValue, ORIGIN, USER_AGENT};
use reqwest::{Client, RequestBuilder, StatusCode};
use serde_json::{Map, Value};

use super::UA;
use crate::account::{cookie_header_value, percent_decode_cookie_value};
use crate::error::{AppError, AppResult};
use crate::http_client;
use crate::proxy::ProxyRoute;
use crate::sites::{cookie::cookie_pairs, json::json_i64_opt};

const SIGN_URL: &str = "https://apiv2.douyucdn.cn/h5nc/sign/sendSign";
const SIGN_ORIGIN: &str = "https://apiv2.douyucdn.cn";
const MAX_SIGN_REWARDS: usize = 128;
const UID_FIELDS: [&str; 7] = [
    "uid",
    "userId",
    "user_id",
    "receiverUid",
    "receiver_uid",
    "claimUid",
    "claim_uid",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DailyCheckinOutcome {
    Checked,
    AlreadyChecked,
}

struct CheckinCredentials {
    uid: String,
    token: HeaderValue,
}

impl CheckinCredentials {
    fn from_cookie(cookie: &str) -> Option<Self> {
        let pairs = cookie_pairs(cookie_header_value(cookie)?);
        let field = |name: &str| {
            let mut values = pairs.iter().filter(|(key, _)| key == name);
            let (_, raw) = values.next()?;
            if values.next().is_some() {
                return None;
            }
            let value = percent_decode_cookie_value(raw);
            (!value.is_empty() && value.bytes().all(|byte| byte.is_ascii_graphic()))
                .then_some(value)
        };

        let uid = field("acf_uid")?;
        let account_id = uid.parse::<std::num::NonZeroU64>().ok()?;
        if !uid.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        let mut token = HeaderValue::from_str(
            &[
                uid,
                field("acf_biz")?,
                field("acf_stk")?,
                field("acf_ct")?,
                field("acf_ltkid")?,
            ]
            .join("_"),
        )
        .ok()?;
        token.set_sensitive(true);
        Some(Self {
            uid: account_id.to_string(),
            token,
        })
    }
}

pub(crate) fn daily_checkin_account_id(cookie: &str) -> Option<String> {
    Some(CheckinCredentials::from_cookie(cookie)?.uid)
}

pub(crate) async fn daily_checkin(
    cookie: &str,
    route: &ProxyRoute,
) -> AppResult<DailyCheckinOutcome> {
    let credentials = CheckinCredentials::from_cookie(cookie).ok_or_else(auth_required)?;
    let client = http_client::build_no_redirect_client(route)?;
    let response = sign_request(&client, &credentials)?
        .send()
        .await
        .map_err(|error| {
            if error.is_connect() {
                network_error()
            } else {
                unconfirmed()
            }
        })?;
    let status = response.status();
    if let Some(error) = response_status_error(status) {
        return Err(error);
    }
    let body = response.text().await.map_err(|_| unconfirmed())?;
    parse_response(&body, &credentials.uid)
}

fn sign_request(client: &Client, credentials: &CheckinCredentials) -> AppResult<RequestBuilder> {
    let token = credentials.token.to_str().map_err(|_| auth_required())?;
    Ok(client
        .post(SIGN_URL)
        .header(USER_AGENT, UA)
        .header(ACCEPT, "application/json")
        .header(ORIGIN, SIGN_ORIGIN)
        .form(&[("token", token)]))
}

fn response_status_error(status: StatusCode) -> Option<AppError> {
    if status.is_success() {
        None
    } else if status == StatusCode::UNAUTHORIZED {
        Some(auth_required())
    } else if status == StatusCode::TOO_MANY_REQUESTS {
        Some(network_error())
    } else if status.is_server_error()
        || status.is_redirection()
        || status == StatusCode::REQUEST_TIMEOUT
    {
        Some(unconfirmed())
    } else {
        Some(rejected())
    }
}

fn parse_response(body: &str, expected_uid: &str) -> AppResult<DailyCheckinOutcome> {
    let value: Value = serde_json::from_str(body).map_err(|_| {
        if body.contains("<div class=\"txt\">登录信息获取失败</div>") {
            auth_required()
        } else {
            unconfirmed()
        }
    })?;
    let response = value.as_object().ok_or_else(unconfirmed)?;
    validate_uid_fields(response, expected_uid)?;
    let data_value = response.get("data");
    let data_object = data_value.and_then(Value::as_object);
    if let Some(data) = data_object {
        validate_uid_fields(data, expected_uid)?;
    }

    if response_has_message(response, is_auth_message)
        || data_object.is_some_and(|data| response_has_message(data, is_auth_message))
    {
        return Err(auth_required());
    }
    if response_has_message(response, is_verification_message)
        || data_object.is_some_and(|data| response_has_message(data, is_verification_message))
    {
        return Err(rejected());
    }
    match response.get("error").map(json_i64_opt) {
        Some(Some(0)) => {}
        Some(Some(_)) => return Err(rejected()),
        _ => return Err(unconfirmed()),
    }
    validate_optional_zero_fields(response, &["code", "result"])?;

    let data = data_value.ok_or_else(unconfirmed)?;
    if let Some(entries) = data.as_array() {
        return if entries.is_empty() {
            Ok(DailyCheckinOutcome::AlreadyChecked)
        } else {
            Err(unconfirmed())
        };
    }

    let data = data.as_object().ok_or_else(unconfirmed)?;
    validate_optional_zero_fields(data, &["code", "result", "error"])?;
    let rewards = data
        .get("sign_pl")
        .and_then(Value::as_array)
        .ok_or_else(unconfirmed)?;
    if rewards.len() > MAX_SIGN_REWARDS {
        return Err(unconfirmed());
    }
    for reward in rewards {
        let reward = reward.as_object().ok_or_else(unconfirmed)?;
        reward
            .get("name")
            .and_then(Value::as_str)
            .ok_or_else(unconfirmed)?;
        reward
            .get("cnt")
            .and_then(json_i64_opt)
            .filter(|count| *count >= 0)
            .ok_or_else(unconfirmed)?;
    }
    Ok(DailyCheckinOutcome::Checked)
}

fn is_auth_message(message: &str) -> bool {
    [
        "登录信息获取失败",
        "请先登录",
        "登录已过期",
        "token已过期",
        "用户未登录",
        "用户未登陆",
    ]
    .iter()
    .any(|reason| message.contains(reason))
}

fn is_verification_message(message: &str) -> bool {
    [
        "请完成验证",
        "请进行验证",
        "安全验证",
        "验证码",
        "需要验证",
        "行为可能存在风险",
        "账号存在风险",
        "触发风控",
    ]
    .iter()
    .any(|reason| message.contains(reason))
}

fn response_has_message(response: &Map<String, Value>, predicate: impl Fn(&str) -> bool) -> bool {
    ["msg", "message"].iter().any(|field| {
        response
            .get(*field)
            .and_then(Value::as_str)
            .is_some_and(&predicate)
    })
}

fn validate_optional_zero_fields(object: &Map<String, Value>, fields: &[&str]) -> AppResult<()> {
    for field in fields {
        if let Some(value) = object.get(*field) {
            match json_i64_opt(value) {
                Some(0) => {}
                Some(_) => return Err(rejected()),
                None => return Err(unconfirmed()),
            }
        }
    }
    Ok(())
}

fn validate_uid_fields(object: &Map<String, Value>, expected_uid: &str) -> AppResult<()> {
    for field in UID_FIELDS {
        if let Some(value) = object.get(field)
            && !uid_matches(value, expected_uid)
        {
            return Err(unconfirmed());
        }
    }
    Ok(())
}

fn uid_matches(value: &Value, expected_uid: &str) -> bool {
    let Ok(expected_uid) = expected_uid.parse::<u64>() else {
        return false;
    };
    match value {
        Value::Number(number) => number.as_u64() == Some(expected_uid),
        Value::String(value) => value.trim().parse::<u64>().ok() == Some(expected_uid),
        _ => false,
    }
}

fn auth_required() -> AppError {
    AppError::new("douyu_checkin_auth_required", "斗鱼签到需要重新登录").with_site("douyu")
}

fn network_error() -> AppError {
    AppError::new("douyu_checkin_network", "斗鱼签到服务暂时不可用")
        .with_site("douyu")
        .retryable()
}

fn unconfirmed() -> AppError {
    AppError::new("douyu_checkin_unconfirmed", "斗鱼未确认签到结果").with_site("douyu")
}

fn rejected() -> AppError {
    AppError::new("douyu_checkin_rejected", "斗鱼拒绝了签到请求").with_site("douyu")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn checkin_token_uses_the_five_web_session_fields() {
        let cookie = "Cookie: acf_uid=42; acf_ltkid=ticket; acf_stk=a%2Bb%3D; acf_ct=0; acf_biz=1; other=value";
        let credentials = CheckinCredentials::from_cookie(cookie).unwrap();
        assert_eq!(daily_checkin_account_id(cookie).as_deref(), Some("42"));
        assert_eq!(credentials.token.to_str().unwrap(), "42_1_a+b=_0_ticket");
        assert!(credentials.token.is_sensitive());

        for invalid in [
            "acf_username=42; acf_stk=stub; acf_ltkid=stub",
            "acf_uid=0; acf_biz=1; acf_stk=stub; acf_ct=0; acf_ltkid=stub",
            "acf_uid=42; acf_biz=1; acf_stk=%0A; acf_ct=0; acf_ltkid=stub",
            "acf_uid=42; acf_uid=43; acf_biz=1; acf_stk=stub; acf_ct=0; acf_ltkid=stub",
        ] {
            assert_eq!(daily_checkin_account_id(invalid), None);
        }
    }

    #[test]
    fn checkin_sends_only_the_form_encoded_token_and_url_origin() {
        let cookie =
            "acf_uid=42; acf_ltkid=ticket; acf_stk=a%2Bb%3D; acf_ct=0; acf_biz=1; other=value";
        let credentials = CheckinCredentials::from_cookie(cookie).unwrap();
        let client = http_client::build_no_redirect_client(&ProxyRoute::Direct).unwrap();
        let request = sign_request(&client, &credentials)
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(request.method(), reqwest::Method::POST);
        assert_eq!(request.url().as_str(), SIGN_URL);
        assert!(!request.headers().contains_key("cookie"));
        assert!(!request.headers().contains_key("aid"));
        assert!(!request.headers().contains_key("token"));
        assert_eq!(request.headers()[ORIGIN], SIGN_ORIGIN);
        assert!(
            request.headers()["content-type"]
                .to_str()
                .unwrap()
                .starts_with("application/x-www-form-urlencoded")
        );
        assert_eq!(
            request.body().and_then(reqwest::Body::as_bytes).unwrap(),
            b"token=42_1_a%2Bb%3D_0_ticket"
        );
    }

    #[test]
    fn checkin_accepts_only_confirmed_success_shapes() {
        let rewards = (0..MAX_SIGN_REWARDS)
            .map(|index| json!({"name": format!("奖励{index}"), "cnt": index.to_string()}))
            .collect::<Vec<_>>();
        for (body, expected) in [
            (
                json!({"error": 0, "data": []}),
                DailyCheckinOutcome::AlreadyChecked,
            ),
            (
                json!({"error": "0", "data": {"sign_pl": []}}),
                DailyCheckinOutcome::Checked,
            ),
            (
                json!({
                    "error": 0,
                    "code": 0,
                    "result": "0",
                    "uid": 42,
                    "data": {
                        "sign_pl": [
                            {"name": "鱼丸", "cnt": 10},
                            {
                                "name": "礼物",
                                "cnt": "0",
                                "receiverUid": "999",
                                "code": 99
                            }
                        ],
                        "error": 0,
                        "userId": 42
                    }
                }),
                DailyCheckinOutcome::Checked,
            ),
            (
                json!({"error": 0, "data": {"sign_pl": rewards}}),
                DailyCheckinOutcome::Checked,
            ),
        ] {
            assert_eq!(
                parse_response(&body.to_string(), "42").unwrap(),
                expected,
                "{body}"
            );
        }
    }

    #[test]
    fn checkin_rejects_explicit_failure_codes() {
        for body in [
            r#"{"error":1,"data":[]}"#,
            r#"{"error":8,"msg":"请完成验证","data":{}}"#,
            r#"{"error":1,"msg":"今日已签到。","data":[]}"#,
            r#"{"error":0,"code":1,"data":{"sign_pl":[]}}"#,
            r#"{"error":0,"result":"2","data":{"sign_pl":[]}}"#,
            r#"{"error":0,"data":{"sign_pl":[],"error":-1}}"#,
            r#"{"error":0,"msg":"请完成验证","data":{"sign_pl":[]}}"#,
            r#"{"error":0,"message":"您的行为可能存在风险，请完成验证","data":[]}"#,
            r#"{"error":0,"data":{"sign_pl":[],"message":"请完成验证"}}"#,
        ] {
            assert_eq!(
                parse_response(body, "42").unwrap_err().code,
                "douyu_checkin_rejected"
            );
        }
    }

    #[test]
    fn checkin_does_not_confirm_unknown_or_inconsistent_receipts() {
        for body in [
            r#"{"data":{"sign_pl":[]}}"#,
            r#"{"error":"x","data":{"sign_pl":[]}}"#,
            r#"{"error":0,"code":"x","data":{"sign_pl":[]}}"#,
            r#"{"error":0,"data":{}}"#,
            r#"{"error":0,"data":null}"#,
            r#"{"error":0,"data":[1]}"#,
            r#"{"error":0,"data":{"sign_pl":null}}"#,
            r#"{"error":0,"data":{"sign_pl":{}}}"#,
            r#"{"error":0,"data":{"sign_pl":[{"name":1,"cnt":1}]}}"#,
            r#"{"error":0,"data":{"sign_pl":[{"name":"鱼丸"}]}}"#,
            r#"{"error":0,"data":{"sign_pl":[{"name":"鱼丸","cnt":-1}]}}"#,
            r#"{"error":0,"data":{"sign_pl":[{"name":"鱼丸","cnt":"1.5"}]}}"#,
            r#"{"error":0,"uid":43,"data":{"sign_pl":[]}}"#,
            r#"{"error":0,"data":{"sign_pl":[],"claimUid":"43"}}"#,
            r#"{"error":0,"uid":43,"msg":"请先登录","data":{"sign_pl":[]}}"#,
            r#"{"error":0,"msg":"请先登录","data":{"sign_pl":[],"userId":43}}"#,
            "<html>请完成验证后重试</html>",
            "<html>Server error</html>",
        ] {
            assert_eq!(
                parse_response(body, "42").unwrap_err().code,
                "douyu_checkin_unconfirmed"
            );
        }

        let too_many = json!({
            "error": 0,
            "data": {
                "sign_pl": (0..=MAX_SIGN_REWARDS)
                    .map(|index| json!({"name": "鱼丸", "cnt": index}))
                    .collect::<Vec<_>>()
            }
        });
        assert_eq!(
            parse_response(&too_many.to_string(), "42")
                .unwrap_err()
                .code,
            "douyu_checkin_unconfirmed"
        );
    }

    #[test]
    fn checkin_keeps_explicit_login_failure_recognition() {
        for body in [
            r#"{"error":1,"msg":"请先登录","data":[]}"#,
            r#"{"error":-1,"msg":"用户未登陆或token已过期"}"#,
            r#"{"error":1,"message":"登录已过期","data":[]}"#,
            r#"{"error":0,"data":{"sign_pl":[],"message":"请先登录"}}"#,
            r#"<html><div class="txt">登录信息获取失败</div></html>"#,
        ] {
            assert_eq!(
                parse_response(body, "42").unwrap_err().code,
                "douyu_checkin_auth_required"
            );
        }
    }

    #[test]
    fn only_rate_limits_and_connect_failures_are_retryable() {
        let rate_limited = response_status_error(StatusCode::TOO_MANY_REQUESTS).unwrap();
        assert_eq!(rate_limited.code, "douyu_checkin_network");
        assert!(rate_limited.retryable);

        let server_error = response_status_error(StatusCode::BAD_GATEWAY).unwrap();
        assert_eq!(server_error.code, "douyu_checkin_unconfirmed");
        assert!(!server_error.retryable);

        let unauthorized = response_status_error(StatusCode::UNAUTHORIZED).unwrap();
        assert_eq!(unauthorized.code, "douyu_checkin_auth_required");

        let rejected_status = response_status_error(StatusCode::BAD_REQUEST).unwrap();
        assert_eq!(rejected_status.code, "douyu_checkin_rejected");
        for status in [
            StatusCode::FOUND,
            StatusCode::REQUEST_TIMEOUT,
            StatusCode::INTERNAL_SERVER_ERROR,
        ] {
            let error = response_status_error(status).unwrap();
            assert_eq!(error.code, "douyu_checkin_unconfirmed", "{status:?}");
            assert!(!error.retryable);
        }
        assert!(response_status_error(StatusCode::OK).is_none());
    }

    #[test]
    fn unconfirmed_errors_are_not_retryable() {
        for error in [unconfirmed(), rejected()] {
            assert!(!error.retryable);
        }
        assert!(network_error().retryable);
    }
}
