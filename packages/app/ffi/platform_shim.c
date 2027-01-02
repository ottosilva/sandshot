// Minimal stateless C11 ABI bindings for SDL3, Vulkan 1.3, and FreeType2.
// All game logic, audio DSP, SQLite persistence, simulation scheduling, UI layout,
// and rendering orchestration live in pure Blood (.blood).

#include <SDL3/SDL.h>
#include <SDL3/SDL_vulkan.h>
#include <vulkan/vulkan.h>
#include <ft2build.h>
#include FT_FREETYPE_H

#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <sys/stat.h>
#include <errno.h>
#include <unistd.h>

// ============================================================================
// Shared ABI Structs (exact @repr(C) layout mirrored in platform.blood)
// ============================================================================

typedef struct SandEvent {
    uint32_t kind;     // 0=none, 1=quit, 2=resized, 3=key_down, 4=mouse_down, 5=mouse_up, 6=wheel, 7=text_input
    int32_t scancode;
    int32_t repeat;
    int32_t button;
    float x;
    float y;
    float wheel_y;
    uint32_t text_len;
    uint8_t text[16];
} SandEvent;

typedef struct SandGlyph {
    float u0, v0, u1, v1;
    float w, h;
    float xoff, yoff;
    float xadvance;
    uint32_t valid;
} SandGlyph;

typedef struct SandUiVertex {
    float x, y;
    float u, v;
    uint32_t rgba;
    uint32_t mode;
} SandUiVertex;

typedef struct SandVkImage {
    VkImage image;
    VkImageView view;
    VkDeviceMemory memory;
    VkFormat format;
    uint32_t width;
    uint32_t height;
} SandVkImage;

typedef struct SandVkBuffer {
    VkBuffer buffer;
    VkDeviceMemory memory;
    void* mapped;
    uint64_t size;
} SandVkBuffer;

#define SAND_FIF 2
#define SAND_TIMESTAMPS 9
#define SAND_MAX_SWAPCHAIN 8
#define SAND_MAX_UI_VERTS 16384
#define SAND_COMPUTE_PIPES 14

typedef struct SandVkFrame {
    VkCommandPool cmd_pool;
    VkCommandBuffer cmd;
    VkSemaphore image_available;
    VkFence in_flight;
    VkQueryPool timestamp_pool;
    int submitted_once;

    VkDeviceMemory host_pool_mem;
    void* host_pool_mapped;
    SandVkBuffer params_ubo;
    SandVkBuffer emitter_ssbo;
    SandVkBuffer entity_ssbo;
    SandVkBuffer hitbox_ssbo;
    SandVkBuffer ui_vbo;
    VkDescriptorSet sim_set;
} SandVkFrame;

typedef struct SandVkContext {
    SDL_Window* window;
    VkInstance instance;
    VkDebugUtilsMessengerEXT debug_messenger;
    VkSurfaceKHR surface;
    VkPhysicalDevice phys;
    VkDevice device;
    VkQueue queue;
    uint32_t queue_family;
    float timestamp_period_ns;
    char gpu_name[256];
    uint32_t validation_errors;

    VkSwapchainKHR swapchain;
    VkFormat swapchain_format;
    uint32_t swapchain_w;
    uint32_t swapchain_h;
    uint32_t swapchain_count;
    VkImage swapchain_images[SAND_MAX_SWAPCHAIN];
    VkImageView swapchain_views[SAND_MAX_SWAPCHAIN];
    VkSemaphore render_finished[SAND_MAX_SWAPCHAIN];
    uint32_t last_swap_idx;
    int swapchain_supports_transfer_src;
    int vsync;

    SandVkFrame frames[SAND_FIF];
    VkCommandPool imm_pool;
    VkCommandBuffer imm_cmd;
    VkFence imm_fence;

    VkPipelineCache pipeline_cache;
    int pipelines_built;

    VkSampler linear_sampler;
    VkDescriptorPool sim_desc_pool;
    VkDescriptorSetLayout sim_set_layout;
    VkPipelineLayout sim_pipe_layout;
    VkPipeline compute_pipes[SAND_COMPUTE_PIPES];

    // Simulation resources (18 images sub-allocated in pooled VkDeviceMemory + right-sized particle SSBO)
    SandVkImage sim_images[18];
    VkDeviceMemory sim_img_pools[4];
    uint32_t sim_img_pool_count;
    VkDeviceMemory atlas_img_pools[2];
    uint32_t atlas_img_pool_count;
    int atlases_transitioned;
    SandVkBuffer particle_ssbo;
    uint32_t particle_capacity;

    // 2D UI overlay resources (Zero ImGui!)
    SandVkImage ui_atlas_img;
    VkDescriptorPool ui_desc_pool;
    VkDescriptorSetLayout ui_set_layout;
    VkDescriptorSet ui_desc_set;
    VkPipelineLayout ui_pipe_layout;
    VkPipeline ui_pipeline;
} SandVkContext;

// ============================================================================
// SDL3 Window, Input, Perf Clock & Push Audio
// ============================================================================

int32_t sand_sdl_init(int32_t audio_frames) {
    char buf[32];
    snprintf(buf, sizeof(buf), "%d", audio_frames > 0 ? audio_frames : 256);
    SDL_SetHint(SDL_HINT_AUDIO_DEVICE_SAMPLE_FRAMES, buf);
    if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO)) {
        fprintf(stderr, "[SDL3] SDL_Init failed: %s\n", SDL_GetError());
        return 0;
    }
    return 1;
}

void sand_sdl_quit(void) {
    SDL_Quit();
}

uint64_t sand_sdl_create_window(const char* title, int32_t w, int32_t h, int32_t resizable, int32_t fullscreen) {
    SDL_WindowFlags flags = SDL_WINDOW_VULKAN | SDL_WINDOW_HIGH_PIXEL_DENSITY;
    if (resizable) flags |= SDL_WINDOW_RESIZABLE;
    if (fullscreen) flags |= SDL_WINDOW_FULLSCREEN;
    SDL_Window* win = SDL_CreateWindow(title, w, h, flags);
    if (!win) {
        fprintf(stderr, "[SDL3] SDL_CreateWindow failed: %s\n", SDL_GetError());
        return 0;
    }
    return (uint64_t)(uintptr_t)win;
}

void sand_sdl_destroy_window(uint64_t win_h) {
    SDL_Window* win = (SDL_Window*)(uintptr_t)win_h;
    if (win) SDL_DestroyWindow(win);
}

void sand_sdl_set_fullscreen(uint64_t win_h, int32_t enabled) {
    SDL_Window* win = (SDL_Window*)(uintptr_t)win_h;
    if (win) SDL_SetWindowFullscreen(win, enabled != 0);
}

void sand_sdl_get_window_size(uint64_t win_h, int32_t* out_w, int32_t* out_h) {
    SDL_Window* win = (SDL_Window*)(uintptr_t)win_h;
    int w = 1280, h = 720;
    if (win) SDL_GetWindowSize(win, &w, &h);
    *out_w = w;
    *out_h = h;
}

void sand_sdl_get_window_pixel_size(uint64_t win_h, int32_t* out_w, int32_t* out_h) {
    SDL_Window* win = (SDL_Window*)(uintptr_t)win_h;
    int w = 1280, h = 720;
    if (win) SDL_GetWindowSizeInPixels(win, &w, &h);
    *out_w = w;
    *out_h = h;
}

void sand_sdl_start_text_input(uint64_t win_h) {
    SDL_Window* win = (SDL_Window*)(uintptr_t)win_h;
    if (win) SDL_StartTextInput(win);
}

void sand_sdl_stop_text_input(uint64_t win_h) {
    SDL_Window* win = (SDL_Window*)(uintptr_t)win_h;
    if (win) SDL_StopTextInput(win);
}

int32_t sand_sdl_poll_event(SandEvent* out) {
    memset(out, 0, sizeof(*out));
    SDL_Event ev;
    while (SDL_PollEvent(&ev)) {
        switch (ev.type) {
            case SDL_EVENT_QUIT:
                out->kind = 1u;
                return 1;
            case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
            case SDL_EVENT_WINDOW_RESIZED:
                out->kind = 2u;
                return 1;
            case SDL_EVENT_KEY_DOWN:
                out->kind = 3u;
                out->scancode = (int32_t)ev.key.scancode;
                out->repeat = ev.key.repeat ? 1 : 0;
                return 1;
            case SDL_EVENT_MOUSE_BUTTON_DOWN:
                out->kind = 4u;
                out->button = (int32_t)ev.button.button;
                out->x = ev.button.x;
                out->y = ev.button.y;
                return 1;
            case SDL_EVENT_MOUSE_BUTTON_UP:
                out->kind = 5u;
                out->button = (int32_t)ev.button.button;
                out->x = ev.button.x;
                out->y = ev.button.y;
                return 1;
            case SDL_EVENT_MOUSE_WHEEL:
                out->kind = 6u;
                out->wheel_y = ev.wheel.y;
                return 1;
            case SDL_EVENT_TEXT_INPUT: {
                out->kind = 7u;
                const char* txt = ev.text.text;
                if (txt) {
                    size_t n = strlen(txt);
                    if (n > 15) n = 15;
                    memcpy(out->text, txt, n);
                    out->text_len = (uint32_t)n;
                }
                return 1;
            }
            default:
                break;
        }
    }
    return 0;
}

uint32_t sand_sdl_get_mouse_state(float* out_x, float* out_y) {
    float x = 0.0f, y = 0.0f;
    SDL_MouseButtonFlags btns = SDL_GetMouseState(&x, &y);
    *out_x = x;
    *out_y = y;
    return (uint32_t)btns;
}

int32_t sand_sdl_is_key_down(int32_t scancode) {
    int num_keys = 0;
    const bool* kb = SDL_GetKeyboardState(&num_keys);
    if (!kb || scancode < 0 || scancode >= num_keys) return 0;
    return kb[scancode] ? 1 : 0;
}

uint64_t sand_sdl_perf_counter(void) {
    return (uint64_t)SDL_GetPerformanceCounter();
}

uint64_t sand_sdl_perf_freq(void) {
    return (uint64_t)SDL_GetPerformanceFrequency();
}

void sand_sdl_delay_ns(uint64_t ns) {
    if (ns > 0) SDL_DelayNS(ns);
}

uint64_t sand_sdl_audio_open(int32_t sample_rate) {
    SDL_AudioSpec spec;
    memset(&spec, 0, sizeof(spec));
    spec.format = SDL_AUDIO_F32;
    spec.channels = 2;
    spec.freq = sample_rate;
    SDL_AudioStream* stream = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec, NULL, NULL);
    if (!stream) {
        fprintf(stderr, "[Audio] SDL_OpenAudioDeviceStream failed: %s\n", SDL_GetError());
        return 0;
    }
    SDL_ResumeAudioStreamDevice(stream);
    return (uint64_t)(uintptr_t)stream;
}

void sand_sdl_audio_close(uint64_t stream_h) {
    SDL_AudioStream* stream = (SDL_AudioStream*)(uintptr_t)stream_h;
    if (stream) SDL_DestroyAudioStream(stream);
}

int32_t sand_sdl_audio_queued_bytes(uint64_t stream_h) {
    SDL_AudioStream* stream = (SDL_AudioStream*)(uintptr_t)stream_h;
    if (!stream) return 0;
    return (int32_t)SDL_GetAudioStreamQueued(stream);
}

int32_t sand_sdl_audio_put(uint64_t stream_h, const float* samples, int32_t float_count) {
    SDL_AudioStream* stream = (SDL_AudioStream*)(uintptr_t)stream_h;
    if (!stream || !samples || float_count <= 0) return 0;
    return SDL_PutAudioStreamData(stream, samples, float_count * (int32_t)sizeof(float)) ? 1 : 0;
}

// ============================================================================
// FreeType2 Dual-Tier Font Atlas Baker (1024x512 R8: UI 22px + Title 44px)
// Packs ASCII 32..126 + Spanish Latin-1 161..255 (skips unused C1 127..160)
// ============================================================================

