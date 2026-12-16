cmake_minimum_required(VERSION 3.22.1)
project(zeroapply_llm)

set(CMAKE_BUILD_TYPE Release CACHE STRING "" FORCE)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Baseline arm64-v8a SIMD flags handled cleanly via ggml-cpu + KleidiAI runtime dispatch
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_CURL OFF CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_CPU_REPACK ON CACHE BOOL "" FORCE)
set(GGML_LTO OFF CACHE BOOL "" FORCE)

if(CMAKE_ANDROID_ARCH_ABI STREQUAL "arm64-v8a")
    set(GGML_CPU_ARM_ARCH "armv8.2-a+dotprod+fp16" CACHE STRING "" FORCE)
    set(GGML_CPU_KLEIDIAI ON CACHE BOOL "" FORCE)
endif()

add_subdirectory(llama.cpp llama_build)

add_library(zeroapply_llm SHARED zeroapply_llm_jni.cpp)

if(CMAKE_ANDROID_ARCH_ABI STREQUAL "arm64-v8a")
    target_compile_options(zeroapply_llm PRIVATE
        -O3 -DNDEBUG -march=armv8.2-a+dotprod+fp16 -ffast-math -fno-finite-math-only -fvisibility=hidden
    )
else()
    target_compile_options(zeroapply_llm PRIVATE -O3 -DNDEBUG -fvisibility=hidden)
endif()

target_include_directories(zeroapply_llm PRIVATE
    llama.cpp/include
    llama.cpp/ggml/include
)

find_library(log-lib log)

target_link_libraries(zeroapply_llm
    llama
    ${log-lib}
)
