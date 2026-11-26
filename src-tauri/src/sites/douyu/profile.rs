//! 斗鱼当前登录账号的只读资料。

use reqwest::header::{ACCEPT, COOKIE, REFERER, USER_AGENT};
use serde_json::Value;

use super::UA;
use super::session::{merge_cookie_values, normalize_cookie};
use super::sign::SIGN_DEVICE_ID;
use crate::http_client;
use crate::proxy::ProxyRoute;
use crate::sites::json::json_i64_opt;

const PROFILE_URL: &str = "https://www.douyu.com/lapi/member/api/getInfo?client_type=0";

/// 斗鱼账号资料接口的判定结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AccountProfileLookup {
    /// 平台确认了当前会话；等级缺失时仍为已登录。
    Valid(Option<u32>),
    /// 网络、风控、匿名或无法识别的响应；由调用方回退到会话探针。
    Unavailable,
}

/// 读取当前 Cookie 对应的斗鱼账号会话与等级。
///
/// 斗鱼网页页头从该接口的 `msg.exp_info.lev` 渲染用户等级。这里只在
/// `error = 0` 且账号 uid 有效时确认会话；等级只在 `exp_info.lev` 明确
/// 存在时提供。`lev = 0` 是官方组件接受的明确等级，需要与缺失字段区分。
/// 匿名、风控、字段缺失或无法解析的响应不能冒充等级或登录成功。
pub(crate) async fn lookup(cookie: &str, route: &ProxyRoute) -> AccountProfileLookup {
    let cookie = normalize_cookie(cookie);
    if cookie.is_empty() {
        return AccountProfileLookup::Unavailable;
    }
    // 与关注列表探针一致：保留账号保存的设备字段，仅在缺失时补齐稳定
    // 兜底值，避免设备身份缺失导致资料接口无法识别当前会话。
    let cookie = merge_cookie_values(
        &format!("dy_did={SIGN_DEVICE_ID}; acf_did={SIGN_DEVICE_ID}"),
        &cookie,
    );
    // 不跟随重定向：该接口匿名时也直接返回 JSON，重定向只可能把保存的
    // Cookie 重放到非资料地址。
    let Ok(client) = http_client::build_no_redirect_client(route) else {
        return AccountProfileLookup::Unavailable;
    };
    let response = client
        .get(PROFILE_URL)
        .header(USER_AGENT, UA)
        .header(ACCEPT, "application/json")
        .header(REFERER, "https://www.douyu.com/")
        .header(COOKIE, cookie)
        .send()
        .await;
    let Ok(response) = response else {
        return AccountProfileLookup::Unavailable;
    };
    if !response.status().is_success() {
        return AccountProfileLookup::Unavailable;
    }
    match response.text().await {
        Ok(body) => parse(&body),
        Err(_) => AccountProfileLookup::Unavailable,
    }
}

fn parse(body: &str) -> AccountProfileLookup {
    let Ok(response) = serde_json::from_str::<Value>(body) else {
        return AccountProfileLookup::Unavailable;
    };
    let Some(error) = response.get("error").and_then(json_i64_opt) else {
        return AccountProfileLookup::Unavailable;
    };
    if error != 0 {
        // 匿名与过期应答都可能是 error = 1，仅凭该形态无法证明携带 Cookie
        // 的会话已失效；统一交给关注列表探针判定。
        return AccountProfileLookup::Unavailable;
    }
    let Some(message) = response.get("msg").and_then(Value::as_object) else {
        return AccountProfileLookup::Unavailable;
    };
    let Some(uid) = message.get("uid").and_then(json_i64_opt) else {
        return AccountProfileLookup::Unavailable;
    };
    if uid <= 0 {
        return AccountProfileLookup::Unavailable;
    }
    let level = message
        .get("exp_info")
        .and_then(Value::as_object)
        .and_then(|exp_info| exp_info.get("lev"))
        .and_then(json_i64_opt)
        .and_then(|level| u32::try_from(level).ok());
    AccountProfileLookup::Valid(level)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_official_header_level_field() {
        assert_eq!(
            parse(
                r#"{"error":0,"msg":{"uid":42,"info":{"nn":"观众"},"exp":1234,"exp_info":{"lev":37,"exp":1234}}}"#
            ),
            AccountProfileLookup::Valid(Some(37))
        );
        assert_eq!(
            parse(r#"{"error":0,"msg":{"uid":"42","exp_info":{"lev":"37"}}}"#),
            AccountProfileLookup::Valid(Some(37))
        );
        // 官方用户等级组件也接受明确的 0；缺失时仍为未知等级。
        assert_eq!(
            parse(r#"{"error":0,"msg":{"uid":42,"exp_info":{"lev":0}}}"#),
            AccountProfileLookup::Valid(Some(0))
        );
        // 会话确认优先于等级：资料缺少等级字段时仍是已登录。
        assert_eq!(
            parse(r#"{"error":0,"msg":{"uid":42,"info":{"nn":"观众"}}}"#),
            AccountProfileLookup::Valid(None)
        );
    }

    #[test]
    fn falls_back_for_nonzero_or_anonymous_responses() {
        for body in [
            r#"{"error":1,"msg":{"uid":0,"silver":0,"info":0,"exp":0}}"#,
            r#"{"error":"1","msg":{"uid":"0","silver":0,"info":0,"exp":0}}"#,
            r#"{"error":8,"msg":"请完成验证"}"#,
            r#"{"error":1,"msg":"系统繁忙"}"#,
            r#"{"error":0,"msg":{"uid":0,"exp_info":{"lev":37}}}"#,
            r#"{"error":0,"msg":{"exp_info":{"lev":37}}}"#,
            "<html>404</html>",
        ] {
            assert_eq!(parse(body), AccountProfileLookup::Unavailable);
        }
    }

    #[test]
    fn does_not_treat_other_levels_or_experience_as_account_level() {
        for body in [
            r#"{"error":0,"msg":{"uid":42,"level":37}}"#,
            r#"{"error":0,"msg":{"uid":42,"info":{"lv":37}}}"#,
            r#"{"error":0,"msg":{"uid":42,"exp":37}}"#,
            r#"{"error":0,"msg":{"uid":42,"exp_info":{"exp":37}}}"#,
            r#"{"error":0,"msg":{"uid":42,"exp_info":{"lev":-1}}}"#,
            r#"{"error":0,"msg":{"uid":42,"exp_info":{"lev":"未知"}}}"#,
        ] {
            assert_eq!(parse(body), AccountProfileLookup::Valid(None));
        }
    }
}