static void bake_tier(
    FT_Library ft,
    const char* path,
    uint32_t px_h,
    uint32_t y_start,
    uint32_t y_limit,
    uint32_t atlas_w,
    uint32_t atlas_h,
    uint8_t* pixels,
    SandGlyph* glyphs
) {
    FT_Face face = NULL;
    if (FT_New_Face(ft, path, 0, &face) != 0) return;
    FT_Set_Pixel_Sizes(face, 0, px_h);

    uint32_t pen_x = 2;
    uint32_t pen_y = y_start + 2;
    uint32_t row_h = 0;

    for (uint32_t cp = 32; cp < 256; ++cp) {
        if (cp >= 127 && cp <= 160) continue;
        if (FT_Load_Char(face, cp, FT_LOAD_RENDER) != 0) continue;
        FT_GlyphSlot g = face->glyph;
        uint32_t bw = g->bitmap.width;
        uint32_t bh = g->bitmap.rows;

        if (pen_x + bw + 2 >= atlas_w) {
            pen_x = 2;
            pen_y += row_h + 2;
            row_h = 0;
        }
        if (pen_y + bh + 2 >= y_limit) break;

        for (uint32_t r = 0; r < bh; ++r) {
            const uint8_t* src = g->bitmap.buffer + r * (uint32_t)g->bitmap.pitch;
            uint8_t* dst = pixels + (pen_y + r) * atlas_w + pen_x;
            memcpy(dst, src, bw);
        }

        SandGlyph* sg = &glyphs[cp];
        sg->u0 = (float)pen_x / (float)atlas_w;
        sg->v0 = (float)pen_y / (float)atlas_h;
        sg->u1 = (float)(pen_x + bw) / (float)atlas_w;
        sg->v1 = (float)(pen_y + bh) / (float)atlas_h;
        sg->w = (float)bw;
        sg->h = (float)bh;
        sg->xoff = (float)g->bitmap_left;
        sg->yoff = (float)(-(int32_t)g->bitmap_top);
        sg->xadvance = (float)(g->advance.x >> 6);
        sg->valid = 1u;

        pen_x += bw + 2;
        if (bh > row_h) row_h = bh;
    }

    FT_Done_Face(face);
}

int32_t sand_ft_bake_dual_atlas(
    const char* ui_font_path,
    uint32_t ui_px,
    const char* title_font_path,
    uint32_t title_px,
    uint32_t atlas_w,
    uint32_t atlas_h,
    uint8_t* out_pixels,
    SandGlyph* out_ui_glyphs,
    SandGlyph* out_title_glyphs
) {
    memset(out_pixels, 0, (size_t)atlas_w * (size_t)atlas_h);
    memset(out_ui_glyphs, 0, 256 * sizeof(SandGlyph));
    memset(out_title_glyphs, 0, 256 * sizeof(SandGlyph));

    FT_Library ft = NULL;
    if (FT_Init_FreeType(&ft) != 0) return 0;

    // UI 22px needs ~78px height; Title 44px needs ~300px height -> 5/16 split (160 + 352 at 512h)
    uint32_t split_y = (atlas_h * 5) / 16;
    bake_tier(ft, ui_font_path, ui_px, 0, split_y, atlas_w, atlas_h, out_pixels, out_ui_glyphs);
    bake_tier(ft, title_font_path, title_px, split_y, atlas_h, atlas_w, atlas_h, out_pixels, out_title_glyphs);

    FT_Done_FreeType(ft);
    return 1;
}

// ============================================================================
// Vulkan 1.3 Helpers (Zero vk-bootstrap, Zero VMA, Validation Errors: 0!)
// ============================================================================

static uint32_t find_mem_type(VkPhysicalDevice phys, uint32_t type_bits, VkMemoryPropertyFlags props) {
    VkPhysicalDeviceMemoryProperties mp;
    vkGetPhysicalDeviceMemoryProperties(phys, &mp);
    for (uint32_t i = 0; i < mp.memoryTypeCount; ++i) {
        if ((type_bits & (1u << i)) && ((mp.memoryTypes[i].propertyFlags & props) == props)) {
            return i;
        }
    }
    return UINT32_MAX;
}

