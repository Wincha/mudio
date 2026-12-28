//! Las bibliotecas de Linux que se buscan al usarlas: donde no estén, mudio abre igual.

use std::ffi::{c_char, c_int, c_void};

unsafe extern "C" {
    pub fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    pub fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
}

/// Una biblioteca del sistema, con sus funciones, que se busca al usarla.
#[macro_export]
macro_rules! library {
    ($file:literal: $($name:ident($($arg:ty),*) -> $ret:ty;)*) => {
        struct Library { $($name: unsafe extern "C" fn($($arg),*) -> $ret),* }
        impl Library {
            fn load() -> Option<Self> {
                const NOW: std::ffi::c_int = 2;
                // SAFETY: son nombres de C, y las firmas, las suyas.
                unsafe {
                    let library = $crate::system::dlopen($file.as_ptr(), NOW);
                    if library.is_null() {
                        return None;
                    }
                    Some(Library { $($name: {
                        let f = $crate::system::dlsym(library, concat!(stringify!($name), "\0").as_ptr().cast());
                        if f.is_null() {
                            return None;
                        }
                        std::mem::transmute::<*mut std::ffi::c_void, unsafe extern "C" fn($($arg),*) -> $ret>(f)
                    }),* })
                }
            }
        }
    };
}
