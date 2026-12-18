use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::gitignore::{self, Rules};
use crate::paths::{is_ignored, relative};

const MAX_ENTRIES: usize = 20_000;

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub size: u64,
    pub mtime: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
    /// True when a `.gitignore` rule covers this entry or a parent folder.
    #[serde(skip_serializing_if = "is_false")]
    pub ignored: bool,
}

pub struct BuiltTree {
    pub nodes: Vec<TreeNode>,
    pub truncated: bool,
}

pub fn millis(time: std::time::SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

struct RawNode {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
    mtime: u64,
    ignored: bool,
    children: Vec<usize>,
}

fn name_key(name: &str) -> (String, String) {
    (name.to_lowercase(), name.to_string())
}

fn sort_nodes(nodes: &mut [TreeNode]) {
    nodes.sort_by(|a, b| {
        if a.kind != b.kind {
            return if a.kind == "dir" {
                std::cmp::Ordering::Less
            } else {
                std::cmp::Ordering::Greater
            };
        }
        a.name.to_lowercase().cmp(&b.name.to_lowercase())
    });
}

pub fn build_tree(root: &Path, hide_ds_store: bool, skip_ignored: bool) -> BuiltTree {
    build_tree_with_limit(root, hide_ds_store, skip_ignored, MAX_ENTRIES)
}

/// Walk level by level, sorted by name, so the entry budget is spent on shallow
/// folders first. A depth-first walk that hits the budget inside one deep folder
/// would drop the rest of the root in directory-listing order, and that order
/// shifts whenever files change on disk (for example on a git branch switch).
/// `.gitignore` rules are computed on the way down, like ripgrep does. With
/// `skip_ignored` the walk leaves ignored entries out entirely; otherwise it
/// keeps them, flags them and carries the flag to every descendant so a folder
/// that is ignored as a whole still hides all its children.
fn build_tree_with_limit(
    root: &Path,
    hide_ds_store: bool,
    skip_ignored: bool,
    limit: usize,
) -> BuiltTree {
    let mut budget = limit;
    let mut truncated = false;
    let mut nodes: Vec<RawNode> = Vec::new();
    let mut top: Vec<usize> = Vec::new();
    let mut queue: VecDeque<(PathBuf, Option<usize>, Rules, bool)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), None, gitignore::root_rules(root), false));

    'walk: while let Some((dir, parent, inherited, inherited_ignored)) = queue.pop_front() {
        let rules = gitignore::descend(&inherited, &dir);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut entries: Vec<fs::DirEntry> = entries.flatten().collect();
        entries.sort_by_cached_key(|entry| name_key(&entry.file_name().to_string_lossy()));

        for entry in entries {
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => continue,
            };
            if file_type.is_symlink() {
                continue;
            }

            let name = entry.file_name().to_string_lossy().to_string();
            if hide_ds_store && name == ".DS_Store" {
                continue;
            }

            let path = entry.path();
            let rel = relative(root, &path);
            if is_ignored(&rel) {
                continue;
            }

            let is_dir = file_type.is_dir();
            if !is_dir && !file_type.is_file() {
                continue;
            }
            let ignored = inherited_ignored || gitignore::is_ignored(&rules, &path, is_dir);
            if skip_ignored && ignored {
                continue;
            }

            let metadata = match entry.metadata() {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            if budget == 0 {
                truncated = true;
                break 'walk;
            }
            let mtime = metadata.modified().map(millis).unwrap_or(0);
            let size = if is_dir { 0 } else { metadata.len() };

            budget -= 1;
            let index = nodes.len();
            nodes.push(RawNode {
                name,
                path: rel,
                is_dir,
                size,
                mtime,
                ignored,
                children: Vec::new(),
            });
            match parent {
                Some(parent) => nodes[parent].children.push(index),
                None => top.push(index),
            }
            if is_dir {
                queue.push_back((path, Some(index), rules.clone(), ignored));
            }
        }
    }

    let mut out: Vec<TreeNode> = top
        .iter()
        .map(|index| assemble(&nodes, *index))
        .collect();
    sort_nodes(&mut out);
    BuiltTree {
        nodes: out,
        truncated,
    }
}

