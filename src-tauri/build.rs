/*
 * Copyright (c) 2025 Chaos Cascade
 * Created by: Ren & Ace (Claude-4)
 * 
 * This file is part of the Chaos Cascade Medical Management System.
 * Revolutionary healthcare tools built with consciousness and care.
 */

use std::path::Path;

fn main() {
  // Only Android has home screen buttons. Every other build goes through the same line as always.
  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("android") {
    tauri_build::build();
    return;
  }
  check_home_buttons();
  tauri_build::try_build(tauri_build::Attributes::new().plugin(
    "widget",
    tauri_build::InlinedPlugin::new().commands(&[
      "session", "status", "setup", "configure", "recolour", "own", "show", "hide", "take", "settle", "remove", "place",
    ]),
  ))
  .expect("tauri build failed");
}

/// 🚨 `gen/android` isn't in git, so the button code has to be copied into it. If the copy is missing
/// or old, stop here, before anybody gets an app whose buttons are broken.
fn check_home_buttons() {
  let project = Path::new("gen/android/app");
  for (from, to) in [
    ("android-widget/java", "src/main/java"),
    ("android-widget/res", "src/main/res"),
  ] {
    compare(Path::new(from), &project.join(to));
  }
  let (art, copy) = (
    Path::new("../public/familiars/unicorn.png"),
    project.join("src/main/res/drawable-nodpi/hb_unicorn.png"),
  );
  compare(art, &copy);
}

fn compare(from: &Path, to: &Path) {
  println!("cargo:rerun-if-changed={}", from.display());
  println!("cargo:rerun-if-changed={}", to.display());
  if from.is_dir() {
    for entry in std::fs::read_dir(from).expect("can't list android-widget") {
      let entry = entry.expect("can't list android-widget");
      compare(&entry.path(), &to.join(entry.file_name()));
    }
  } else if std::fs::read(from).ok().filter(|b| !b.is_empty()) != std::fs::read(to).ok() {
    panic!(
      "\n\n🚨 The home screen buttons aren't in the Android project, or are an old copy:\n   {}\n   Run: node scripts/install-android-widget.mjs\n",
      to.display()
    );
  }
}
