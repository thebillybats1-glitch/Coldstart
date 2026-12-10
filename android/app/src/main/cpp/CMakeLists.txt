cmake_minimum_required(VERSION 3.22.1)
project(sinhaline_whisper LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_library(log-lib log)
find_library(android-lib android)

set(WHISPER_CPP_DIR "${CMAKE_CURRENT_SOURCE_DIR}/whisper.cpp")

add_library(sinhaline_whisper SHARED
    whisper_jni.cpp
)

if(EXISTS "${WHISPER_CPP_DIR}/CMakeLists.txt")
    message(STATUS "[sinhaline_whisper] Found whisper.cpp at ${WHISPER_CPP_DIR}; enabling full NDK build.")

    set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
    set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
    set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
    set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
    set(GGML_NATIVE OFF CACHE BOOL "" FORCE)

    if(ANDROID_ABI STREQUAL "arm64-v8a")
        # Enable ARMv8.2 FP16 + dotprod acceleration on modern Android phones
        set(CMAKE_C_FLAGS "${CMAKE_C_FLAGS} -O3 -march=armv8.2-a+fp16+dotprod")
        set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -O3 -march=armv8.2-a+fp16+dotprod")
    else()
        set(CMAKE_C_FLAGS "${CMAKE_C_FLAGS} -O3")
        set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -O3")
    endif()

    add_subdirectory("${WHISPER_CPP_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/whisper_build")

    target_compile_definitions(sinhaline_whisper PRIVATE SINHALINE_HAS_WHISPER_CPP=1)
    target_include_directories(sinhaline_whisper PRIVATE
        "${WHISPER_CPP_DIR}/include"
        "${WHISPER_CPP_DIR}/ggml/include"
    )
    target_link_libraries(sinhaline_whisper
        whisper
        ${android-lib}
        ${log-lib}
    )
else()
    message(WARNING "[sinhaline_whisper] whisper.cpp not found at ${WHISPER_CPP_DIR}. Building JNI stub (clone whisper.cpp before release APK build).")
    target_compile_definitions(sinhaline_whisper PRIVATE SINHALINE_HAS_WHISPER_CPP=0)
    target_link_libraries(sinhaline_whisper
        ${android-lib}
        ${log-lib}
    )
endif()
