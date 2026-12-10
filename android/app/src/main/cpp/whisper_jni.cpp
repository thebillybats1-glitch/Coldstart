#include <jni.h>
#include <android/log.h>
#include <cstdint>
#include <string>
#include <vector>

#if SINHALINE_HAS_WHISPER_CPP
#include "whisper.h"
#endif

#define LOG_TAG "SinhalineWhisperJNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

extern "C" {

JNIEXPORT jboolean JNICALL
Java_lk_sinhaline_app_stt_WhisperNativeBridge_isWhisperCppLinked(
    JNIEnv* /* env */,
    jobject /* thiz */
) {
#if SINHALINE_HAS_WHISPER_CPP
    return JNI_TRUE;
#else
    return JNI_FALSE;
#endif
}

JNIEXPORT jlong JNICALL
Java_lk_sinhaline_app_stt_WhisperNativeBridge_initContext(
    JNIEnv* env,
    jobject /* thiz */,
    jstring model_path_jstr
) {
#if SINHALINE_HAS_WHISPER_CPP
    if (model_path_jstr == nullptr) {
        return 0;
    }
    const char* model_path = env->GetStringUTFChars(model_path_jstr, nullptr);
    if (model_path == nullptr) {
        return 0;
    }

    LOGI("Loading whisper.cpp model from %s", model_path);
    struct whisper_context_params cparams = whisper_context_default_params();
    cparams.use_gpu = false; // CPU NEON/FP16 on Android ARM64

    struct whisper_context* ctx = whisper_init_from_file_with_params(model_path, cparams);
    env->ReleaseStringUTFChars(model_path_jstr, model_path);

    if (ctx == nullptr) {
        LOGE("whisper_init_from_file_with_params returned null");
        return 0;
    }
    return reinterpret_cast<jlong>(ctx);
#else
    (void) env;
    (void) model_path_jstr;
    LOGE("initContext called while built without whisper.cpp source");
    return 0;
#endif
}

JNIEXPORT void JNICALL
Java_lk_sinhaline_app_stt_WhisperNativeBridge_freeContext(
    JNIEnv* /* env */,
    jobject /* thiz */,
    jlong context_ptr
) {
#if SINHALINE_HAS_WHISPER_CPP
    if (context_ptr == 0) {
        return;
    }
    auto* ctx = reinterpret_cast<struct whisper_context*>(context_ptr);
    whisper_free(ctx);
    LOGI("Freed whisper.cpp context");
#else
    (void) context_ptr;
#endif
}

JNIEXPORT jstring JNICALL
Java_lk_sinhaline_app_stt_WhisperNativeBridge_transcribePcm(
    JNIEnv* env,
    jobject /* thiz */,
    jlong context_ptr,
    jfloatArray pcm_samples_arr,
    jstring language_jstr,
    jint threads
) {
#if SINHALINE_HAS_WHISPER_CPP
    if (context_ptr == 0 || pcm_samples_arr == nullptr) {
        return env->NewStringUTF("");
    }

    auto* ctx = reinterpret_cast<struct whisper_context*>(context_ptr);
    const jsize n_samples = env->GetArrayLength(pcm_samples_arr);
    if (n_samples <= 0) {
        return env->NewStringUTF("");
    }

    jfloat* pcm_data = env->GetFloatArrayElements(pcm_samples_arr, nullptr);
    if (pcm_data == nullptr) {
        return env->NewStringUTF("");
    }

    std::string lang = "si";
    if (language_jstr != nullptr) {
        const char* lang_chars = env->GetStringUTFChars(language_jstr, nullptr);
        if (lang_chars != nullptr) {
            if (lang_chars[0] != '\0') {
                lang = lang_chars;
            }
            env->ReleaseStringUTFChars(language_jstr, lang_chars);
        }
    }

    struct whisper_full_params wparams = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    wparams.n_threads = threads > 0 ? static_cast<int>(threads) : 4;
    wparams.language = lang.c_str();
    wparams.translate = false;
    wparams.print_realtime = false;
    wparams.print_progress = false;
    wparams.print_timestamps = false;
    wparams.print_special = false;
    wparams.no_timestamps = true;
    wparams.no_context = true;
    wparams.single_segment = false;
    wparams.suppress_blank = true;
    wparams.suppress_nst = true;

    const int rc = whisper_full(ctx, wparams, pcm_data, static_cast<int>(n_samples));
    env->ReleaseFloatArrayElements(pcm_samples_arr, pcm_data, JNI_ABORT);

    if (rc != 0) {
        LOGE("whisper_full failed with code %d", rc);
        return env->NewStringUTF("");
    }

    const int n_segments = whisper_full_n_segments(ctx);
    std::string transcript;
    for (int i = 0; i < n_segments; ++i) {
        const char* seg_text = whisper_full_get_segment_text(ctx, i);
        if (seg_text != nullptr) {
            transcript += seg_text;
        }
    }

    return env->NewStringUTF(transcript.c_str());
#else
    (void) context_ptr;
    (void) pcm_samples_arr;
    (void) language_jstr;
    (void) threads;
    return env->NewStringUTF("");
#endif
}

} // extern "C"
