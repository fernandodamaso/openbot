cmake_minimum_required(VERSION 3.22.1)
project(openbot_tinyasr C)

add_library(tinyasr STATIC IMPORTED)
set_target_properties(tinyasr PROPERTIES
  IMPORTED_LOCATION "${OPENBOT_TINYASR_DIRECTORY}/${ANDROID_ABI}/libtinyasr.a"
  INTERFACE_INCLUDE_DIRECTORIES "${OPENBOT_TINYASR_DIRECTORY}/${ANDROID_ABI}/include")

add_library(openbot_tinyasr SHARED tinyasr_jni.c)
target_compile_options(openbot_tinyasr PRIVATE -Wall -Wextra -Werror -fvisibility=hidden)
target_link_options(openbot_tinyasr PRIVATE
  -Wl,--gc-sections
  -Wl,--exclude-libs,ALL
  -Wl,-z,max-page-size=16384)
target_link_libraries(openbot_tinyasr PRIVATE tinyasr m dl)
