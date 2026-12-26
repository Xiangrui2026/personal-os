//! Accounts own their additional model profiles and routes as one sealed value.
//! A missing update from an older client leaves the current assignments untouched.
use super::*;
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Copy, Deserialize, Serialize, Eq, PartialEq, Ord, PartialOrd)]
#[serde(rename_all = "camelCase")]
pub enum Feature {
    Classify,
    Recommend,
    Idea,
    Draft,
    Daily,
    Review,
    Translate,
    PaperSummary,
    Annotation,
    Merge,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Routing {
    profiles: Vec<Profile>,
    routes: BTreeMap<Feature, Selection>,
    revision: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    id: String,
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thinking: Option<Thinking>,
    provider: String,
    base: String,
    model: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    key: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    profile: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thinking: Option<Thinking>,
    #[serde(default)]
    model: String,
}

fn context(owner: &str) -> String {
    format!("ai-profiles:{owner}")
}
fn load(s: &App, id: &str) -> Result<Routing> {
    let bytes: Option<Vec<u8>> = s.db.run(|c| {
        c.query_row(
            "SELECT sealed FROM ai_profiles WHERE owner=$1",
            crate::pg::params![id],
            |r| r.get(0),
        )
        .optional()
    })?;
    match bytes {
        None => Ok(Routing::default()),
        Some(data) => {
            serde_json::from_str(&unseal(&s.master, &context(id), data)?).map_err(|_| FAIL)
        }
    }
}
pub(super) fn public(s: &App, id: &str) -> Result<Routing> {
    let mut view = load(s, id)?;
    for p in &mut view.profiles {
        p.key.clear()
    }
    Ok(view)
}
fn valid_model(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 160 && !name.chars().any(char::is_control)
}

pub(super) fn prepare(s: &App, id: &str, mut update: Routing) -> Result<Vec<u8>> {
    let old = load(s, id)?;
    if update.revision != old.revision {
        return Err(Status::CONFLICT);
    }
    if update.profiles.len() > 20 {
        return Err(BAD);
    }
    let mut ids = HashSet::new();
    for p in &mut update.profiles {
        if p.id.len() != 32
            || !p.id.bytes().all(|b| b.is_ascii_hexdigit())
            || !ids.insert(p.id.clone())
            || p.label.trim().is_empty()
            || p.label.chars().count() > 64
            || p.label.chars().any(char::is_control)
            || !valid_model(&p.model)
        {
            return Err(BAD);
        }
        endpoint(&Config {
            provider: p.provider.clone(),
            base: p.base.clone(),
            ..Config::default()
        })?;
        validate_level(p.thinking)?;
        if p.key.is_empty() {
            let previous = old
                .profiles
                .iter()
                .find(|v| v.id == p.id && v.provider == p.provider && v.base == p.base)
                .ok_or(BAD)?;
            p.key.clone_from(&previous.key);
            p.thinking = p.thinking.or(previous.thinking);
        }
        if p.key.is_empty() || p.key.len() > 4096 || !p.key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(BAD);
        }
    }
    for route in update.routes.values() {
        validate_level(route.thinking)?;
        if (route.profile != "default" && !ids.contains(&route.profile))
            || (!route.model.is_empty() && !valid_model(&route.model))
        {
            return Err(BAD);
        }
    }
    update.revision = format!("{:032x}", rand::random::<u128>());
    seal(
        &s.master,
        &context(id),
        &serde_json::to_string(&update).map_err(|_| BAD)?,
    )
}

pub(super) fn resolve(s: &App, id: &str, feature: Feature) -> Result<(Config, String)> {
    let (mut cfg, mut key) = credentials(s, id)?;
    if key.is_empty() {
        return Err(Status::PRECONDITION_FAILED);
    }
    let routes = load(s, id)?;
    let vision = matches!(feature, Feature::Draft | Feature::Annotation);
    if vision && !cfg.vision_model.trim().is_empty() {
        cfg.model = cfg.vision_model.trim().to_owned()
    }
    let Some(selection) = routes.routes.get(&feature) else {
        return Ok((cfg, key));
    };
    if selection.profile != "default" {
        let p = routes
            .profiles
            .into_iter()
            .find(|p| p.id == selection.profile)
            .ok_or(Status::PRECONDITION_FAILED)?;
        cfg.thinking = p.thinking;
        cfg.provider = p.provider;
        cfg.base = p.base;
        cfg.model = p.model;
        key = p.key;
    }
    cfg.thinking = selection.thinking.or(cfg.thinking);
    if !selection.model.is_empty() {
        cfg.model.clone_from(&selection.model)
    }
    Ok((cfg, key))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn user(sub: &str) -> User {
        User {
            sub: sub.into(),
            name: "test".into(),
        }
    }
    #[tokio::test]
    async fn routes_isolate_accounts_preserve_legacy_updates_and_never_export_keys() {
        let s = crate::service(true, "fresh").unwrap();
        let id = "12345678123456781234567812345678";
        let mut form = json!({"config":Config::default(),"key":"default-key","remove":false,
          "models":{"profiles":[{"id":id,"label":"阅读","thinking":"medium","model":"long","provider":"openai","base":"","key":"extra-key"}],
            "routes":{"translate":{"profile":id},"daily":{"profile":id,"model":"large","thinking":"high"},"classify":{"profile":"default","model":"small"}}}});
        let save = |v: &Value| {
            update(
                State(s.clone()),
                user("a"),
                Json(serde_json::from_value(v.clone()).unwrap()),
            )
        };
        save(&form).await.unwrap();
        let view = settings(State(s.clone()), user("a")).await.unwrap().0;
        assert!(!view.to_string().contains("-key"));
        assert!(public(&s, "b").unwrap().profiles.is_empty());
        assert_eq!(resolve(&s, "a", Feature::Daily).unwrap().0.model, "large");
        assert_eq!(
            resolve(&s, "a", Feature::Classify).unwrap().1,
            "default-key"
        );
        assert_eq!(resolve(&s, "a", Feature::Translate).unwrap().1, "extra-key");
        assert_eq!(
            level(&resolve(&s, "a", Feature::Daily).unwrap().0),
            Thinking::High
        );
        assert_eq!(
            level(&resolve(&s, "a", Feature::Translate).unwrap().0),
            Thinking::Medium
        );
        assert_eq!(
            level(&resolve(&s, "a", Feature::Classify).unwrap().0),
            Thinking::Off
        );
        assert_eq!(save(&form).await.unwrap_err(), Status::CONFLICT);
        form["models"] = view["models"].clone();
        form["key"] = json!("");
        form["models"]["profiles"][0]["provider"] = json!("custom");
        form["models"]["profiles"][0]["base"] = json!("https://example.org/v1");
        assert_eq!(save(&form).await.unwrap_err(), BAD);
        form.as_object_mut().unwrap().remove("models");
        save(&form).await.unwrap();
        assert_eq!(
            resolve(&s, "a", Feature::Translate).unwrap().0.model,
            "long"
        );
        form["remove"] = json!(true);
        save(&form).await.unwrap();
        assert!(public(&s, "a").unwrap().profiles.is_empty());
        assert!(resolve(&s, "a", Feature::Translate).is_err());
    }
}
