cmake_minimum_required(VERSION 3.25)
project(sandshot VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

include(FetchContent)

find_package(Vulkan REQUIRED)
find_package(SDL3 REQUIRED)
find_package(SQLite3 REQUIRED)
find_program(GLSLC_EXECUTABLE glslc REQUIRED)

if(TARGET SQLite3::SQLite3)
    set(SANDSHOT_SQLITE_TARGET SQLite3::SQLite3)
else()
    set(SANDSHOT_SQLITE_TARGET SQLite::SQLite3)
endif()

# --- Third-party dependencies via FetchContent (pinned tags) ---
FetchContent_Declare(
    vk-bootstrap
    GIT_REPOSITORY https://github.com/charles-lunarg/vk-bootstrap.git
    GIT_TAG v1.4.363
    GIT_SHALLOW TRUE
)

FetchContent_Declare(
    vma
    GIT_REPOSITORY https://github.com/GPUOpen-LibrariesAndSDKs/VulkanMemoryAllocator.git
    GIT_TAG v3.3.0
    GIT_SHALLOW TRUE
)

FetchContent_Declare(
    glm
    GIT_REPOSITORY https://github.com/g-truc/glm.git
    GIT_TAG 1.0.3
    GIT_SHALLOW TRUE
)

FetchContent_Declare(
    imgui
    GIT_REPOSITORY https://github.com/ocornut/imgui.git
    GIT_TAG v1.93.1
    GIT_SHALLOW TRUE
)

set(GLM_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(GLM_BUILD_INSTALL OFF CACHE BOOL "" FORCE)
set(VMA_BUILD_DOCUMENTATION OFF CACHE BOOL "" FORCE)
set(VMA_BUILD_SAMPLE OFF CACHE BOOL "" FORCE)
set(VMA_BUILD_SAMPLE_SHADERS OFF CACHE BOOL "" FORCE)

FetchContent_MakeAvailable(vk-bootstrap vma glm imgui)

# --- Dear ImGui static library (SDL3 + Vulkan Dynamic Rendering) ---
add_library(imgui STATIC
    ${imgui_SOURCE_DIR}/imgui.cpp
    ${imgui_SOURCE_DIR}/imgui_draw.cpp
    ${imgui_SOURCE_DIR}/imgui_tables.cpp
    ${imgui_SOURCE_DIR}/imgui_widgets.cpp
    ${imgui_SOURCE_DIR}/backends/imgui_impl_sdl3.cpp
    ${imgui_SOURCE_DIR}/backends/imgui_impl_vulkan.cpp
)
target_include_directories(imgui PUBLIC
    ${imgui_SOURCE_DIR}
    ${imgui_SOURCE_DIR}/backends
)
target_link_libraries(imgui PUBLIC SDL3::SDL3 Vulkan::Vulkan)

# --- GLSL 460 -> SPIR-V shader compilation ---
set(SHADER_SRC_DIR ${CMAKE_SOURCE_DIR}/shaders)
set(SHADER_BIN_DIR ${CMAKE_BINARY_DIR}/shaders)

set(SANDSHOT_SHADER_FILES
    sim/terrain_init.comp
    sim/jfa_sdf.comp
    sim/fluid_inject.comp
    sim/fluid_advect.comp
    sim/fluid_vorticity.comp
    sim/fluid_divergence.comp
    sim/fluid_pressure.comp
    sim/fluid_gradient.comp
    sim/sand_ca.comp
    sim/particles.comp
    render/sprite_bake.comp
    render/composite.comp
    render/bloom_h.comp
    render/bloom_v.comp
)

set(SANDSHOT_SPV_OUTPUTS "")
foreach(SHADER_REL ${SANDSHOT_SHADER_FILES})
    set(SHADER_IN "${SHADER_SRC_DIR}/${SHADER_REL}")
    set(SHADER_OUT "${SHADER_BIN_DIR}/${SHADER_REL}.spv")
    get_filename_component(SHADER_OUT_DIR "${SHADER_OUT}" DIRECTORY)
    add_custom_command(
        OUTPUT "${SHADER_OUT}"
        COMMAND ${CMAKE_COMMAND} -E make_directory "${SHADER_OUT_DIR}"
        COMMAND "${GLSLC_EXECUTABLE}" --target-env=vulkan1.3 -O -I "${SHADER_SRC_DIR}" "${SHADER_IN}" -o "${SHADER_OUT}"
        DEPENDS "${SHADER_IN}" "${SHADER_SRC_DIR}/common/types.glsl"
        COMMENT "Compiling GLSL -> SPIR-V: ${SHADER_REL}"
        VERBATIM
    )
    list(APPEND SANDSHOT_SPV_OUTPUTS "${SHADER_OUT}")
endforeach()

add_custom_target(sandshot_shaders DEPENDS ${SANDSHOT_SPV_OUTPUTS})

# --- Production executable (C++20 + Vulkan 1.3 + SDL3 + ImGui + SQLite3) ---
add_executable(sandshot
    src/main.cpp
    src/core/score_db.cpp
    src/game/world.cpp
    src/audio/sound_engine.cpp
    src/vk/vma_impl.cpp
    src/vk/vulkan_engine.cpp
    src/ui/hud.cpp
)
add_dependencies(sandshot sandshot_shaders)
target_include_directories(sandshot PRIVATE ${CMAKE_SOURCE_DIR}/src)
target_link_libraries(sandshot PRIVATE
    SDL3::SDL3
    ${SANDSHOT_SQLITE_TARGET}
    Vulkan::Vulkan
    vk-bootstrap::vk-bootstrap
    GPUOpen::VulkanMemoryAllocator
    glm::glm
    imgui
)
target_compile_definitions(sandshot PRIVATE
    SANDSHOT_SHADER_DIR="${SHADER_BIN_DIR}"
)
option(SANDSHOT_WERROR "Treat compiler warnings as errors" OFF)

target_compile_options(sandshot PRIVATE
    -Wall -Wextra -Wpedantic
    $<$<BOOL:${SANDSHOT_WERROR}>:-Werror>
)
set_source_files_properties(src/vk/vma_impl.cpp PROPERTIES
    COMPILE_OPTIONS "-w"
)

# --- Unit tests for SQLite score persistence (CPU-only, headless) ---
enable_testing()
add_executable(score_db_tests
    tests/score_db_test.cpp
    src/core/score_db.cpp
)
target_include_directories(score_db_tests PRIVATE ${CMAKE_SOURCE_DIR}/src)
target_link_libraries(score_db_tests PRIVATE
    ${SANDSHOT_SQLITE_TARGET}
    glm::glm
)
target_compile_options(score_db_tests PRIVATE
    -Wall -Wextra -Wpedantic
    $<$<BOOL:${SANDSHOT_WERROR}>:-Werror>
)
add_test(NAME score_db_tests COMMAND score_db_tests)

# --- Unit tests for ArenaWorld gameplay mechanics (CPU-only, headless) ---
add_executable(gameplay_tests
    tests/gameplay_test.cpp
    src/game/world.cpp
)
target_include_directories(gameplay_tests PRIVATE ${CMAKE_SOURCE_DIR}/src)
target_link_libraries(gameplay_tests PRIVATE glm::glm)
target_compile_options(gameplay_tests PRIVATE
    -Wall -Wextra -Wpedantic
    $<$<BOOL:${SANDSHOT_WERROR}>:-Werror>
)
add_test(NAME gameplay_tests COMMAND gameplay_tests)
