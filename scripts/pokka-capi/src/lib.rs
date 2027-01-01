use pokka_core::{
    chunking, default_chunk_max_steps, short_chunk_silence_samples, ChunkAccumulator, GenParams,
    PokkaFrontend, Runtime, DEFAULT_FADE_SAMPLES, DEFAULT_MAX_PAUSE_SAMPLES, SAMPLE_RATE,
};
use std::collections::HashMap;
use std::ffi::{c_char, CStr};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::ptr;

const DEFAULT_TEMP: f32 = 0.25;
const DEFAULT_SEED: u64 = 470;
const DEFAULT_CHUNK_FRAMES: usize = 8;

pub struct PokkaHandle {
    runtime: Runtime,
    frontend: PokkaFrontend,
}

fn write_err(buf: *mut c_char, len: usize, msg: &str) {
    if buf.is_null() || len == 0 {
        return;
    }
    let bytes = msg.as_bytes();
    let copy_len = bytes.len().min(len - 1);
    unsafe {
        ptr::copy_nonoverlapping(bytes.as_ptr(), buf as *mut u8, copy_len);
        *(buf.add(copy_len)) = 0;
    }
}

unsafe fn cstr_to_str<'a>(ptr: *const c_char) -> Result<&'a str, String> {
    if ptr.is_null() {
        return Err("null string pointer".to_string());
    }
    CStr::from_ptr(ptr)
        .to_str()
        .map_err(|_| "invalid utf-8 string".to_string())
}

unsafe fn optional_cstr<'a>(ptr: *const c_char) -> Result<Option<&'a str>, String> {
    if ptr.is_null() {
        return Ok(None);
    }
    let s = CStr::from_ptr(ptr)
        .to_str()
        .map_err(|_| "invalid utf-8 string".to_string())?;
    Ok(if s.is_empty() { None } else { Some(s) })
}

#[no_mangle]
pub extern "C" fn pokka_sample_rate() -> u32 {
    SAMPLE_RATE as u32
}

#[no_mangle]
pub extern "C" fn pokka_load(
    bundle_dir: *const c_char,
    backend: *const c_char,
    err_buf: *mut c_char,
    err_len: usize,
) -> *mut PokkaHandle {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let dir = unsafe { cstr_to_str(bundle_dir)? };
        let chosen_backend = unsafe { optional_cstr(backend)? }.unwrap_or("auto");
        let runtime = Runtime::new(dir, true, chosen_backend)?;
        let frontend = PokkaFrontend::from_bundle_dir(dir)?;
        Ok::<PokkaHandle, String>(PokkaHandle { runtime, frontend })
    }));
    match result {
        Ok(Ok(handle)) => Box::into_raw(Box::new(handle)),
        Ok(Err(msg)) => {
            write_err(err_buf, err_len, &msg);
            ptr::null_mut()
        }
        Err(_) => {
            write_err(err_buf, err_len, "panic during pokka_load");
            ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "C" fn pokka_free(handle: *mut PokkaHandle) {
    if !handle.is_null() {
        let _ = catch_unwind(AssertUnwindSafe(|| unsafe {
            drop(Box::from_raw(handle));
        }));
    }
}

#[no_mangle]
pub extern "C" fn pokka_synthesize(
    handle: *const PokkaHandle,
    text: *const c_char,
    lang: *const c_char,
    voice: *const c_char,
    variety: *const c_char,
    out_len: *mut usize,
    out_sr: *mut u32,
    err_buf: *mut c_char,
    err_len: usize,
) -> *mut f32 {
    if handle.is_null() || out_len.is_null() || out_sr.is_null() {
        write_err(err_buf, err_len, "invalid arguments");
        return ptr::null_mut();
    }
    let result = catch_unwind(AssertUnwindSafe(|| {
        let engine = unsafe { &*handle };
        let text_str = unsafe { cstr_to_str(text)? };
        let lang_str = unsafe { cstr_to_str(lang)? };
        let voice_opt = unsafe { optional_cstr(voice)? };
        let variety_opt = unsafe { optional_cstr(variety)? };
        let eff_var = variety_opt.or((lang_str == "en").then_some("en-US"));
        let voice_key = voice_opt.unwrap_or(lang_str);
        let (_, v_lat) = engine.runtime.resolve_voice(voice_key, eff_var)?;
        let max_tok = chunking::default_max_tokens(lang_str);
        let mut encode_cache: HashMap<String, Vec<u32>> = HashMap::new();
        let plan = chunking::split_chunks(text_str, max_tok, true, 25, false, |s| {
            if let Some(ids) = encode_cache.get(s) {
                return Ok::<usize, String>(ids.len());
            }
            let ids = engine.frontend.encode(lang_str, s, eff_var);
            let len = ids.len();
            encode_cache.insert(s.to_string(), ids);
            Ok(len)
        })?;
        let mut acc = ChunkAccumulator::new(DEFAULT_FADE_SAMPLES, Some(DEFAULT_MAX_PAUSE_SAMPLES));
        let n_chunks = plan.len();
        for (ci, chunk) in plan.into_iter().enumerate() {
            let toks = match encode_cache.remove(&chunk.text) {
                Some(ids) => ids,
                None => engine.frontend.encode(lang_str, &chunk.text, eff_var),
            };
            if toks.is_empty() {
                continue;
            }
            let max_sil = short_chunk_silence_samples(&chunk.text, toks.len());
            let params = GenParams {
                temp: DEFAULT_TEMP,
                max_steps: default_chunk_max_steps(toks.len()),
                chunk_frames: DEFAULT_CHUNK_FRAMES,
                seed: DEFAULT_SEED + ci as u64,
                ..GenParams::default()
            };
            let (w_raw, _, _) =
                engine
                    .runtime
                    .synthesize_with_attn(&toks, v_lat, &params, max_sil, false)?;
            acc.push_chunk(&w_raw, None, &[], chunk.paragraph_end, ci + 1 == n_chunks);
        }
        Ok::<Vec<f32>, String>(acc.pcm)
    }));
    match result {
        Ok(Ok(mut pcm)) => {
            pcm.shrink_to_fit();
            let len = pcm.len();
            let ptr_out = if len == 0 {
                let raw = Box::into_raw(vec![0.0f32; 1].into_boxed_slice()) as *mut f32;
                unsafe {
                    *out_len = 0;
                    *out_sr = SAMPLE_RATE as u32;
                }
                raw
            } else {
                let boxed = pcm.into_boxed_slice();
                let raw = Box::into_raw(boxed) as *mut f32;
                unsafe {
                    *out_len = len;
                    *out_sr = SAMPLE_RATE as u32;
                }
                raw
            };
            ptr_out
        }
        Ok(Err(msg)) => {
            write_err(err_buf, err_len, &msg);
            ptr::null_mut()
        }
        Err(_) => {
            write_err(err_buf, err_len, "panic during pokka_synthesize");
            ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "C" fn pokka_copy_pcm(src: *const f32, dst: *mut f32, len: usize) {
    if src.is_null() || dst.is_null() || len == 0 {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| unsafe {
        ptr::copy_nonoverlapping(src, dst, len);
    }));
}

#[no_mangle]
pub extern "C" fn pokka_free_pcm(ptr_pcm: *mut f32, len: usize) {
    if ptr_pcm.is_null() {
        return;
    }
    let cap = if len == 0 { 1 } else { len };
    let _ = catch_unwind(AssertUnwindSafe(|| unsafe {
        drop(Box::from_raw(ptr::slice_from_raw_parts_mut(ptr_pcm, cap)));
    }));
}
