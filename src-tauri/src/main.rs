// Prevents an extra console window from appearing on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Delegate immediately to the shared library entry point in `src/lib.rs`.
    lapbook_lib::run();
}
