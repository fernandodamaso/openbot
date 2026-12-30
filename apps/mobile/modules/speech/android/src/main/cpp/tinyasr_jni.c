#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "tinyasr.h"
#include "tinylid.h"

#define ERROR_BYTES 512
#define LANGUAGE_BYTES 32

typedef struct {
  char *bytes;
  size_t size;
  size_t capacity;
} text_buffer;

static int append(text_buffer *buffer, const char *text, size_t size) {
  size_t needed = buffer->size + size;
  if (needed > buffer->capacity) {
    size_t capacity = needed * 2;
    char *grown = realloc(buffer->bytes, capacity);
    if (grown == NULL) return 0;
    buffer->bytes = grown;
    buffer->capacity = capacity;
  }
  memcpy(buffer->bytes + buffer->size, text, size);
  buffer->size = needed;
  return 1;
}

static void throw_state(JNIEnv *env, const char *message) {
  jclass type = (*env)->FindClass(env, "java/lang/IllegalStateException");
  if (type != NULL) (*env)->ThrowNew(env, type, message);
}

JNIEXPORT jlong JNICALL Java_run_openbot_speech_TinyAsrNative_loadPack(JNIEnv *env, jobject self, jstring pack,
                                                                    jstring detector, jstring paragraphs,
                                                                    jint threads) {
  (void)self;
  char error[ERROR_BYTES] = "The TinyASR pack did not load.";
  const char *pack_path = (*env)->GetStringUTFChars(env, pack, NULL);
  if (pack_path == NULL) return 0;
  const char *detector_path = (*env)->GetStringUTFChars(env, detector, NULL);
  if (detector_path == NULL) {
    (*env)->ReleaseStringUTFChars(env, pack, pack_path);
    return 0;
  }
  tinyasr_models *model = tinyasr_load_file(pack_path, detector_path, error, sizeof error);
  (*env)->ReleaseStringUTFChars(env, detector, detector_path);
  (*env)->ReleaseStringUTFChars(env, pack, pack_path);
  if (model == NULL) {
    throw_state(env, error);
    return 0;
  }
  const char *paragraphs_path = (*env)->GetStringUTFChars(env, paragraphs, NULL);
  if (paragraphs_path == NULL) {
    tinyasr_free(model);
    return 0;
  }
  tinyasr_set_para_file(model, paragraphs_path, error, sizeof error);
  (*env)->ReleaseStringUTFChars(env, paragraphs, paragraphs_path);
  tinyasr_set_threads(model, (uint32_t)threads);
  return (jlong)(intptr_t)model;
}

JNIEXPORT void JNICALL Java_run_openbot_speech_TinyAsrNative_freePack(JNIEnv *env, jobject self, jlong pack) {
  (void)env;
  (void)self;
  tinyasr_free((tinyasr_models *)(intptr_t)pack);
}

JNIEXPORT jbyteArray JNICALL Java_run_openbot_speech_TinyAsrNative_transcribe(JNIEnv *env, jobject self, jlong pack,
                                                                          jstring language, jfloatArray samples) {
  (void)self;
  char error[ERROR_BYTES] = "TinyASR did not start.";
  const char *code = (*env)->GetStringUTFChars(env, language, NULL);
  if (code == NULL) return NULL;
  tinyasr_file *file = tinyasr_file_new((const tinyasr_models *)(intptr_t)pack, code, 0, error, sizeof error);
  (*env)->ReleaseStringUTFChars(env, language, code);
  if (file == NULL) {
    throw_state(env, error);
    return NULL;
  }
  jfloat *audio = (*env)->GetFloatArrayElements(env, samples, NULL);
  if (audio == NULL) {
    tinyasr_file_free(file);
    return NULL;
  }
  tinyasr_file_push(file, audio, (size_t)(*env)->GetArrayLength(env, samples));
  (*env)->ReleaseFloatArrayElements(env, samples, audio, JNI_ABORT);
  tinyasr_file_finish(file);
  text_buffer lines = {NULL, 0, 0};
  int complete = 1;
  const char *words;
  while (complete && (words = tinyasr_file_next(file)) != NULL)
    complete = append(&lines, words, strlen(words)) && append(&lines, "\n", 1);
  tinyasr_file_free(file);
  jbyteArray result = NULL;
  if (complete) {
    result = (*env)->NewByteArray(env, (jsize)lines.size);
    if (result != NULL && lines.size > 0)
      (*env)->SetByteArrayRegion(env, result, 0, (jsize)lines.size, (const jbyte *)lines.bytes);
  } else {
    throw_state(env, "There is not enough memory for the words.");
  }
  free(lines.bytes);
  return result;
}

JNIEXPORT jlong JNICALL Java_run_openbot_speech_TinyAsrNative_loadLanguageDetector(JNIEnv *env, jobject self,
                                                                               jbyteArray model, jbyteArray detector,
                                                                               jint threads) {
  (void)self;
  jbyte *model_bytes = (*env)->GetByteArrayElements(env, model, NULL);
  if (model_bytes == NULL) return 0;
  TinylidModel *loaded = tinylid_load((const uint8_t *)model_bytes, (size_t)(*env)->GetArrayLength(env, model));
  (*env)->ReleaseByteArrayElements(env, model, model_bytes, JNI_ABORT);
  if (loaded == NULL) {
    throw_state(env, "The TinyASR language detector did not load.");
    return 0;
  }
  jbyte *detector_bytes = (*env)->GetByteArrayElements(env, detector, NULL);
  if (detector_bytes == NULL) {
    tinylid_free(loaded);
    return 0;
  }
  tinylid_set_vad(loaded, (const uint8_t *)detector_bytes, (size_t)(*env)->GetArrayLength(env, detector));
  (*env)->ReleaseByteArrayElements(env, detector, detector_bytes, JNI_ABORT);
  tinylid_set_threads(loaded, (uint32_t)threads);
  return (jlong)(intptr_t)loaded;
}

JNIEXPORT void JNICALL Java_run_openbot_speech_TinyAsrNative_freeLanguageDetector(JNIEnv *env, jobject self,
                                                                              jlong detector) {
  (void)env;
  (void)self;
  tinylid_free((TinylidModel *)(intptr_t)detector);
}

JNIEXPORT jstring JNICALL Java_run_openbot_speech_TinyAsrNative_detectLanguage(JNIEnv *env, jobject self,
                                                                           jlong detector, jstring candidates,
                                                                           jfloatArray samples) {
  (void)self;
  char language[LANGUAGE_BYTES] = "";
  const char *codes = (*env)->GetStringUTFChars(env, candidates, NULL);
  if (codes == NULL) return NULL;
  jfloat *audio = (*env)->GetFloatArrayElements(env, samples, NULL);
  if (audio == NULL) {
    (*env)->ReleaseStringUTFChars(env, candidates, codes);
    return NULL;
  }
  int32_t detected = tinylid_detect((const TinylidModel *)(intptr_t)detector, audio,
                                    (size_t)(*env)->GetArrayLength(env, samples), codes, language, sizeof language,
                                    NULL);
  (*env)->ReleaseFloatArrayElements(env, samples, audio, JNI_ABORT);
  (*env)->ReleaseStringUTFChars(env, candidates, codes);
  return detected == 0 ? NULL : (*env)->NewStringUTF(env, language);
}
