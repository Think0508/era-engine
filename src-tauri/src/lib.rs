use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

/// 外部 mod 根目录：应用数据目录下的 `mods/`（可写，不随安装目录被覆盖）。
fn mods_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("无法解析应用数据目录：{e}"))?
    .join("mods");
  fs::create_dir_all(&dir).map_err(|e| format!("创建 mods 目录失败（{}）：{e}", dir.display()))?;
  Ok(dir)
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), String> {
  let entries = fs::read_dir(dir).map_err(|e| format!("读取目录失败（{}）：{e}", dir.display()))?;
  for entry in entries {
    let entry = entry.map_err(|e| format!("读取目录项失败：{e}"))?;
    let path = entry.path();
    if path.is_dir() {
      collect_files(root, &path, out)?;
    } else if path.is_file() {
      let rel = path.strip_prefix(root).map_err(|e| format!("路径越界：{e}"))?;
      let posix = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/");
      out.push(posix);
    }
  }
  Ok(())
}

/// 返回外部 mod 根目录（JS 侧仅用于展示/打开目录，不参与读写路径拼接）。
#[tauri::command]
fn mods_dir(app: tauri::AppHandle) -> Result<String, String> {
  Ok(mods_root(&app)?.to_string_lossy().to_string())
}

/// 列出 mods 根目录下全部文件（相对 POSIX 路径，已排序）。
#[tauri::command]
fn list_mod_files(app: tauri::AppHandle) -> Result<Vec<String>, String> {
  let root = mods_root(&app)?;
  let mut out = Vec::new();
  collect_files(&root, &root, &mut out)?;
  out.sort();
  Ok(out)
}

/// 读取 mods 根目录下的相对路径；不存在 → None。规范化后必须仍在根目录内（防 `..`/符号链接越界）。
#[tauri::command]
fn read_mod_file(app: tauri::AppHandle, rel: String) -> Result<Option<String>, String> {
  let root = mods_root(&app)?;
  let root_canon = root.canonicalize().map_err(|e| format!("规范化 mods 根目录失败：{e}"))?;
  let candidate = root.join(&rel);
  let canon = match candidate.canonicalize() {
    Ok(p) => p,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
    Err(e) => return Err(format!("规范化路径失败（{rel}）：{e}")),
  };
  if !canon.starts_with(&root_canon) {
    return Err(format!("拒绝越界路径：{rel}"));
  }
  match fs::read_to_string(&canon) {
    Ok(text) => Ok(Some(text)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(format!("读取文件失败（{rel}）：{e}")),
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![mods_dir, list_mod_files, read_mod_file])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