static int vk_create_buffer(SandVkContext* c, uint64_t size, VkBufferUsageFlags usage, int host_visible, SandVkBuffer* out) {
    memset(out, 0, sizeof(*out));
    out->size = size;
    VkBufferCreateInfo bi = {0};
    bi.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
    bi.size = size;
    bi.usage = usage;
    bi.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
    if (vkCreateBuffer(c->device, &bi, NULL, &out->buffer) != VK_SUCCESS) return 0;

    VkMemoryRequirements req;
    vkGetBufferMemoryRequirements(c->device, out->buffer, &req);

    VkMemoryPropertyFlags flags = host_visible
        ? (VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT)
        : VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
    uint32_t mt = find_mem_type(c->phys, req.memoryTypeBits, flags);
    if (mt == UINT32_MAX && !host_visible) {
        mt = find_mem_type(c->phys, req.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
    }
    if (mt == UINT32_MAX) return 0;

    VkMemoryAllocateInfo ai = {0};
    ai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
    ai.allocationSize = req.size;
    ai.memoryTypeIndex = mt;
    if (vkAllocateMemory(c->device, &ai, NULL, &out->memory) != VK_SUCCESS) return 0;
    if (vkBindBufferMemory(c->device, out->buffer, out->memory, 0) != VK_SUCCESS) return 0;
    if (host_visible) {
        if (vkMapMemory(c->device, out->memory, 0, size, 0, &out->mapped) != VK_SUCCESS) return 0;
    }
    return 1;
}

static void vk_destroy_buffer(SandVkContext* c, SandVkBuffer* b) {
    if (b->mapped && b->memory) {
        vkUnmapMemory(c->device, b->memory);
        b->mapped = NULL;
    }
    if (b->buffer) {
        vkDestroyBuffer(c->device, b->buffer, NULL);
        b->buffer = VK_NULL_HANDLE;
    }
    if (b->memory) {
        vkFreeMemory(c->device, b->memory, NULL);
        b->memory = VK_NULL_HANDLE;
    }
    b->size = 0;
}

static int vk_create_image2d(SandVkContext* c, uint32_t w, uint32_t h, VkFormat fmt, VkImageUsageFlags usage, SandVkImage* out) {
    memset(out, 0, sizeof(*out));
    out->format = fmt;
    out->width = w;
    out->height = h;

    VkImageCreateInfo ii = {0};
    ii.sType = VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO;
    ii.imageType = VK_IMAGE_TYPE_2D;
    ii.format = fmt;
    ii.extent.width = w;
    ii.extent.height = h;
    ii.extent.depth = 1;
    ii.mipLevels = 1;
    ii.arrayLayers = 1;
    ii.samples = VK_SAMPLE_COUNT_1_BIT;
    ii.tiling = VK_IMAGE_TILING_OPTIMAL;
    ii.usage = usage;
    ii.initialLayout = VK_IMAGE_LAYOUT_UNDEFINED;
    if (vkCreateImage(c->device, &ii, NULL, &out->image) != VK_SUCCESS) return 0;

    VkMemoryRequirements req;
    vkGetImageMemoryRequirements(c->device, out->image, &req);
    uint32_t mt = find_mem_type(c->phys, req.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT);
    if (mt == UINT32_MAX) mt = find_mem_type(c->phys, req.memoryTypeBits, 0);
    if (mt == UINT32_MAX) return 0;

    VkMemoryAllocateInfo ai = {0};
    ai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
    ai.allocationSize = req.size;
    ai.memoryTypeIndex = mt;
    if (vkAllocateMemory(c->device, &ai, NULL, &out->memory) != VK_SUCCESS) return 0;
    if (vkBindImageMemory(c->device, out->image, out->memory, 0) != VK_SUCCESS) return 0;

    VkImageViewCreateInfo vi = {0};
    vi.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
    vi.image = out->image;
    vi.viewType = VK_IMAGE_VIEW_TYPE_2D;
    vi.format = fmt;
    vi.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    vi.subresourceRange.levelCount = 1;
    vi.subresourceRange.layerCount = 1;
    if (vkCreateImageView(c->device, &vi, NULL, &out->view) != VK_SUCCESS) return 0;
    return 1;
}

static uint64_t align_up_u64(uint64_t v, uint64_t align) {
    if (align <= 1) return v;
    return (v + align - 1ULL) & ~(align - 1ULL);
}

static int get_pipeline_cache_path(char* out, size_t cap, int create_dirs) {
    const char* xdg = getenv("XDG_CACHE_HOME");
    char dir[512];
    if (xdg && xdg[0] != '\0') {
        if (create_dirs) (void)mkdir(xdg, 0755);
        snprintf(dir, sizeof(dir), "%s/blood-sandshot", xdg);
    } else {
        const char* home = getenv("HOME");
        if (!home || home[0] == '\0') return 0;
        char cache_root[512];
        snprintf(cache_root, sizeof(cache_root), "%s/.cache", home);
        if (create_dirs) (void)mkdir(cache_root, 0755);
        snprintf(dir, sizeof(dir), "%s/blood-sandshot", cache_root);
    }
    if (create_dirs) (void)mkdir(dir, 0755);
    int n = snprintf(out, cap, "%s/vk_pipeline.cache", dir);
    return (n > 0 && (size_t)n < cap);
}

static void load_pipeline_cache(SandVkContext* c) {
    char path[600];
    void* blob = NULL;
    size_t blob_sz = 0;
    if (get_pipeline_cache_path(path, sizeof(path), 0)) {
        FILE* fp = fopen(path, "rb");
        if (fp) {
            if (fseek(fp, 0, SEEK_END) == 0) {
                long len = ftell(fp);
                if (len > 0 && len < 64L * 1024L * 1024L) {
                    rewind(fp);
                    blob = malloc((size_t)len);
                    if (blob) {
                        if (fread(blob, 1, (size_t)len, fp) == (size_t)len) {
                            blob_sz = (size_t)len;
                        } else {
                            free(blob);
                            blob = NULL;
                        }
                    }
                }
            }
            fclose(fp);
        }
    }
    VkPipelineCacheCreateInfo pci = {0};
    pci.sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO;
    pci.initialDataSize = blob_sz;
    pci.pInitialData = blob;
    (void)vkCreatePipelineCache(c->device, &pci, NULL, &c->pipeline_cache);
    free(blob);
}

static void save_and_destroy_pipeline_cache(SandVkContext* c) {
    if (!c->pipeline_cache) return;
    if (c->pipelines_built) {
        size_t sz = 0;
        if (vkGetPipelineCacheData(c->device, c->pipeline_cache, &sz, NULL) == VK_SUCCESS && sz > 0 && sz < 64ULL * 1024ULL * 1024ULL) {
            void* data = malloc(sz);
            if (data) {
                if (vkGetPipelineCacheData(c->device, c->pipeline_cache, &sz, data) == VK_SUCCESS && sz > 0) {
                    char path[600], tmp_path[640];
                    if (get_pipeline_cache_path(path, sizeof(path), 1)) {
                        snprintf(tmp_path, sizeof(tmp_path), "%s.tmp.%d", path, (int)getpid());
                        FILE* fp = fopen(tmp_path, "wb");
                        if (fp) {
                            if (fwrite(data, 1, sz, fp) == sz && fflush(fp) == 0) {
                                fclose(fp);
                                (void)rename(tmp_path, path);
                            } else {
                                fclose(fp);
                                (void)remove(tmp_path);
                            }
                        }
                    }
                }
                free(data);
            }
        }
    }
    vkDestroyPipelineCache(c->device, c->pipeline_cache, NULL);
    c->pipeline_cache = VK_NULL_HANDLE;
}

typedef struct SandImgSpec {
    uint32_t w;
    uint32_t h;
    VkFormat fmt;
    VkImageUsageFlags usage;
} SandImgSpec;

// Sub-allocates a batch of optimal 2D images into the minimum number of VkDeviceMemory pools (usually 1!)
static int vk_create_image2d_batch(
    SandVkContext* c,
    const SandImgSpec* specs,
    uint32_t count,
    SandVkImage* out_imgs,
    VkDeviceMemory* out_pools,
    uint32_t max_pools,
    uint32_t* out_pool_count
) {
    *out_pool_count = 0;
    VkMemoryRequirements reqs[24];
    uint32_t mem_types[24];
    uint64_t offsets[24];
    uint32_t pool_mtypes[4];
    uint64_t pool_sizes[4];
    uint32_t num_pools = 0;

    for (uint32_t i = 0; i < count; ++i) {
        memset(&out_imgs[i], 0, sizeof(SandVkImage));
        out_imgs[i].format = specs[i].fmt;
        out_imgs[i].width = specs[i].w;
        out_imgs[i].height = specs[i].h;

        VkImageCreateInfo ii = {0};
        ii.sType = VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO;
        ii.imageType = VK_IMAGE_TYPE_2D;
        ii.format = specs[i].fmt;
        ii.extent.width = specs[i].w;
        ii.extent.height = specs[i].h;
        ii.extent.depth = 1;
        ii.mipLevels = 1;
        ii.arrayLayers = 1;
        ii.samples = VK_SAMPLE_COUNT_1_BIT;
        ii.tiling = VK_IMAGE_TILING_OPTIMAL;
        ii.usage = specs[i].usage;
        ii.initialLayout = VK_IMAGE_LAYOUT_UNDEFINED;
        if (vkCreateImage(c->device, &ii, NULL, &out_imgs[i].image) != VK_SUCCESS) return 0;

        vkGetImageMemoryRequirements(c->device, out_imgs[i].image, &reqs[i]);
        uint32_t mt = find_mem_type(c->phys, reqs[i].memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT);
        if (mt == UINT32_MAX) mt = find_mem_type(c->phys, reqs[i].memoryTypeBits, 0);
        if (mt == UINT32_MAX) return 0;
        mem_types[i] = mt;

        uint32_t p_idx = UINT32_MAX;
        for (uint32_t p = 0; p < num_pools; ++p) {
            if (pool_mtypes[p] == mt) {
                p_idx = p;
                break;
            }
        }
        if (p_idx == UINT32_MAX) {
            if (num_pools >= max_pools) return 0;
            p_idx = num_pools++;
            pool_mtypes[p_idx] = mt;
            pool_sizes[p_idx] = 0;
        }
        offsets[i] = align_up_u64(pool_sizes[p_idx], reqs[i].alignment);
        pool_sizes[p_idx] = offsets[i] + reqs[i].size;
    }

    for (uint32_t p = 0; p < num_pools; ++p) {
        VkMemoryAllocateInfo ai = {0};
        ai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
        ai.allocationSize = pool_sizes[p];
        ai.memoryTypeIndex = pool_mtypes[p];
        if (vkAllocateMemory(c->device, &ai, NULL, &out_pools[p]) != VK_SUCCESS) return 0;
        (*out_pool_count)++;
    }

    for (uint32_t i = 0; i < count; ++i) {
        uint32_t p_idx = 0;
        for (uint32_t p = 0; p < num_pools; ++p) {
            if (pool_mtypes[p] == mem_types[i]) {
                p_idx = p;
                break;
            }
        }
        if (vkBindImageMemory(c->device, out_imgs[i].image, out_pools[p_idx], offsets[i]) != VK_SUCCESS) return 0;

        VkImageViewCreateInfo vi = {0};
        vi.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
        vi.image = out_imgs[i].image;
        vi.viewType = VK_IMAGE_VIEW_TYPE_2D;
        vi.format = specs[i].fmt;
        vi.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        vi.subresourceRange.levelCount = 1;
        vi.subresourceRange.layerCount = 1;
        if (vkCreateImageView(c->device, &vi, NULL, &out_imgs[i].view) != VK_SUCCESS) return 0;
    }
    return 1;
}

// Sub-allocates all 5 per-frame host-visible buffers into 1 single persistently mapped VkDeviceMemory!
static int vk_create_frame_host_buffers(SandVkContext* c, SandVkFrame* f) {
    SandVkBuffer* bufs[5] = { &f->params_ubo, &f->emitter_ssbo, &f->entity_ssbo, &f->hitbox_ssbo, &f->ui_vbo };
    const uint64_t sizes[5] = {
        304ULL,
        48ULL * 256ULL,
        32ULL * 1024ULL,
        16ULL * 1024ULL,
        sizeof(SandUiVertex) * SAND_MAX_UI_VERTS
    };
    const VkBufferUsageFlags usages[5] = {
        VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT,
        VK_BUFFER_USAGE_STORAGE_BUFFER_BIT,
        VK_BUFFER_USAGE_STORAGE_BUFFER_BIT,
        VK_BUFFER_USAGE_STORAGE_BUFFER_BIT,
        VK_BUFFER_USAGE_VERTEX_BUFFER_BIT
    };
    VkMemoryRequirements reqs[5];
    uint64_t offsets[5];
    uint32_t common_bits = 0xFFFFFFFFu;
    uint64_t total_sz = 0;

    for (int i = 0; i < 5; ++i) {
        memset(bufs[i], 0, sizeof(SandVkBuffer));
        bufs[i]->size = sizes[i];
        VkBufferCreateInfo bi = {0};
        bi.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
        bi.size = sizes[i];
        bi.usage = usages[i];
        bi.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
        if (vkCreateBuffer(c->device, &bi, NULL, &bufs[i]->buffer) != VK_SUCCESS) return 0;
        vkGetBufferMemoryRequirements(c->device, bufs[i]->buffer, &reqs[i]);
        common_bits &= reqs[i].memoryTypeBits;
        offsets[i] = align_up_u64(total_sz, reqs[i].alignment);
        total_sz = offsets[i] + reqs[i].size;
    }

    uint32_t mt = find_mem_type(c->phys, common_bits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
    if (mt == UINT32_MAX) return 0;

    VkMemoryAllocateInfo ai = {0};
    ai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
    ai.allocationSize = total_sz;
    ai.memoryTypeIndex = mt;
    if (vkAllocateMemory(c->device, &ai, NULL, &f->host_pool_mem) != VK_SUCCESS) return 0;
    if (vkMapMemory(c->device, f->host_pool_mem, 0, total_sz, 0, &f->host_pool_mapped) != VK_SUCCESS) return 0;

    for (int i = 0; i < 5; ++i) {
        if (vkBindBufferMemory(c->device, bufs[i]->buffer, f->host_pool_mem, offsets[i]) != VK_SUCCESS) return 0;
        bufs[i]->mapped = (uint8_t*)f->host_pool_mapped + offsets[i];
    }
    return 1;
}

static void vk_destroy_frame_host_buffers(SandVkContext* c, SandVkFrame* f) {
    SandVkBuffer* bufs[5] = { &f->params_ubo, &f->emitter_ssbo, &f->entity_ssbo, &f->hitbox_ssbo, &f->ui_vbo };
    for (int i = 0; i < 5; ++i) {
        bufs[i]->mapped = NULL;
        if (bufs[i]->buffer) {
            vkDestroyBuffer(c->device, bufs[i]->buffer, NULL);
            bufs[i]->buffer = VK_NULL_HANDLE;
        }
        bufs[i]->size = 0;
    }
    if (f->host_pool_mapped && f->host_pool_mem) {
        vkUnmapMemory(c->device, f->host_pool_mem);
        f->host_pool_mapped = NULL;
    }
    if (f->host_pool_mem) {
        vkFreeMemory(c->device, f->host_pool_mem, NULL);
        f->host_pool_mem = VK_NULL_HANDLE;
    }
}

static void vk_destroy_image(SandVkContext* c, SandVkImage* img) {
    if (img->view) {
        vkDestroyImageView(c->device, img->view, NULL);
        img->view = VK_NULL_HANDLE;
    }
    if (img->image) {
        vkDestroyImage(c->device, img->image, NULL);
        img->image = VK_NULL_HANDLE;
    }
    if (img->memory) {
        vkFreeMemory(c->device, img->memory, NULL);
        img->memory = VK_NULL_HANDLE;
    }
}

static void cmd_img_barrier(
    VkCommandBuffer cmd, VkImage img,
    VkImageLayout old_l, VkImageLayout new_l,
    VkPipelineStageFlags2 src_s, VkAccessFlags2 src_a,
    VkPipelineStageFlags2 dst_s, VkAccessFlags2 dst_a
) {
    VkImageMemoryBarrier2 b = {0};
    b.sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER_2;
    b.srcStageMask = src_s;
    b.srcAccessMask = src_a;
    b.dstStageMask = dst_s;
    b.dstAccessMask = dst_a;
    b.oldLayout = old_l;
    b.newLayout = new_l;
    b.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.image = img;
    b.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    b.subresourceRange.levelCount = 1;
    b.subresourceRange.layerCount = 1;
    VkDependencyInfo dep = {0};
    dep.sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO;
    dep.imageMemoryBarrierCount = 1;
    dep.pImageMemoryBarriers = &b;
    vkCmdPipelineBarrier2(cmd, &dep);
}

static VKAPI_ATTR VkBool32 VKAPI_CALL debug_cb(
    VkDebugUtilsMessageSeverityFlagBitsEXT severity,
    VkDebugUtilsMessageTypeFlagsEXT type,
    const VkDebugUtilsMessengerCallbackDataEXT* data,
    void* user_data
) {
    (void)type;
    if (severity >= VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT) {
        SandVkContext* c = (SandVkContext*)user_data;
        if (severity >= VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT && c) {
            c->validation_errors++;
        }
        const char* tag = (severity >= VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT) ? "ERROR" : "WARN";
        fprintf(stderr, "[Vulkan Validation %s] %s\n", tag, data ? data->pMessage : "(null)");
    }
    return VK_FALSE;
}

static int create_swapchain_internal(SandVkContext* c) {
    int win_w = 1280, win_h = 720;
    SDL_GetWindowSizeInPixels(c->window, &win_w, &win_h);
    if (win_w < 64) win_w = 64;
    if (win_h < 64) win_h = 64;

    VkSurfaceCapabilitiesKHR caps;
    if (vkGetPhysicalDeviceSurfaceCapabilitiesKHR(c->phys, c->surface, &caps) != VK_SUCCESS) return 0;

    uint32_t fmt_count = 0;
    vkGetPhysicalDeviceSurfaceFormatsKHR(c->phys, c->surface, &fmt_count, NULL);
    VkSurfaceFormatKHR* fmts = (VkSurfaceFormatKHR*)malloc(sizeof(VkSurfaceFormatKHR) * (fmt_count > 0 ? fmt_count : 1));
    vkGetPhysicalDeviceSurfaceFormatsKHR(c->phys, c->surface, &fmt_count, fmts);

    VkSurfaceFormatKHR chosen_fmt = fmts[0];
    for (uint32_t i = 0; i < fmt_count; ++i) {
        if (fmts[i].format == VK_FORMAT_B8G8R8A8_UNORM && fmts[i].colorSpace == VK_COLOR_SPACE_SRGB_NONLINEAR_KHR) {
            chosen_fmt = fmts[i];
            break;
        }
    }
    if (chosen_fmt.format != VK_FORMAT_B8G8R8A8_UNORM) {
        for (uint32_t i = 0; i < fmt_count; ++i) {
            if (fmts[i].format == VK_FORMAT_R8G8B8A8_UNORM && fmts[i].colorSpace == VK_COLOR_SPACE_SRGB_NONLINEAR_KHR) {
                chosen_fmt = fmts[i];
                break;
            }
        }
    }
    free(fmts);

    uint32_t pm_count = 0;
    vkGetPhysicalDeviceSurfacePresentModesKHR(c->phys, c->surface, &pm_count, NULL);
    VkPresentModeKHR* pms = (VkPresentModeKHR*)malloc(sizeof(VkPresentModeKHR) * (pm_count > 0 ? pm_count : 1));
    vkGetPhysicalDeviceSurfacePresentModesKHR(c->phys, c->surface, &pm_count, pms);

    VkPresentModeKHR chosen_pm = VK_PRESENT_MODE_FIFO_KHR;
    if (!c->vsync) {
        int has_mailbox = 0, has_immediate = 0;
        for (uint32_t i = 0; i < pm_count; ++i) {
            if (pms[i] == VK_PRESENT_MODE_MAILBOX_KHR) has_mailbox = 1;
            if (pms[i] == VK_PRESENT_MODE_IMMEDIATE_KHR) has_immediate = 1;
        }
        if (has_mailbox) chosen_pm = VK_PRESENT_MODE_MAILBOX_KHR;
        else if (has_immediate) chosen_pm = VK_PRESENT_MODE_IMMEDIATE_KHR;
    }
    free(pms);

    VkExtent2D ext;
    if (caps.currentExtent.width != UINT32_MAX) {
        ext = caps.currentExtent;
    } else {
        ext.width = (uint32_t)win_w;
        ext.height = (uint32_t)win_h;
        if (ext.width < caps.minImageExtent.width) ext.width = caps.minImageExtent.width;
        if (ext.width > caps.maxImageExtent.width) ext.width = caps.maxImageExtent.width;
        if (ext.height < caps.minImageExtent.height) ext.height = caps.minImageExtent.height;
        if (ext.height > caps.maxImageExtent.height) ext.height = caps.maxImageExtent.height;
    }

    uint32_t img_count = caps.minImageCount > 3 ? caps.minImageCount : 3;
    if (caps.maxImageCount > 0 && img_count > caps.maxImageCount) img_count = caps.maxImageCount;
    if (img_count > SAND_MAX_SWAPCHAIN) img_count = SAND_MAX_SWAPCHAIN;

    c->swapchain_supports_transfer_src = (caps.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_SRC_BIT) != 0;
    VkImageUsageFlags usage = VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT;
    if (c->swapchain_supports_transfer_src) usage |= VK_IMAGE_USAGE_TRANSFER_SRC_BIT;

    VkSwapchainCreateInfoKHR sci = {0};
    sci.sType = VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR;
    sci.surface = c->surface;
    sci.minImageCount = img_count;
    sci.imageFormat = chosen_fmt.format;
    sci.imageColorSpace = chosen_fmt.colorSpace;
    sci.imageExtent = ext;
    sci.imageArrayLayers = 1;
    sci.imageUsage = usage;
    sci.imageSharingMode = VK_SHARING_MODE_EXCLUSIVE;
    sci.preTransform = caps.currentTransform;
    sci.compositeAlpha = VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR;
    sci.presentMode = chosen_pm;
    sci.clipped = VK_TRUE;

    if (vkCreateSwapchainKHR(c->device, &sci, NULL, &c->swapchain) != VK_SUCCESS) return 0;

    c->swapchain_format = chosen_fmt.format;
    c->swapchain_w = ext.width;
    c->swapchain_h = ext.height;

    uint32_t actual = SAND_MAX_SWAPCHAIN;
    vkGetSwapchainImagesKHR(c->device, c->swapchain, &actual, c->swapchain_images);
    c->swapchain_count = actual;

    VkSemaphoreCreateInfo sem_i = {0};
    sem_i.sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO;

    for (uint32_t i = 0; i < actual; ++i) {
        VkImageViewCreateInfo vi = {0};
        vi.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
        vi.image = c->swapchain_images[i];
        vi.viewType = VK_IMAGE_VIEW_TYPE_2D;
        vi.format = c->swapchain_format;
        vi.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        vi.subresourceRange.levelCount = 1;
        vi.subresourceRange.layerCount = 1;
        vkCreateImageView(c->device, &vi, NULL, &c->swapchain_views[i]);
        vkCreateSemaphore(c->device, &sem_i, NULL, &c->render_finished[i]);
    }
    return 1;
}

static void destroy_swapchain_internal(SandVkContext* c) {
    for (uint32_t i = 0; i < c->swapchain_count; ++i) {
        if (c->render_finished[i]) {
            vkDestroySemaphore(c->device, c->render_finished[i], NULL);
            c->render_finished[i] = VK_NULL_HANDLE;
        }
        if (c->swapchain_views[i]) {
            vkDestroyImageView(c->device, c->swapchain_views[i], NULL);
            c->swapchain_views[i] = VK_NULL_HANDLE;
        }
    }
    c->swapchain_count = 0;
    if (c->swapchain) {
        vkDestroySwapchainKHR(c->device, c->swapchain, NULL);
        c->swapchain = VK_NULL_HANDLE;
    }
}

uint64_t sand_vk_create(uint64_t win_h, int32_t enable_validation) {
    SandVkContext* c = (SandVkContext*)calloc(1, sizeof(SandVkContext));
    if (!c) return 0;
    c->window = (SDL_Window*)(uintptr_t)win_h;
    snprintf(c->gpu_name, sizeof(c->gpu_name), "Unknown GPU");
    c->timestamp_period_ns = 1.0f;

    uint32_t sdl_ext_count = 0;
    const char* const* sdl_exts = SDL_Vulkan_GetInstanceExtensions(&sdl_ext_count);
    const char* exts[32];
    uint32_t ext_count = 0;
    for (uint32_t i = 0; i < sdl_ext_count && ext_count < 30; ++i) {
        exts[ext_count++] = sdl_exts[i];
    }

    int use_val = 0;
    const char* val_layer = "VK_LAYER_KHRONOS_validation";
    if (enable_validation) {
        uint32_t lc = 0;
        vkEnumerateInstanceLayerProperties(&lc, NULL);
        VkLayerProperties* lps = (VkLayerProperties*)malloc(sizeof(VkLayerProperties) * (lc > 0 ? lc : 1));
        vkEnumerateInstanceLayerProperties(&lc, lps);
        for (uint32_t i = 0; i < lc; ++i) {
            if (strcmp(lps[i].layerName, val_layer) == 0) {
                use_val = 1;
                break;
            }
        }
        free(lps);
        if (use_val) exts[ext_count++] = VK_EXT_DEBUG_UTILS_EXTENSION_NAME;
    }

    VkApplicationInfo app = {0};
    app.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
    app.pApplicationName = "Sandshot";
    app.applicationVersion = VK_MAKE_VERSION(1, 0, 0);
    app.pEngineName = "Sandshot Blood Vulkan 1.3 Engine";
    app.engineVersion = VK_MAKE_VERSION(1, 0, 0);
    app.apiVersion = VK_API_VERSION_1_3;

    VkDebugUtilsMessengerCreateInfoEXT dbg_ci = {0};
    dbg_ci.sType = VK_STRUCTURE_TYPE_DEBUG_UTILS_MESSENGER_CREATE_INFO_EXT;
    dbg_ci.messageSeverity = VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT | VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT;
    dbg_ci.messageType = VK_DEBUG_UTILS_MESSAGE_TYPE_GENERAL_BIT_EXT | VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT | VK_DEBUG_UTILS_MESSAGE_TYPE_PERFORMANCE_BIT_EXT;
    dbg_ci.pfnUserCallback = debug_cb;
    dbg_ci.pUserData = c;

    VkInstanceCreateInfo ici = {0};
    ici.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    ici.pApplicationInfo = &app;
    ici.enabledExtensionCount = ext_count;
    ici.ppEnabledExtensionNames = exts;
    if (use_val) {
        ici.enabledLayerCount = 1;
        ici.ppEnabledLayerNames = &val_layer;
        ici.pNext = &dbg_ci;
    }

    if (vkCreateInstance(&ici, NULL, &c->instance) != VK_SUCCESS) {
        fprintf(stderr, "[Vulkan] vkCreateInstance failed\n");
        free(c);
        return 0;
    }

    if (use_val) {
        PFN_vkCreateDebugUtilsMessengerEXT fn = (PFN_vkCreateDebugUtilsMessengerEXT)vkGetInstanceProcAddr(c->instance, "vkCreateDebugUtilsMessengerEXT");
        if (fn) fn(c->instance, &dbg_ci, NULL, &c->debug_messenger);
    }

    if (!SDL_Vulkan_CreateSurface(c->window, c->instance, NULL, &c->surface)) {
        fprintf(stderr, "[Vulkan] SDL_Vulkan_CreateSurface failed: %s\n", SDL_GetError());
        goto fail;
    }

    uint32_t pd_count = 0;
    vkEnumeratePhysicalDevices(c->instance, &pd_count, NULL);
    if (pd_count == 0) goto fail;
    VkPhysicalDevice* pds = (VkPhysicalDevice*)malloc(sizeof(VkPhysicalDevice) * pd_count);
    vkEnumeratePhysicalDevices(c->instance, &pd_count, pds);

    int best_score = -1;
    for (uint32_t i = 0; i < pd_count; ++i) {
        VkPhysicalDeviceProperties props;
        vkGetPhysicalDeviceProperties(pds[i], &props);
        if (props.apiVersion < VK_API_VERSION_1_3) continue;

        uint32_t qfc = 0;
        vkGetPhysicalDeviceQueueFamilyProperties(pds[i], &qfc, NULL);
        VkQueueFamilyProperties* qfs = (VkQueueFamilyProperties*)malloc(sizeof(VkQueueFamilyProperties) * qfc);
        vkGetPhysicalDeviceQueueFamilyProperties(pds[i], &qfc, qfs);

        uint32_t chosen_qf = UINT32_MAX;
        for (uint32_t q = 0; q < qfc; ++q) {
            VkBool32 present = VK_FALSE;
            vkGetPhysicalDeviceSurfaceSupportKHR(pds[i], q, c->surface, &present);
            if ((qfs[q].queueFlags & (VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT)) == (VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT) && present) {
                chosen_qf = q;
                break;
            }
        }
        free(qfs);
        if (chosen_qf == UINT32_MAX) continue;

        int score = (props.deviceType == VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU) ? 100 :
                    (props.deviceType == VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU) ? 50 : 10;
        if (score > best_score) {
            best_score = score;
            c->phys = pds[i];
            c->queue_family = chosen_qf;
            snprintf(c->gpu_name, sizeof(c->gpu_name), "%s", props.deviceName);
            c->timestamp_period_ns = props.limits.timestampPeriod;
        }
    }
    free(pds);
    if (!c->phys) goto fail;

    float q_prio = 1.0f;
    VkDeviceQueueCreateInfo qci = {0};
    qci.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
    qci.queueFamilyIndex = c->queue_family;
    qci.queueCount = 1;
    qci.pQueuePriorities = &q_prio;

    VkPhysicalDeviceVulkan13Features f13 = {0};
    f13.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES;
    f13.synchronization2 = VK_TRUE;
    f13.dynamicRendering = VK_TRUE;

    VkPhysicalDeviceFeatures2 f2 = {0};
    f2.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2;
    f2.pNext = &f13;
    f2.features.shaderStorageImageExtendedFormats = VK_TRUE;

    const char* dev_exts[1] = { VK_KHR_SWAPCHAIN_EXTENSION_NAME };
    VkDeviceCreateInfo dci = {0};
    dci.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
    dci.pNext = &f2;
    dci.queueCreateInfoCount = 1;
    dci.pQueueCreateInfos = &qci;
    dci.enabledExtensionCount = 1;
    dci.ppEnabledExtensionNames = dev_exts;

    if (vkCreateDevice(c->phys, &dci, NULL, &c->device) != VK_SUCCESS) goto fail;
    vkGetDeviceQueue(c->device, c->queue_family, 0, &c->queue);

    if (!create_swapchain_internal(c)) goto fail;
    load_pipeline_cache(c);

    // Command pools, sync, query pools, per-FIF pooled host-visible staging buffers
    VkCommandPoolCreateInfo cp_ci = {0};
    cp_ci.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
    cp_ci.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
    cp_ci.queueFamilyIndex = c->queue_family;

    VkSemaphoreCreateInfo sem_ci = {0};
    sem_ci.sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO;

    VkFenceCreateInfo fence_sig = {0};
    fence_sig.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
    fence_sig.flags = VK_FENCE_CREATE_SIGNALED_BIT;

    VkQueryPoolCreateInfo qp_ci = {0};
    qp_ci.sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO;
    qp_ci.queryType = VK_QUERY_TYPE_TIMESTAMP;
    qp_ci.queryCount = SAND_TIMESTAMPS;

    for (int i = 0; i < SAND_FIF; ++i) {
        SandVkFrame* f = &c->frames[i];
        vkCreateCommandPool(c->device, &cp_ci, NULL, &f->cmd_pool);
        VkCommandBufferAllocateInfo cb_ai = {0};
        cb_ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        cb_ai.commandPool = f->cmd_pool;
        cb_ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        cb_ai.commandBufferCount = 1;
        vkAllocateCommandBuffers(c->device, &cb_ai, &f->cmd);
        vkCreateSemaphore(c->device, &sem_ci, NULL, &f->image_available);
        vkCreateFence(c->device, &fence_sig, NULL, &f->in_flight);
        vkCreateQueryPool(c->device, &qp_ci, NULL, &f->timestamp_pool);

        if (!vk_create_frame_host_buffers(c, f)) goto fail;
    }

    vkCreateCommandPool(c->device, &cp_ci, NULL, &c->imm_pool);
    VkCommandBufferAllocateInfo imm_ai = {0};
    imm_ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    imm_ai.commandPool = c->imm_pool;
    imm_ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    imm_ai.commandBufferCount = 1;
    vkAllocateCommandBuffers(c->device, &imm_ai, &c->imm_cmd);

    VkFenceCreateInfo imm_fci = {0};
    imm_fci.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
    vkCreateFence(c->device, &imm_fci, NULL, &c->imm_fence);

    VkSamplerCreateInfo samp_ci = {0};
    samp_ci.sType = VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO;
    samp_ci.magFilter = VK_FILTER_LINEAR;
    samp_ci.minFilter = VK_FILTER_LINEAR;
    samp_ci.mipmapMode = VK_SAMPLER_MIPMAP_MODE_NEAREST;
    samp_ci.addressModeU = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    samp_ci.addressModeV = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    samp_ci.addressModeW = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    vkCreateSampler(c->device, &samp_ci, NULL, &c->linear_sampler);

    // 32 compute descriptor bindings matching shaders/common/types.glsl
    const VkDescriptorType bind_types[32] = {
        VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER,          // 0 uParams
        VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,          // 1 bEmitters
        VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,          // 2 bEntities
        VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,          // 3 bHitboxes
        VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,          // 4 bParticles
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 5 uSand0
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 6 uSand1
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 7 uParticleOverlay
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 8 uVel0
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 9 uVel1
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 10 sVel0
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 11 sVel1
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 12 uDye0
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 13 uDye1
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 14 sDye0
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 15 sDye1
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 16 uDivCurl
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 17 uPress0
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 18 uPress1
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 19 uObstacleSdf
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 20 uHdr
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 21 sHdr
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 22 uBloomA
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 23 sBloomA
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 24 uOutput
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 25 uJfaScratch
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 26 sLight
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 27 uGroundBase
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 28 uSpriteAlbedo
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER,  // 29 sSpriteAlbedo
        VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,           // 30 uSpriteNormal
        VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER   // 31 sSpriteNormal
    };
    VkDescriptorSetLayoutBinding bindings[32];
    for (uint32_t i = 0; i < 32; ++i) {
        memset(&bindings[i], 0, sizeof(bindings[i]));
        bindings[i].binding = i;
        bindings[i].descriptorType = bind_types[i];
        bindings[i].descriptorCount = 1;
        bindings[i].stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
    }
    VkDescriptorSetLayoutCreateInfo dsl_ci = {0};
    dsl_ci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
    dsl_ci.bindingCount = 32;
    dsl_ci.pBindings = bindings;
    vkCreateDescriptorSetLayout(c->device, &dsl_ci, NULL, &c->sim_set_layout);

    VkDescriptorPoolSize psizes[4] = {
        { VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 4 * SAND_FIF },
        { VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 8 * SAND_FIF },
        { VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, 32 * SAND_FIF },
        { VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, 20 * SAND_FIF }
    };
    VkDescriptorPoolCreateInfo dp_ci = {0};
    dp_ci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dp_ci.maxSets = SAND_FIF;
    dp_ci.poolSizeCount = 4;
    dp_ci.pPoolSizes = psizes;
    vkCreateDescriptorPool(c->device, &dp_ci, NULL, &c->sim_desc_pool);

    VkDescriptorSetLayout set_layouts[SAND_FIF] = { c->sim_set_layout, c->sim_set_layout };
    VkDescriptorSet sets[SAND_FIF] = {0};
    VkDescriptorSetAllocateInfo ds_ai = {0};
    ds_ai.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
    ds_ai.descriptorPool = c->sim_desc_pool;
    ds_ai.descriptorSetCount = SAND_FIF;
    ds_ai.pSetLayouts = set_layouts;
    vkAllocateDescriptorSets(c->device, &ds_ai, sets);
    for (int i = 0; i < SAND_FIF; ++i) c->frames[i].sim_set = sets[i];

    VkPushConstantRange pc_range = {0};
    pc_range.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
    pc_range.offset = 0;
    pc_range.size = 16;

    VkPipelineLayoutCreateInfo pl_ci = {0};
    pl_ci.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
    pl_ci.setLayoutCount = 1;
    pl_ci.pSetLayouts = &c->sim_set_layout;
    pl_ci.pushConstantRangeCount = 1;
    pl_ci.pPushConstantRanges = &pc_range;
    vkCreatePipelineLayout(c->device, &pl_ci, NULL, &c->sim_pipe_layout);

    // Create 1024x1024 sprite atlases (indices 16 & 17) in 1 single pooled VkDeviceMemory!
    // Particle SSBO is allocated on demand in sand_vk_recreate_sim_resources right-sized to the active preset.
    VkImageUsageFlags atlas_u = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_SAMPLED_BIT;
    SandImgSpec atlas_specs[2] = {
        { 1024, 1024, VK_FORMAT_R8G8B8A8_UNORM, atlas_u | VK_IMAGE_USAGE_TRANSFER_SRC_BIT },
        { 1024, 1024, VK_FORMAT_R8G8B8A8_UNORM, atlas_u }
    };
    if (!vk_create_image2d_batch(c, atlas_specs, 2, &c->sim_images[16], c->atlas_img_pools, 2, &c->atlas_img_pool_count)) {
        goto fail;
    }

    return (uint64_t)(uintptr_t)c;

fail:
    if (c->device) vkDestroyDevice(c->device, NULL);
    if (c->surface) vkDestroySurfaceKHR(c->instance, c->surface, NULL);
    if (c->debug_messenger) {
        PFN_vkDestroyDebugUtilsMessengerEXT fn = (PFN_vkDestroyDebugUtilsMessengerEXT)vkGetInstanceProcAddr(c->instance, "vkDestroyDebugUtilsMessengerEXT");
        if (fn) fn(c->instance, c->debug_messenger, NULL);
    }
    if (c->instance) vkDestroyInstance(c->instance, NULL);
    free(c);
    return 0;
}

void sand_vk_destroy(uint64_t ctx_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c) return;
    if (c->device) vkDeviceWaitIdle(c->device);

    if (c->ui_pipeline) vkDestroyPipeline(c->device, c->ui_pipeline, NULL);
    if (c->ui_pipe_layout) vkDestroyPipelineLayout(c->device, c->ui_pipe_layout, NULL);
    if (c->ui_set_layout) vkDestroyDescriptorSetLayout(c->device, c->ui_set_layout, NULL);
    if (c->ui_desc_pool) vkDestroyDescriptorPool(c->device, c->ui_desc_pool, NULL);
    vk_destroy_image(c, &c->ui_atlas_img);

    for (int i = 0; i < 18; ++i) vk_destroy_image(c, &c->sim_images[i]);
    for (uint32_t p = 0; p < c->sim_img_pool_count; ++p) {
        if (c->sim_img_pools[p]) vkFreeMemory(c->device, c->sim_img_pools[p], NULL);
        c->sim_img_pools[p] = VK_NULL_HANDLE;
    }
    c->sim_img_pool_count = 0;
    for (uint32_t p = 0; p < c->atlas_img_pool_count; ++p) {
        if (c->atlas_img_pools[p]) vkFreeMemory(c->device, c->atlas_img_pools[p], NULL);
        c->atlas_img_pools[p] = VK_NULL_HANDLE;
    }
    c->atlas_img_pool_count = 0;
    vk_destroy_buffer(c, &c->particle_ssbo);
    c->particle_capacity = 0;

    for (int i = 0; i < SAND_COMPUTE_PIPES; ++i) {
        if (c->compute_pipes[i]) vkDestroyPipeline(c->device, c->compute_pipes[i], NULL);
    }
    save_and_destroy_pipeline_cache(c);
    if (c->sim_pipe_layout) vkDestroyPipelineLayout(c->device, c->sim_pipe_layout, NULL);
    if (c->sim_set_layout) vkDestroyDescriptorSetLayout(c->device, c->sim_set_layout, NULL);
    if (c->sim_desc_pool) vkDestroyDescriptorPool(c->device, c->sim_desc_pool, NULL);
    if (c->linear_sampler) vkDestroySampler(c->device, c->linear_sampler, NULL);

    for (int i = 0; i < SAND_FIF; ++i) {
        SandVkFrame* f = &c->frames[i];
        vk_destroy_frame_host_buffers(c, f);
        if (f->timestamp_pool) vkDestroyQueryPool(c->device, f->timestamp_pool, NULL);
        if (f->in_flight) vkDestroyFence(c->device, f->in_flight, NULL);
        if (f->image_available) vkDestroySemaphore(c->device, f->image_available, NULL);
        if (f->cmd_pool) vkDestroyCommandPool(c->device, f->cmd_pool, NULL);
    }
    if (c->imm_fence) vkDestroyFence(c->device, c->imm_fence, NULL);
    if (c->imm_pool) vkDestroyCommandPool(c->device, c->imm_pool, NULL);

    destroy_swapchain_internal(c);

    if (c->device) vkDestroyDevice(c->device, NULL);
    if (c->surface) vkDestroySurfaceKHR(c->instance, c->surface, NULL);
    if (c->debug_messenger) {
        PFN_vkDestroyDebugUtilsMessengerEXT fn = (PFN_vkDestroyDebugUtilsMessengerEXT)vkGetInstanceProcAddr(c->instance, "vkDestroyDebugUtilsMessengerEXT");
        if (fn) fn(c->instance, c->debug_messenger, NULL);
    }
    if (c->instance) vkDestroyInstance(c->instance, NULL);
    free(c);
}

int32_t sand_vk_load_compute_pipe(uint64_t ctx_h, uint32_t slot, const uint8_t* spv_bytes, uint64_t byte_len) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c || slot >= SAND_COMPUTE_PIPES || !spv_bytes || byte_len == 0) return 0;
    VkShaderModuleCreateInfo sm_ci = {0};
    sm_ci.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
    sm_ci.codeSize = (size_t)byte_len;
    sm_ci.pCode = (const uint32_t*)spv_bytes;
    VkShaderModule mod = VK_NULL_HANDLE;
    if (vkCreateShaderModule(c->device, &sm_ci, NULL, &mod) != VK_SUCCESS) return 0;

    VkComputePipelineCreateInfo ci = {0};
    ci.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
    ci.stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    ci.stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
    ci.stage.module = mod;
    ci.stage.pName = "main";
    ci.layout = c->sim_pipe_layout;

    VkPipeline pipe = VK_NULL_HANDLE;
    VkResult res = vkCreateComputePipelines(c->device, c->pipeline_cache, 1, &ci, NULL, &pipe);
    vkDestroyShaderModule(c->device, mod, NULL);
    if (res != VK_SUCCESS) return 0;
    if (c->compute_pipes[slot]) vkDestroyPipeline(c->device, c->compute_pipes[slot], NULL);
    c->compute_pipes[slot] = pipe;
    c->pipelines_built = 1;
    return 1;
}

