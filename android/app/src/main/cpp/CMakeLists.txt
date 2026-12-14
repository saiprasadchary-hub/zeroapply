cmake_minimum_required(VERSION 3.22.1)
project(zeroapply_llm)

set(CMAKE_BUILD_TYPE Release CACHE STRING "" FORCE)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(CMAKE_ANDROID_ARCH_ABI STREQUAL "arm64-v8a")
    add_compile_options(-O3 -DNDEBUG -march=armv8.2-a+dotprod+fp16 -ffast-math -fno-finite-math-only)
else()
    add_compile_options(-O3 -DNDEBUG)
endif()

# Build llama.cpp as static libraries for Android without tools/examples/tests
set(LLAMA_BUILD_COMMON ON CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_CURL OFF CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)

add_subdirectory(llama.cpp llama_build)

add_library(zeroapply_llm SHARED zeroapply_llm_jni.cpp)

target_include_directories(zeroapply_llm PRIVATE
    llama.cpp/include
    llama.cpp/ggml/include
)

find_library(log-lib log)

target_link_libraries(zeroapply_llm
    llama
    ${log-lib}
)
