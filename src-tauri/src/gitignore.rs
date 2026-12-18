use std::path::{Path, PathBuf};
use std::sync::Arc;

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::Match;

/// Ordered ignore rules, lowest precedence first, plus whether gitignore rules
/// apply at all. The last entry wins, so a `.gitignore` in a deeper folder
/// overrides one above it.
#[derive(Clone)]
pub struct Rules {
    enabled: bool,
    stack: Arc<Vec<Arc<Gitignore>>>,
}

impl Rules {
    fn none() -> Self {
        Self {
            enabled: false,
            stack: Arc::new(Vec::new()),
        }
    }
}

fn build_one(base: &Path, file: &Path) -> Option<Gitignore> {
    let mut builder = GitignoreBuilder::new(base);
    builder.add(file);
    builder.build().ok()
}

fn find_git_root(start: &Path) -> Option<PathBuf> {
    let mut current = Some(start);
    while let Some(dir) = current {
        if dir.join(".git").exists() {
            return Some(dir.to_path_buf());
        }
        current = dir.parent();
    }
    None
}

/// Rules from the enclosing git repository that apply to the entries of
/// `root`: `.git/info/exclude` and every `.gitignore` between the repository
/// root and `root`'s parent. A folder outside a git repository gets no rules,
/// matching ripgrep's default. The global excludes file is not read, so the
/// app's own `.DS_Store` setting keeps control of dot files.
pub fn root_rules(root: &Path) -> Rules {
    let Some(repo) = find_git_root(root) else {
        return Rules::none();
    };

    let mut stack: Vec<Arc<Gitignore>> = Vec::new();
    let exclude = repo.join(".git").join("info").join("exclude");
    if exclude.is_file() {
        if let Some(gi) = build_one(&repo, &exclude) {
            if !gi.is_empty() {
                stack.push(Arc::new(gi));
            }
        }
    }

    let mut ancestors: Vec<PathBuf> = Vec::new();
    let mut current = root.parent();
    while let Some(dir) = current {
        ancestors.push(dir.to_path_buf());
        if dir == repo {
            break;
        }
        current = dir.parent();
    }
    for dir in ancestors.into_iter().rev() {
        let file = dir.join(".gitignore");
        if !file.is_file() {
            continue;
        }
        if let Some(gi) = build_one(&dir, &file) {
            if !gi.is_empty() {
                stack.push(Arc::new(gi));
            }
        }
    }

    Rules {
        enabled: true,
        stack: Arc::new(stack),
    }
}

/// Add the `.gitignore` in `dir`, which applies to the entries of `dir`.
pub fn descend(inherited: &Rules, dir: &Path) -> Rules {
    if !inherited.enabled {
        return inherited.clone();
    }
    let file = dir.join(".gitignore");
    if !file.is_file() {
        return inherited.clone();
    }
    let Some(gi) = build_one(dir, &file) else {
        return inherited.clone();
    };
    if gi.is_empty() {
        return inherited.clone();
    }
    let mut next = (*inherited.stack).clone();
    next.push(Arc::new(gi));
    Rules {
        enabled: true,
        stack: Arc::new(next),
    }
}

pub fn is_ignored(rules: &Rules, path: &Path, is_dir: bool) -> bool {
    if !rules.enabled {
        return false;
    }
    for rule in rules.stack.iter().rev() {
        match rule.matched(path, is_dir) {
            Match::Ignore(_) => return true,
            Match::Whitelist(_) => return false,
            Match::None => {}
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir() -> PathBuf {
        let base = std::env::temp_dir().join(format!("mdlite-gitignore-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn ignores_a_gitignored_folder_and_keeps_a_negated_file() {
        let base = temp_dir();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".gitignore"), "temp/\n!keep.md\n*.log\n").unwrap();
        fs::create_dir_all(base.join("temp/checkout")).unwrap();
        fs::write(base.join("temp/checkout/a.md"), "x").unwrap();
        fs::write(base.join("drop.log"), "x").unwrap();
        fs::write(base.join("keep.md"), "x").unwrap();

        let rules = descend(&root_rules(&base), &base);
        assert!(is_ignored(&rules, &base.join("temp"), true));
        assert!(is_ignored(&rules, &base.join("drop.log"), false));
        assert!(!is_ignored(&rules, &base.join("keep.md"), false));

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn a_nested_gitignore_overrides_the_one_above() {
        let base = temp_dir();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".gitignore"), "drafts/\n").unwrap();
        fs::create_dir_all(base.join("notes/drafts")).unwrap();
        fs::write(base.join("notes/.gitignore"), "!drafts/\n").unwrap();

        let root = descend(&root_rules(&base), &base);
        let notes = descend(&root, &base.join("notes"));
        assert!(is_ignored(&root, &base.join("notes/drafts"), true));
        assert!(!is_ignored(&notes, &base.join("notes/drafts"), true));

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn a_parent_gitignore_applies_when_the_root_is_a_subfolder() {
        let base = temp_dir();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".gitignore"), "temp/\n").unwrap();
        fs::create_dir_all(base.join("docs")).unwrap();
        fs::create_dir_all(base.join("docs/temp")).unwrap();

        let rules = descend(&root_rules(&base.join("docs")), &base.join("docs"));
        assert!(is_ignored(&rules, &base.join("docs/temp"), true));
        assert!(!is_ignored(&rules, &base.join("docs/note.md"), false));

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn a_folder_outside_a_git_repository_has_no_rules() {
        let base = temp_dir();
        fs::write(base.join(".gitignore"), "temp/\n").unwrap();
        fs::create_dir_all(base.join("temp")).unwrap();

        let rules = descend(&root_rules(&base), &base);
        assert!(!is_ignored(&rules, &base.join("temp"), true));

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn the_global_excludes_file_does_not_hide_ds_store() {
        let base = temp_dir();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".DS_Store"), "x").unwrap();

        let rules = descend(&root_rules(&base), &base);
        assert!(!is_ignored(&rules, &base.join(".DS_Store"), false));

        fs::remove_dir_all(&base).ok();
    }
}