int32_t sand_vk_init_ui_pipeline(
    uint64_t ctx_h,
    const uint8_t* vert_spv, uint64_t vert_len,
    const uint8_t* frag_spv, uint64_t frag_len,
    const uint8_t* atlas_pixels, uint32_t atlas_w, uint32_t atlas_h
) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c) return 0;

    // 1. Upload font atlas R8_UNORM texture via temporary staging buffer
    if (!vk_create_image2d(c, atlas_w, atlas_h, VK_FORMAT_R8_UNORM, VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT, &c->ui_atlas_img)) {
        return 0;
    }
    uint64_t sz = (uint64_t)atlas_w * (uint64_t)atlas_h;
    SandVkBuffer staging;
    if (!vk_create_buffer(c, sz, VK_BUFFER_USAGE_TRANSFER_SRC_BIT, 1, &staging)) return 0;
    memcpy(staging.mapped, atlas_pixels, (size_t)sz);

    vkResetFences(c->device, 1, &c->imm_fence);
    vkResetCommandBuffer(c->imm_cmd, 0);
    VkCommandBufferBeginInfo bi = {0};
    bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    vkBeginCommandBuffer(c->imm_cmd, &bi);

    cmd_img_barrier(c->imm_cmd, c->ui_atlas_img.image,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT, 0,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT);

    VkBufferImageCopy region = {0};
    region.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    region.imageSubresource.layerCount = 1;
    region.imageExtent.width = atlas_w;
    region.imageExtent.height = atlas_h;
    region.imageExtent.depth = 1;
    vkCmdCopyBufferToImage(c->imm_cmd, staging.buffer, c->ui_atlas_img.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &region);

    cmd_img_barrier(c->imm_cmd, c->ui_atlas_img.image,
        VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
        VK_PIPELINE_STAGE_2_FRAGMENT_SHADER_BIT, VK_ACCESS_2_SHADER_SAMPLED_READ_BIT);

    vkEndCommandBuffer(c->imm_cmd);
    VkCommandBufferSubmitInfo csub = {0};
    csub.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO;
    csub.commandBuffer = c->imm_cmd;
    VkSubmitInfo2 sub = {0};
    sub.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO_2;
    sub.commandBufferInfoCount = 1;
    sub.pCommandBufferInfos = &csub;
    vkQueueSubmit2(c->queue, 1, &sub, c->imm_fence);
    vkWaitForFences(c->device, 1, &c->imm_fence, VK_TRUE, UINT64_MAX);
    vk_destroy_buffer(c, &staging);

    // 2. Descriptor set for font atlas
    VkDescriptorSetLayoutBinding b0 = {0};
    b0.binding = 0;
    b0.descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
    b0.descriptorCount = 1;
    b0.stageFlags = VK_SHADER_STAGE_FRAGMENT_BIT;

    VkDescriptorSetLayoutCreateInfo dsl_ci = {0};
    dsl_ci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
    dsl_ci.bindingCount = 1;
    dsl_ci.pBindings = &b0;
    vkCreateDescriptorSetLayout(c->device, &dsl_ci, NULL, &c->ui_set_layout);

    VkDescriptorPoolSize ps = { VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, 1 };
    VkDescriptorPoolCreateInfo dp_ci = {0};
    dp_ci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dp_ci.maxSets = 1;
    dp_ci.poolSizeCount = 1;
    dp_ci.pPoolSizes = &ps;
    vkCreateDescriptorPool(c->device, &dp_ci, NULL, &c->ui_desc_pool);

    VkDescriptorSetAllocateInfo ds_ai = {0};
    ds_ai.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
    ds_ai.descriptorPool = c->ui_desc_pool;
    ds_ai.descriptorSetCount = 1;
    ds_ai.pSetLayouts = &c->ui_set_layout;
    vkAllocateDescriptorSets(c->device, &ds_ai, &c->ui_desc_set);

    VkDescriptorImageInfo img_i = { c->linear_sampler, c->ui_atlas_img.view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
    VkWriteDescriptorSet w = {0};
    w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    w.dstSet = c->ui_desc_set;
    w.dstBinding = 0;
    w.descriptorCount = 1;
    w.descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
    w.pImageInfo = &img_i;
    vkUpdateDescriptorSets(c->device, 1, &w, 0, NULL);

    // 3. Pipeline layout & dynamic-rendering graphics pipeline
    VkPushConstantRange pc = { VK_SHADER_STAGE_VERTEX_BIT, 0, 8 };
    VkPipelineLayoutCreateInfo pl_ci = {0};
    pl_ci.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
    pl_ci.setLayoutCount = 1;
    pl_ci.pSetLayouts = &c->ui_set_layout;
    pl_ci.pushConstantRangeCount = 1;
    pl_ci.pPushConstantRanges = &pc;
    vkCreatePipelineLayout(c->device, &pl_ci, NULL, &c->ui_pipe_layout);

    VkShaderModuleCreateInfo vsm_ci = { VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, NULL, 0, (size_t)vert_len, (const uint32_t*)vert_spv };
    VkShaderModuleCreateInfo fsm_ci = { VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, NULL, 0, (size_t)frag_len, (const uint32_t*)frag_spv };
    VkShaderModule vmod = VK_NULL_HANDLE, fmod = VK_NULL_HANDLE;
    vkCreateShaderModule(c->device, &vsm_ci, NULL, &vmod);
    vkCreateShaderModule(c->device, &fsm_ci, NULL, &fmod);

    VkPipelineShaderStageCreateInfo stages[2] = {0};
    stages[0].sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    stages[0].stage = VK_SHADER_STAGE_VERTEX_BIT;
    stages[0].module = vmod;
    stages[0].pName = "main";
    stages[1].sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    stages[1].stage = VK_SHADER_STAGE_FRAGMENT_BIT;
    stages[1].module = fmod;
    stages[1].pName = "main";

    VkVertexInputBindingDescription vbind = { 0, sizeof(SandUiVertex), VK_VERTEX_INPUT_RATE_VERTEX };
    VkVertexInputAttributeDescription vattrs[4] = {
        { 0, 0, VK_FORMAT_R32G32_SFLOAT, 0 },
        { 1, 0, VK_FORMAT_R32G32_SFLOAT, 8 },
        { 2, 0, VK_FORMAT_R32_UINT, 16 },
        { 3, 0, VK_FORMAT_R32_UINT, 20 }
    };
    VkPipelineVertexInputStateCreateInfo vi = {0};
    vi.sType = VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO;
    vi.vertexBindingDescriptionCount = 1;
    vi.pVertexBindingDescriptions = &vbind;
    vi.vertexAttributeDescriptionCount = 4;
    vi.pVertexAttributeDescriptions = vattrs;

    VkPipelineInputAssemblyStateCreateInfo ia = {0};
    ia.sType = VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO;
    ia.topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST;

    VkPipelineViewportStateCreateInfo vp = {0};
    vp.sType = VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO;
    vp.viewportCount = 1;
    vp.scissorCount = 1;

    VkPipelineRasterizationStateCreateInfo rs = {0};
    rs.sType = VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO;
    rs.polygonMode = VK_POLYGON_MODE_FILL;
    rs.cullMode = VK_CULL_MODE_NONE;
    rs.frontFace = VK_FRONT_FACE_CLOCKWISE;
    rs.lineWidth = 1.0f;

    VkPipelineMultisampleStateCreateInfo ms = {0};
    ms.sType = VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO;
    ms.rasterizationSamples = VK_SAMPLE_COUNT_1_BIT;

    VkPipelineColorBlendAttachmentState ba = {0};
    ba.blendEnable = VK_TRUE;
    ba.srcColorBlendFactor = VK_BLEND_FACTOR_SRC_ALPHA;
    ba.dstColorBlendFactor = VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;
    ba.colorBlendOp = VK_BLEND_OP_ADD;
    ba.srcAlphaBlendFactor = VK_BLEND_FACTOR_ONE;
    ba.dstAlphaBlendFactor = VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;
    ba.alphaBlendOp = VK_BLEND_OP_ADD;
    ba.colorWriteMask = VK_COLOR_COMPONENT_R_BIT | VK_COLOR_COMPONENT_G_BIT | VK_COLOR_COMPONENT_B_BIT | VK_COLOR_COMPONENT_A_BIT;

    VkPipelineColorBlendStateCreateInfo cb = {0};
    cb.sType = VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO;
    cb.attachmentCount = 1;
    cb.pAttachments = &ba;

    VkDynamicState dyn_states[2] = { VK_DYNAMIC_STATE_VIEWPORT, VK_DYNAMIC_STATE_SCISSOR };
    VkPipelineDynamicStateCreateInfo dyn = {0};
    dyn.sType = VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO;
    dyn.dynamicStateCount = 2;
    dyn.pDynamicStates = dyn_states;

    VkPipelineRenderingCreateInfo rend = {0};
    rend.sType = VK_STRUCTURE_TYPE_PIPELINE_RENDERING_CREATE_INFO;
    rend.colorAttachmentCount = 1;
    rend.pColorAttachmentFormats = &c->swapchain_format;

    VkGraphicsPipelineCreateInfo gp_ci = {0};
    gp_ci.sType = VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO;
    gp_ci.pNext = &rend;
    gp_ci.stageCount = 2;
    gp_ci.pStages = stages;
    gp_ci.pVertexInputState = &vi;
    gp_ci.pInputAssemblyState = &ia;
    gp_ci.pViewportState = &vp;
    gp_ci.pRasterizationState = &rs;
    gp_ci.pMultisampleState = &ms;
    gp_ci.pColorBlendState = &cb;
    gp_ci.pDynamicState = &dyn;
    gp_ci.layout = c->ui_pipe_layout;

    VkResult res = vkCreateGraphicsPipelines(c->device, c->pipeline_cache, 1, &gp_ci, NULL, &c->ui_pipeline);
    vkDestroyShaderModule(c->device, vmod, NULL);
    vkDestroyShaderModule(c->device, fmod, NULL);
    if (res == VK_SUCCESS) c->pipelines_built = 1;
    return (res == VK_SUCCESS) ? 1 : 0;
}

