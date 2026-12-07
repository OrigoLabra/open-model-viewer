// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
// distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

//! The pipe between `open-model-viewer --mcp` and the app: a unix socket in a folder of the user's own, a named pipe on
//! Windows. Only the same user on the same computer can open it; it is not a network port.

use std::io;

pub use imp::{Listener, Stream, connect, listen};

#[cfg(unix)]
mod imp {
    use std::fs;
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;

    use super::*;

    pub type Stream = UnixStream;

    pub struct Listener(UnixListener);

    /// `id` tells the app apart from others: its identifier.
    fn folder(id: &str) -> io::Result<PathBuf> {
        let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
        let home = || var("HOME").ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "HOME is not set"));
        let base = if cfg!(target_os = "macos") {
            home()?.join("Library/Application Support")
        } else if let Some(dir) = var("XDG_RUNTIME_DIR").filter(|d| d.is_dir()) {
            dir
        } else {
            home()?.join(".local/share")
        };
        Ok(base.join(id).join("mcp"))
    }

    pub fn connect(id: &str) -> io::Result<Stream> {
        UnixStream::connect(folder(id)?.join("pipe"))
    }

    pub fn listen(id: &str) -> io::Result<Listener> {
        let dir = folder(id)?;
        // nobody else gets into the folder, so nobody else gets to the socket
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir)?;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        let path = dir.join("pipe");
        if path.exists() {
            if UnixStream::connect(&path).is_ok() {
                return Err(io::Error::new(io::ErrorKind::AddrInUse, "another app has the pipe"));
            }
            // left by an app that did not end as it should
            fs::remove_file(&path)?;
        }
        let listener = UnixListener::bind(&path)?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
        Ok(Listener(listener))
    }

    impl Listener {
        pub fn accept(&self) -> io::Result<Stream> {
            Ok(self.0.accept()?.0)
        }
    }
}

#[cfg(windows)]
mod imp {
    use interprocess::local_socket::{GenericNamespaced, ListenerOptions, Name, prelude::*};
    use interprocess::os::windows::local_socket::ListenerOptionsExt;
    use interprocess::os::windows::security_descriptor::SecurityDescriptor;

    use super::*;

    pub type Stream = LocalSocketStream;

    pub struct Listener(LocalSocketListener);

    /// The names are the computer's, so each user has their own.
    fn name(id: &str) -> io::Result<Name<'static>> {
        let user = std::env::var("USERNAME").unwrap_or_default();
        format!("{id}.{user}.mcp").to_ns_name::<GenericNamespaced>()
    }

    pub fn connect(id: &str) -> io::Result<Stream> {
        LocalSocketStream::connect(name(id)?)
    }

    pub fn listen(id: &str) -> io::Result<Listener> {
        // its owner and nobody else (by default everybody could read it); clients of other computers are refused
        let owner = SecurityDescriptor::deserialize(widestring::u16cstr!("D:P(A;;GA;;;OW)"))?;
        let options = ListenerOptions::new().name(name(id)?).security_descriptor(owner);
        Ok(Listener(options.create_sync()?))
    }

    impl Listener {
        pub fn accept(&self) -> io::Result<Stream> {
            self.0.accept()
        }
    }
}