fn assemble(nodes: &[RawNode], index: usize) -> TreeNode {
    let node = &nodes[index];
    if !node.is_dir {
        return TreeNode {
            name: node.name.clone(),
            path: node.path.clone(),
            kind: "file".to_string(),
            size: node.size,
            mtime: node.mtime,
            children: None,
            ignored: node.ignored,
        };
    }

    let mut children: Vec<TreeNode> = node
        .children
        .iter()
        .map(|child| assemble(nodes, *child))
        .collect();
    sort_nodes(&mut children);
    let child_mtime = children.iter().map(|child| child.mtime).max().unwrap_or(0);
    TreeNode {
        name: node.name.clone(),
        path: node.path.clone(),
        kind: "dir".to_string(),
        size: 0,
        mtime: node.mtime.max(child_mtime),
        children: Some(children),
        ignored: node.ignored,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir() -> PathBuf {
        let base = std::env::temp_dir().join(format!("mdlite-tree-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        base
    }

    fn names(nodes: &[TreeNode]) -> Vec<&str> {
        nodes.iter().map(|node| node.name.as_str()).collect()
    }

    #[test]
    fn walks_directories_and_keeps_dot_entries() {
        let base = temp_dir();
        fs::create_dir_all(base.join("docs")).unwrap();
        fs::write(base.join("docs/a.md"), "# a").unwrap();
        fs::create_dir_all(base.join("docs/.drafts")).unwrap();
        fs::write(base.join("docs/.drafts/b.md"), "# b").unwrap();
        fs::write(base.join(".hidden"), "x").unwrap();
        fs::write(base.join(".DS_Store"), "x").unwrap();
        fs::write(base.join("docs/.DS_Store"), "x").unwrap();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".git/config"), "x").unwrap();

        let built = build_tree(&base, true, false);
        let tree = built.nodes;
        assert!(!built.truncated);
        assert_eq!(tree.len(), 2);
        assert_eq!(tree[0].name, "docs");
        assert_eq!(tree[0].kind, "dir");
        let children = tree[0].children.as_ref().unwrap();
        assert_eq!(children.len(), 2);
        assert_eq!(children[0].path, "docs/.drafts");
        assert_eq!(children[1].path, "docs/a.md");
        assert_eq!(tree[1].name, ".hidden");

        let shown = build_tree(&base, false, false).nodes;
        assert!(shown.iter().any(|node| node.name == ".DS_Store"));
        assert!(shown[0]
            .children
            .as_ref()
            .unwrap()
            .iter()
            .any(|node| node.name == ".DS_Store"));

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn spends_the_entry_budget_on_shallow_entries_first() {
        let base = temp_dir();
        fs::create_dir_all(base.join("notes")).unwrap();
        fs::write(base.join("notes/a.md"), "# a").unwrap();
        fs::write(base.join("notes/b.md"), "# b").unwrap();
        let deep = base.join("junk/l1/l2/l3");
        fs::create_dir_all(&deep).unwrap();
        for index in 0..40 {
            fs::write(deep.join(format!("f{index:02}.md")), "x").unwrap();
        }

        // Depth 1: junk, notes. Depth 2: junk/l1, notes/a.md, notes/b.md.
        // Depth 3: junk/l1/l2. Depth 4: junk/l1/l2/l3. Depth 5: one junk file.
        let built = build_tree_with_limit(&base, true, false, 8);
        let tree = built.nodes;
        assert!(built.truncated);
        let notes = tree.iter().find(|node| node.name == "notes").unwrap();
        assert_eq!(names(notes.children.as_ref().unwrap()), vec!["a.md", "b.md"]);

        let mut junk = tree.iter().find(|node| node.name == "junk").unwrap();
        for level in ["l1", "l2", "l3"] {
            let children = junk.children.as_ref().unwrap();
            assert_eq!(children.len(), 1);
            assert_eq!(children[0].name, level);
            junk = &children[0];
        }
        let files = junk.children.as_ref().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "f00.md");

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn does_not_report_truncation_when_the_budget_fits_exactly() {
        let base = temp_dir();
        fs::create_dir_all(base.join("notes")).unwrap();
        fs::write(base.join("notes/a.md"), "x").unwrap();
        fs::create_dir_all(base.join("empty")).unwrap();

        let built = build_tree_with_limit(&base, true, false, 3);
        assert_eq!(names(&built.nodes), vec!["empty", "notes"]);
        assert!(!built.truncated);

        let cut = build_tree_with_limit(&base, true, false, 2);
        assert!(cut.truncated);

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn flags_gitignored_entries_and_skips_them_when_asked() {
        let base = temp_dir();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::write(base.join(".gitignore"), "temp/\n*.log\n").unwrap();
        fs::create_dir_all(base.join("temp/checkout")).unwrap();
        fs::write(base.join("temp/checkout/a.md"), "x").unwrap();
        fs::create_dir_all(base.join("docs")).unwrap();
        fs::write(base.join("docs/.gitignore"), "drafts/\n").unwrap();
        fs::create_dir_all(base.join("docs/drafts")).unwrap();
        fs::write(base.join("docs/drafts/b.md"), "x").unwrap();
        fs::write(base.join("docs/keep.md"), "x").unwrap();
        fs::write(base.join("drop.log"), "x").unwrap();

        let kept = build_tree(&base, true, false).nodes;
        assert_eq!(names(&kept), vec!["docs", "temp", ".gitignore", "drop.log"]);
        assert!(!kept[0].ignored);
        assert!(kept[1].ignored);
        assert!(!kept[2].ignored);
        assert!(kept[3].ignored);
        let checkout = kept[1].children.as_ref().unwrap()[0]
            .children
            .as_ref()
            .unwrap()[0]
            .clone();
        assert_eq!(checkout.path, "temp/checkout/a.md");
        assert!(checkout.ignored);
        let docs = kept.iter().find(|node| node.name == "docs").unwrap();
        assert_eq!(
            names(docs.children.as_ref().unwrap()),
            vec!["drafts", ".gitignore", "keep.md"]
        );
        assert!(docs.children.as_ref().unwrap()[0].ignored);
        assert!(!docs.children.as_ref().unwrap()[2].ignored);

        let skipped = build_tree(&base, true, true).nodes;
        assert_eq!(names(&skipped), vec!["docs", ".gitignore"]);
        let docs = skipped.iter().find(|node| node.name == "docs").unwrap();
        assert_eq!(
            names(docs.children.as_ref().unwrap()),
            vec![".gitignore", "keep.md"]
        );

        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn keeps_a_directory_mtime_as_the_newest_child() {
        let base = temp_dir();
        fs::create_dir_all(base.join("docs")).unwrap();
        fs::write(base.join("docs/a.md"), "x").unwrap();

        let tree = build_tree(&base, true, false).nodes;
        let dir = &tree[0];
        let child = &dir.children.as_ref().unwrap()[0];
        assert!(dir.mtime >= child.mtime);

        fs::remove_dir_all(&base).ok();
    }
}