void sand_vk_ensure_particle_capacity(uint64_t ctx_h, uint32_t required_particles) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c) return;
    if (required_particles < 4096u) required_particles = 4096u;
    if (required_particles > 524288u) required_particles = 524288u;
    if (required_particles <= c->particle_capacity && c->particle_ssbo.buffer != VK_NULL_HANDLE) {
        return;
    }

    vkDeviceWaitIdle(c->device);
    vk_destroy_buffer(c, &c->particle_ssbo);
    if (!vk_create_buffer(c, 48ULL * (uint64_t)required_particles, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT, 0, &c->particle_ssbo)) {
        c->particle_capacity = 0;
        return;
    }
    c->particle_capacity = required_particles;

    vkResetFences(c->device, 1, &c->imm_fence);
    vkResetCommandBuffer(c->imm_cmd, 0);
    VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
    vkBeginCommandBuffer(c->imm_cmd, &bi);
    vkCmdFillBuffer(c->imm_cmd, c->particle_ssbo.buffer, 0, c->particle_ssbo.size, 0u);
    vkEndCommandBuffer(c->imm_cmd);
    VkCommandBufferSubmitInfo csub = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO, NULL, c->imm_cmd, 0 };
    VkSubmitInfo2 sub = { VK_STRUCTURE_TYPE_SUBMIT_INFO_2, NULL, 0, 0, NULL, 1, &csub, 0, NULL };
    vkQueueSubmit2(c->queue, 1, &sub, c->imm_fence);
    vkWaitForFences(c->device, 1, &c->imm_fence, VK_TRUE, UINT64_MAX);

    for (int fi = 0; fi < SAND_FIF; ++fi) {
        VkDescriptorBufferInfo b_inf = { c->particle_ssbo.buffer, 0, c->particle_ssbo.size };
        VkWriteDescriptorSet w = {0};
        w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
        w.dstSet = c->frames[fi].sim_set;
        w.dstBinding = 4;
        w.descriptorCount = 1;
        w.descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
        w.pBufferInfo = &b_inf;
        vkUpdateDescriptorSets(c->device, 1, &w, 0, NULL);
    }
}

void sand_vk_recreate_sim_resources(uint64_t ctx_h, uint32_t sim_w, uint32_t sim_h, uint32_t fluid_w, uint32_t fluid_h, uint32_t particle_cap) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c) return;
    vkDeviceWaitIdle(c->device);

    if (particle_cap < 4096u) particle_cap = 4096u;
    if (particle_cap > 524288u) particle_cap = 524288u;
    if (particle_cap != c->particle_capacity || c->particle_ssbo.buffer == VK_NULL_HANDLE) {
        vk_destroy_buffer(c, &c->particle_ssbo);
        if (vk_create_buffer(c, 48ULL * (uint64_t)particle_cap, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT, 0, &c->particle_ssbo)) {
            c->particle_capacity = particle_cap;
        } else {
            c->particle_capacity = 0;
        }
    }

    for (int i = 0; i < 16; ++i) vk_destroy_image(c, &c->sim_images[i]);
    for (uint32_t p = 0; p < c->sim_img_pool_count; ++p) {
        if (c->sim_img_pools[p]) vkFreeMemory(c->device, c->sim_img_pools[p], NULL);
        c->sim_img_pools[p] = VK_NULL_HANDLE;
    }
    c->sim_img_pool_count = 0;

    VkImageUsageFlags u_sc = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    VkImageUsageFlags u_ss = u_sc | VK_IMAGE_USAGE_SAMPLED_BIT;
    uint32_t bw = sim_w / 2 > 1 ? sim_w / 2 : 1;
    uint32_t bh = sim_h / 2 > 1 ? sim_h / 2 : 1;

    // Pack all 16 sim images into 1 single VkDeviceMemory pool; use r16f for pressure/divergence (2x less VRAM & BW!)
    SandImgSpec specs[16] = {
        { sim_w, sim_h, VK_FORMAT_R32_UINT, u_sc },                                                  // 0 sand0
        { sim_w, sim_h, VK_FORMAT_R32_UINT, u_sc },                                                  // 1 sand1
        { sim_w, sim_h, VK_FORMAT_R32_UINT, u_sc },                                                  // 2 groundBase
        { sim_w, sim_h, VK_FORMAT_R32_UINT, u_sc },                                                  // 3 particleOverlay
        { fluid_w, fluid_h, VK_FORMAT_R16G16_SFLOAT, u_ss },                                         // 4 vel0
        { fluid_w, fluid_h, VK_FORMAT_R16G16_SFLOAT, u_ss },                                         // 5 vel1
        { fluid_w, fluid_h, VK_FORMAT_R16G16B16A16_SFLOAT, u_ss },                                   // 6 dye0
        { fluid_w, fluid_h, VK_FORMAT_R16G16B16A16_SFLOAT, u_ss },                                   // 7 dye1
        { fluid_w, fluid_h, VK_FORMAT_R16_SFLOAT, u_sc },                                            // 8 divCurl (r16f!)
        { fluid_w, fluid_h, VK_FORMAT_R16_SFLOAT, u_sc },                                            // 9 press0  (r16f!)
        { fluid_w, fluid_h, VK_FORMAT_R16_SFLOAT, u_sc },                                            // 10 press1 (r16f!)
        { fluid_w, fluid_h, VK_FORMAT_R16G16B16A16_SFLOAT, u_sc },                                   // 11 obstacleSdf
        { fluid_w, fluid_h, VK_FORMAT_R16G16B16A16_SFLOAT, u_ss },                                   // 12 jfaScratch/sLight
        { sim_w, sim_h, VK_FORMAT_R16G16B16A16_SFLOAT, u_ss },                                       // 13 hdr
        { bw, bh, VK_FORMAT_R16G16B16A16_SFLOAT, u_ss },                                             // 14 bloomA
        { sim_w, sim_h, VK_FORMAT_R8G8B8A8_UNORM, VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT } // 15 output
    };
    (void)vk_create_image2d_batch(c, specs, 16, c->sim_images, c->sim_img_pools, 4, &c->sim_img_pool_count);

    // Transition newly created sim images -> GENERAL (sprite atlases 16..17 only once!)
    vkResetFences(c->device, 1, &c->imm_fence);
    vkResetCommandBuffer(c->imm_cmd, 0);
    VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
    vkBeginCommandBuffer(c->imm_cmd, &bi);
    int limit = c->atlases_transitioned ? 16 : 18;
    for (int i = 0; i < limit; ++i) {
        cmd_img_barrier(c->imm_cmd, c->sim_images[i].image,
            VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_GENERAL,
            VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT, 0,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT | VK_ACCESS_2_TRANSFER_WRITE_BIT);
    }
    c->atlases_transitioned = 1;
    vkEndCommandBuffer(c->imm_cmd);
    VkCommandBufferSubmitInfo csub = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO, NULL, c->imm_cmd, 0 };
    VkSubmitInfo2 sub = { VK_STRUCTURE_TYPE_SUBMIT_INFO_2, NULL, 0, 0, NULL, 1, &csub, 0, NULL };
    vkQueueSubmit2(c->queue, 1, &sub, c->imm_fence);
    vkWaitForFences(c->device, 1, &c->imm_fence, VK_TRUE, UINT64_MAX);

    // Update all 32 descriptors for both frames-in-flight
    const int img_for_binding[27] = {
        0, 1, 3, 4, 5, 4, 5, 6, 7, 6, 7, 8, 9, 10, 11, 13, 13, 14, 14, 15, 12, 12, 2, 16, 16, 17, 17
    };
    const int is_sampled[27] = {
        0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1
    };

    for (int fi = 0; fi < SAND_FIF; ++fi) {
        SandVkFrame* f = &c->frames[fi];
        VkDescriptorBufferInfo b_inf[5] = {
            { f->params_ubo.buffer, 0, f->params_ubo.size },
            { f->emitter_ssbo.buffer, 0, f->emitter_ssbo.size },
            { f->entity_ssbo.buffer, 0, f->entity_ssbo.size },
            { f->hitbox_ssbo.buffer, 0, f->hitbox_ssbo.size },
            { c->particle_ssbo.buffer, 0, c->particle_ssbo.size }
        };
        VkDescriptorImageInfo i_inf[27];
        VkWriteDescriptorSet writes[32];
        memset(writes, 0, sizeof(writes));

        for (uint32_t b = 0; b < 5; ++b) {
            writes[b].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
            writes[b].dstSet = f->sim_set;
            writes[b].dstBinding = b;
            writes[b].descriptorCount = 1;
            writes[b].descriptorType = (b == 0) ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER : VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
            writes[b].pBufferInfo = &b_inf[b];
        }
        for (uint32_t k = 0; k < 27; ++k) {
            i_inf[k].sampler = is_sampled[k] ? c->linear_sampler : VK_NULL_HANDLE;
            i_inf[k].imageView = c->sim_images[img_for_binding[k]].view;
            i_inf[k].imageLayout = VK_IMAGE_LAYOUT_GENERAL;
            writes[5 + k].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
            writes[5 + k].dstSet = f->sim_set;
            writes[5 + k].dstBinding = 5 + k;
            writes[5 + k].descriptorCount = 1;
            writes[5 + k].descriptorType = is_sampled[k] ? VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER : VK_DESCRIPTOR_TYPE_STORAGE_IMAGE;
            writes[5 + k].pImageInfo = &i_inf[k];
        }
        vkUpdateDescriptorSets(c->device, 32, writes, 0, NULL);
    }
}

int32_t sand_vk_recreate_swapchain(uint64_t ctx_h, int32_t vsync) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c) return 0;
    int w = 0, h = 0;
    SDL_GetWindowSizeInPixels(c->window, &w, &h);
    if (w == 0 || h == 0) return 0;
    c->vsync = vsync;
    vkDeviceWaitIdle(c->device);
    destroy_swapchain_internal(c);
    return create_swapchain_internal(c);
}

void sand_vk_wait_idle(uint64_t ctx_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (c && c->device) vkDeviceWaitIdle(c->device);
}

void sand_vk_get_swapchain_extent(uint64_t ctx_h, uint32_t* out_w, uint32_t* out_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    *out_w = c ? c->swapchain_w : 1280u;
    *out_h = c ? c->swapchain_h : 720u;
}

uint32_t sand_vk_validation_errors(uint64_t ctx_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    return c ? c->validation_errors : 0u;
}

float sand_vk_timestamp_period_ns(uint64_t ctx_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    return c ? c->timestamp_period_ns : 1.0f;
}

uint32_t sand_vk_get_gpu_name(uint64_t ctx_h, uint8_t* out_buf, uint32_t cap) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c || !out_buf || cap == 0) return 0;
    size_t n = strlen(c->gpu_name);
    if (n > cap) n = cap;
    memcpy(out_buf, c->gpu_name, n);
    return (uint32_t)n;
}

void sand_vk_upload_frame_data(
    uint64_t ctx_h, uint32_t frame_idx,
    const void* params_ptr, uint64_t params_bytes,
    const void* emitters_ptr, uint64_t emitters_bytes,
    const void* entities_ptr, uint64_t entities_bytes,
    const void* hitboxes_ptr, uint64_t hitboxes_bytes,
    const void* ui_verts_ptr, uint64_t ui_verts_bytes
) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c || frame_idx >= SAND_FIF) return;
    SandVkFrame* f = &c->frames[frame_idx];
    if (params_ptr && params_bytes > 0 && params_bytes <= f->params_ubo.size) memcpy(f->params_ubo.mapped, params_ptr, (size_t)params_bytes);
    if (emitters_ptr && emitters_bytes > 0 && emitters_bytes <= f->emitter_ssbo.size) memcpy(f->emitter_ssbo.mapped, emitters_ptr, (size_t)emitters_bytes);
    if (entities_ptr && entities_bytes > 0 && entities_bytes <= f->entity_ssbo.size) memcpy(f->entity_ssbo.mapped, entities_ptr, (size_t)entities_bytes);
    if (hitboxes_ptr && hitboxes_bytes > 0 && hitboxes_bytes <= f->hitbox_ssbo.size) memcpy(f->hitbox_ssbo.mapped, hitboxes_ptr, (size_t)hitboxes_bytes);
    if (ui_verts_ptr && ui_verts_bytes > 0 && ui_verts_bytes <= f->ui_vbo.size) memcpy(f->ui_vbo.mapped, ui_verts_ptr, (size_t)ui_verts_bytes);
}

// Command recording primitives driven directly by Blood (vulkan_engine.blood)!

uint64_t sand_vk_imm_begin(uint64_t ctx_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    vkResetFences(c->device, 1, &c->imm_fence);
    vkResetCommandBuffer(c->imm_cmd, 0);
    VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
    vkBeginCommandBuffer(c->imm_cmd, &bi);
    vkCmdBindDescriptorSets(c->imm_cmd, VK_PIPELINE_BIND_POINT_COMPUTE, c->sim_pipe_layout, 0, 1, &c->frames[0].sim_set, 0, NULL);
    return (uint64_t)(uintptr_t)c->imm_cmd;
}

void sand_vk_imm_end(uint64_t ctx_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    vkEndCommandBuffer(c->imm_cmd);
    VkCommandBufferSubmitInfo csub = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO, NULL, c->imm_cmd, 0 };
    VkSubmitInfo2 sub = { VK_STRUCTURE_TYPE_SUBMIT_INFO_2, NULL, 0, 0, NULL, 1, &csub, 0, NULL };
    vkQueueSubmit2(c->queue, 1, &sub, c->imm_fence);
    vkWaitForFences(c->device, 1, &c->imm_fence, VK_TRUE, UINT64_MAX);
}

void sand_vk_cmd_clear_sim_state(uint64_t ctx_h, uint64_t cmd_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    VkCommandBuffer cmd = (VkCommandBuffer)(uintptr_t)cmd_h;
    VkClearColorValue zf = {0};
    VkClearColorValue zu = {0};
    VkImageSubresourceRange rng = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
    vkCmdClearColorImage(cmd, c->sim_images[4].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[5].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[6].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[7].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[8].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[9].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[10].image, VK_IMAGE_LAYOUT_GENERAL, &zf, 1, &rng);
    vkCmdClearColorImage(cmd, c->sim_images[3].image, VK_IMAGE_LAYOUT_GENERAL, &zu, 1, &rng);
    vkCmdFillBuffer(cmd, c->particle_ssbo.buffer, 0, c->particle_ssbo.size, 0u);

    VkMemoryBarrier2 mb = {0};
    mb.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2;
    mb.srcStageMask = VK_PIPELINE_STAGE_2_TRANSFER_BIT;
    mb.srcAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT;
    mb.dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT;
    mb.dstAccessMask = VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT;
    VkDependencyInfo dep = {0};
    dep.sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO;
    dep.memoryBarrierCount = 1;
    dep.pMemoryBarriers = &mb;
    vkCmdPipelineBarrier2(cmd, &dep);
}

void sand_vk_cmd_clear_particle_overlay(uint64_t ctx_h, uint64_t cmd_h) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    VkCommandBuffer cmd = (VkCommandBuffer)(uintptr_t)cmd_h;
    cmd_img_barrier(cmd, c->sim_images[3].image,
        VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_GENERAL,
        VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT);
    VkClearColorValue zu = {0};
    VkImageSubresourceRange rng = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
    vkCmdClearColorImage(cmd, c->sim_images[3].image, VK_IMAGE_LAYOUT_GENERAL, &zu, 1, &rng);
    cmd_img_barrier(cmd, c->sim_images[3].image,
        VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_GENERAL,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
        VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT);
}

void sand_vk_cmd_compute_barrier(uint64_t cmd_h) {
    VkCommandBuffer cmd = (VkCommandBuffer)(uintptr_t)cmd_h;
    VkMemoryBarrier2 b = {0};
    b.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2;
    b.srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT;
    b.srcAccessMask = VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT;
    b.dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT;
    b.dstAccessMask = VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_SAMPLED_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT;
    VkDependencyInfo dep = {0};
    dep.sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO;
    dep.memoryBarrierCount = 1;
    dep.pMemoryBarriers = &b;
    vkCmdPipelineBarrier2(cmd, &dep);
}

void sand_vk_cmd_dispatch(uint64_t ctx_h, uint64_t cmd_h, uint32_t pipe_slot, uint32_t p0, uint32_t p1, uint32_t p2, uint32_t p3, uint32_t gx, uint32_t gy, uint32_t gz) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    VkCommandBuffer cmd = (VkCommandBuffer)(uintptr_t)cmd_h;
    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, c->compute_pipes[pipe_slot]);
    uint32_t pc[4] = { p0, p1, p2, p3 };
    vkCmdPushConstants(cmd, c->sim_pipe_layout, VK_SHADER_STAGE_COMPUTE_BIT, 0, 16, pc);
    vkCmdDispatch(cmd, gx, gy, gz);
}

void sand_vk_cmd_timestamp(uint64_t ctx_h, uint64_t cmd_h, uint32_t frame_idx, uint32_t query_idx, int32_t stage_kind) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    VkCommandBuffer cmd = (VkCommandBuffer)(uintptr_t)cmd_h;
    VkPipelineStageFlags2 st = (stage_kind == 0) ? VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT
                             : (stage_kind == 1) ? VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT
                             : VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT;
    vkCmdWriteTimestamp2(cmd, st, c->frames[frame_idx].timestamp_pool, query_idx);
}

int32_t sand_vk_begin_frame(uint64_t ctx_h, uint32_t frame_idx, uint32_t* out_swap_idx, uint64_t* out_cmd, uint64_t* out_timestamps) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    SandVkFrame* f = &c->frames[frame_idx];
    vkWaitForFences(c->device, 1, &f->in_flight, VK_TRUE, UINT64_MAX);

    if (f->submitted_once && out_timestamps) {
        if (vkGetQueryPoolResults(c->device, f->timestamp_pool, 0, SAND_TIMESTAMPS,
                SAND_TIMESTAMPS * sizeof(uint64_t), out_timestamps, sizeof(uint64_t), VK_QUERY_RESULT_64_BIT) != VK_SUCCESS) {
            memset(out_timestamps, 0, SAND_TIMESTAMPS * sizeof(uint64_t));
        }
    } else if (out_timestamps) {
        memset(out_timestamps, 0, SAND_TIMESTAMPS * sizeof(uint64_t));
    }

    uint32_t swap_idx = 0;
    VkResult res = vkAcquireNextImageKHR(c->device, c->swapchain, UINT64_MAX, f->image_available, VK_NULL_HANDLE, &swap_idx);
    if (res == VK_ERROR_OUT_OF_DATE_KHR) return 2; // resize needed
    if (res != VK_SUCCESS && res != VK_SUBOPTIMAL_KHR) return 0;

    vkResetFences(c->device, 1, &f->in_flight);
    vkResetCommandBuffer(f->cmd, 0);
    VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
    vkBeginCommandBuffer(f->cmd, &bi);
    vkCmdResetQueryPool(f->cmd, f->timestamp_pool, 0, SAND_TIMESTAMPS);
    vkCmdWriteTimestamp2(f->cmd, VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT, f->timestamp_pool, 0);
    vkCmdBindDescriptorSets(f->cmd, VK_PIPELINE_BIND_POINT_COMPUTE, c->sim_pipe_layout, 0, 1, &f->sim_set, 0, NULL);

    *out_swap_idx = swap_idx;
    *out_cmd = (uint64_t)(uintptr_t)f->cmd;
    return 1;
}

int32_t sand_vk_end_frame_blit_ui_present(
    uint64_t ctx_h, uint32_t frame_idx, uint32_t swap_idx,
    int32_t vp_x, int32_t vp_y, int32_t vp_w, int32_t vp_h,
    uint32_t sim_w, uint32_t sim_h,
    uint32_t ui_vert_count,
    float ui_logical_w, float ui_logical_h
) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    SandVkFrame* f = &c->frames[frame_idx];
    VkCommandBuffer cmd = f->cmd;
    VkImage swap_img = c->swapchain_images[swap_idx];
    VkImageView swap_view = c->swapchain_views[swap_idx];

    cmd_img_barrier(cmd, c->sim_images[15].image,
        VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
        VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT);
    cmd_img_barrier(cmd, swap_img,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, 0,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT);

    if (vp_x > 0 || vp_y > 0) {
        VkClearColorValue bg = {0};
        bg.float32[0] = 0.025f; bg.float32[1] = 0.032f; bg.float32[2] = 0.042f; bg.float32[3] = 1.0f;
        VkImageSubresourceRange rng = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
        vkCmdClearColorImage(cmd, swap_img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &bg, 1, &rng);
        cmd_img_barrier(cmd, swap_img,
            VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT);
    }

    VkImageBlit2 region = {0};
    region.sType = VK_STRUCTURE_TYPE_IMAGE_BLIT_2;
    region.srcSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    region.srcSubresource.layerCount = 1;
    region.srcOffsets[1].x = (int32_t)sim_w;
    region.srcOffsets[1].y = (int32_t)sim_h;
    region.srcOffsets[1].z = 1;
    region.dstSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    region.dstSubresource.layerCount = 1;
    region.dstOffsets[0].x = vp_x;
    region.dstOffsets[0].y = vp_y;
    region.dstOffsets[1].x = vp_x + vp_w;
    region.dstOffsets[1].y = vp_y + vp_h;
    region.dstOffsets[1].z = 1;

    VkBlitImageInfo2 blit = {0};
    blit.sType = VK_STRUCTURE_TYPE_BLIT_IMAGE_INFO_2;
    blit.srcImage = c->sim_images[15].image;
    blit.srcImageLayout = VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL;
    blit.dstImage = swap_img;
    blit.dstImageLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    blit.regionCount = 1;
    blit.pRegions = &region;
    blit.filter = VK_FILTER_LINEAR;
    vkCmdBlitImage2(cmd, &blit);

    cmd_img_barrier(cmd, c->sim_images[15].image,
        VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_IMAGE_LAYOUT_GENERAL,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
        VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT);
    cmd_img_barrier(cmd, swap_img,
        VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, VK_ACCESS_2_COLOR_ATTACHMENT_READ_BIT | VK_ACCESS_2_COLOR_ATTACHMENT_WRITE_BIT);

    VkRenderingAttachmentInfo att = {0};
    att.sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO;
    att.imageView = swap_view;
    att.imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL;
    att.loadOp = VK_ATTACHMENT_LOAD_OP_LOAD;
    att.storeOp = VK_ATTACHMENT_STORE_OP_STORE;

    VkRenderingInfo rinfo = {0};
    rinfo.sType = VK_STRUCTURE_TYPE_RENDERING_INFO;
    rinfo.renderArea.extent.width = c->swapchain_w;
    rinfo.renderArea.extent.height = c->swapchain_h;
    rinfo.layerCount = 1;
    rinfo.colorAttachmentCount = 1;
    rinfo.pColorAttachments = &att;

    vkCmdBeginRendering(cmd, &rinfo);
    if (ui_vert_count > 0 && c->ui_pipeline) {
        if (ui_vert_count > SAND_MAX_UI_VERTS) ui_vert_count = SAND_MAX_UI_VERTS;
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, c->ui_pipeline);
        vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, c->ui_pipe_layout, 0, 1, &c->ui_desc_set, 0, NULL);
        VkViewport viewport = { 0.0f, 0.0f, (float)c->swapchain_w, (float)c->swapchain_h, 0.0f, 1.0f };
        VkRect2D scissor = { {0, 0}, {c->swapchain_w, c->swapchain_h} };
        vkCmdSetViewport(cmd, 0, 1, &viewport);
        vkCmdSetScissor(cmd, 0, 1, &scissor);
        float lw = ui_logical_w > 1.0f ? ui_logical_w : (float)(c->swapchain_w > 0 ? c->swapchain_w : 1);
        float lh = ui_logical_h > 1.0f ? ui_logical_h : (float)(c->swapchain_h > 0 ? c->swapchain_h : 1);
        float inv_sz[2] = { 1.0f / lw, 1.0f / lh };
        vkCmdPushConstants(cmd, c->ui_pipe_layout, VK_SHADER_STAGE_VERTEX_BIT, 0, 8, inv_sz);
        VkDeviceSize off = 0;
        vkCmdBindVertexBuffers(cmd, 0, 1, &f->ui_vbo.buffer, &off);
        vkCmdDraw(cmd, ui_vert_count, 1, 0, 0);
    }
    vkCmdEndRendering(cmd);

    cmd_img_barrier(cmd, swap_img,
        VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL, VK_IMAGE_LAYOUT_PRESENT_SRC_KHR,
        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, VK_ACCESS_2_COLOR_ATTACHMENT_WRITE_BIT,
        VK_PIPELINE_STAGE_2_BOTTOM_OF_PIPE_BIT, 0);

    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, f->timestamp_pool, 8);
    vkEndCommandBuffer(cmd);

    VkSemaphoreSubmitInfo wait_s = { VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO, NULL, f->image_available, 0, VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, 0 };
    VkSemaphoreSubmitInfo sig_s = { VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO, NULL, c->render_finished[swap_idx], 0, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, 0 };
    VkCommandBufferSubmitInfo csub = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO, NULL, cmd, 0 };
    VkSubmitInfo2 sub = { VK_STRUCTURE_TYPE_SUBMIT_INFO_2, NULL, 0, 1, &wait_s, 1, &csub, 1, &sig_s };

    vkQueueSubmit2(c->queue, 1, &sub, f->in_flight);
    f->submitted_once = 1;

    VkPresentInfoKHR pi = {0};
    pi.sType = VK_STRUCTURE_TYPE_PRESENT_INFO_KHR;
    pi.waitSemaphoreCount = 1;
    pi.pWaitSemaphores = &c->render_finished[swap_idx];
    pi.swapchainCount = 1;
    pi.pSwapchains = &c->swapchain;
    pi.pImageIndices = &swap_idx;

    VkResult pres = vkQueuePresentKHR(c->queue, &pi);
    c->last_swap_idx = swap_idx;
    if (pres == VK_ERROR_OUT_OF_DATE_KHR || pres == VK_SUBOPTIMAL_KHR) return 2;
    return 1;
}

int32_t sand_vk_readback_image_rgba(uint64_t ctx_h, int32_t which, uint8_t* out_rgba, uint32_t max_bytes, uint32_t* out_w, uint32_t* out_h, int32_t* out_bgra) {
    SandVkContext* c = (SandVkContext*)(uintptr_t)ctx_h;
    if (!c) return 0;
    vkDeviceWaitIdle(c->device);

    VkImage src = VK_NULL_HANDLE;
    VkImageLayout orig_layout = VK_IMAGE_LAYOUT_GENERAL;
    uint32_t w = 0, h = 0;
    int bgra = 0;

    if (which == 0) {
        src = c->sim_images[15].image;
        w = c->sim_images[15].width;
        h = c->sim_images[15].height;
    } else if (which == 1 && c->swapchain_supports_transfer_src && c->last_swap_idx < c->swapchain_count) {
        src = c->swapchain_images[c->last_swap_idx];
        orig_layout = VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
        w = c->swapchain_w;
        h = c->swapchain_h;
        bgra = (c->swapchain_format == VK_FORMAT_B8G8R8A8_UNORM || c->swapchain_format == VK_FORMAT_B8G8R8A8_SRGB) ? 1 : 0;
    } else if (which == 2) {
        src = c->sim_images[16].image;
        w = c->sim_images[16].width;
        h = c->sim_images[16].height;
    } else {
        src = c->sim_images[15].image;
        w = c->sim_images[15].width;
        h = c->sim_images[15].height;
    }

    uint64_t sz = (uint64_t)w * (uint64_t)h * 4ULL;
    if (!src || sz == 0 || sz > (uint64_t)max_bytes) return 0;

    SandVkBuffer staging;
    if (!vk_create_buffer(c, sz, VK_BUFFER_USAGE_TRANSFER_DST_BIT, 1, &staging)) return 0;

    vkResetFences(c->device, 1, &c->imm_fence);
    vkResetCommandBuffer(c->imm_cmd, 0);
    VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
    vkBeginCommandBuffer(c->imm_cmd, &bi);

    cmd_img_barrier(c->imm_cmd, src, orig_layout, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
        VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_MEMORY_WRITE_BIT,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT);

    VkBufferImageCopy reg = {0};
    reg.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    reg.imageSubresource.layerCount = 1;
    reg.imageExtent.width = w;
    reg.imageExtent.height = h;
    reg.imageExtent.depth = 1;
    vkCmdCopyImageToBuffer(c->imm_cmd, src, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, staging.buffer, 1, &reg);

    if (orig_layout == VK_IMAGE_LAYOUT_PRESENT_SRC_KHR) {
        cmd_img_barrier(c->imm_cmd, src, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, orig_layout,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_2_BOTTOM_OF_PIPE_BIT, 0);
    } else {
        cmd_img_barrier(c->imm_cmd, src, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, orig_layout,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT);
    }

    vkEndCommandBuffer(c->imm_cmd);
    VkCommandBufferSubmitInfo csub = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO, NULL, c->imm_cmd, 0 };
    VkSubmitInfo2 sub = { VK_STRUCTURE_TYPE_SUBMIT_INFO_2, NULL, 0, 0, NULL, 1, &csub, 0, NULL };
    vkQueueSubmit2(c->queue, 1, &sub, c->imm_fence);
    vkWaitForFences(c->device, 1, &c->imm_fence, VK_TRUE, UINT64_MAX);

    memcpy(out_rgba, staging.mapped, (size_t)sz);
    vk_destroy_buffer(c, &staging);

    *out_w = w;
    *out_h = h;
    *out_bgra = bgra;
    return 1;
}
