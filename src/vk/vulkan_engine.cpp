#include "vk/vulkan_engine.hpp"

#include <SDL3/SDL_vulkan.h>
#include <imgui.h>
#include <imgui_impl_sdl3.h>
#include <imgui_impl_vulkan.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>

namespace sandshot::vk {

namespace {

inline std::uint32_t divCeil(std::uint32_t a, std::uint32_t b) {
    return (a + b - 1u) / b;
}

void cmdComputeBarrier(VkCommandBuffer cmd) {
    VkMemoryBarrier2 barrier{};
    barrier.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2;
    barrier.srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT;
    barrier.srcAccessMask = VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT;
    barrier.dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT;
    barrier.dstAccessMask = VK_ACCESS_2_SHADER_STORAGE_READ_BIT |
                            VK_ACCESS_2_SHADER_SAMPLED_READ_BIT |
                            VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT;

    VkDependencyInfo dep{};
    dep.sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO;
    dep.memoryBarrierCount = 1;
    dep.pMemoryBarriers = &barrier;
    vkCmdPipelineBarrier2(cmd, &dep);
}

void cmdImageBarrier(
    VkCommandBuffer cmd,
    VkImage image,
    VkImageLayout oldLayout,
    VkImageLayout newLayout,
    VkPipelineStageFlags2 srcStage,
    VkAccessFlags2 srcAccess,
    VkPipelineStageFlags2 dstStage,
    VkAccessFlags2 dstAccess
) {
    VkImageMemoryBarrier2 barrier{};
    barrier.sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER_2;
    barrier.srcStageMask = srcStage;
    barrier.srcAccessMask = srcAccess;
    barrier.dstStageMask = dstStage;
    barrier.dstAccessMask = dstAccess;
    barrier.oldLayout = oldLayout;
    barrier.newLayout = newLayout;
    barrier.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    barrier.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    barrier.image = image;
    barrier.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};

    VkDependencyInfo dep{};
    dep.sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO;
    dep.imageMemoryBarrierCount = 1;
    dep.pImageMemoryBarriers = &barrier;
    vkCmdPipelineBarrier2(cmd, &dep);
}

void checkVkResult(VkResult err) {
    if (err != VK_SUCCESS) {
        std::cerr << "[Vulkan/ImGui] VkResult error: " << static_cast<int>(err) << "\n";
    }
}

} // namespace

VulkanEngine::~VulkanEngine() {
    shutdown();
}

VKAPI_ATTR VkBool32 VKAPI_CALL VulkanEngine::debugCallback(
    VkDebugUtilsMessageSeverityFlagBitsEXT severity,
    VkDebugUtilsMessageTypeFlagsEXT /*type*/,
    const VkDebugUtilsMessengerCallbackDataEXT* data,
    void* userData
) {
    if (severity >= VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT) {
        auto* self = static_cast<VulkanEngine*>(userData);
        if (severity >= VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT && self) {
            ++self->m_validationErrors;
        }
        const char* tag = (severity >= VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT) ? "ERROR" : "WARN";
        std::cerr << "[Vulkan Validation " << tag << "] " << data->pMessage << "\n";
    }
    return VK_FALSE;
}

bool VulkanEngine::init(SDL_Window* window, bool enableValidation) {
    m_window = window;
    if (!initVulkan(enableValidation)) return false;
    if (!initSwapchain()) return false;
    if (!initCommandsAndSync()) return false;
    if (!initDescriptorsAndPipelines()) return false;

    const auto& preset = sim::kQualityPresets[sim::kDefaultQualityPreset];
    createSimResources(preset.simWidth, preset.simHeight, preset.fluidWidth, preset.fluidHeight);
    updateDescriptorSets();
    bakeSpriteAtlas();

    if (!initImGui()) return false;

    m_initialized = true;
    return true;
}

void VulkanEngine::shutdown() {
    if (!m_initialized && m_device == VK_NULL_HANDLE) return;

    if (m_device != VK_NULL_HANDLE) {
        vkDeviceWaitIdle(m_device);
    }

    if (m_initialized) {
        ImGui_ImplVulkan_Shutdown();
        ImGui_ImplSDL3_Shutdown();
        ImGui::DestroyContext();
    }

    destroySimResources();
    destroyImage(m_spriteAlbedoImg);
    destroyImage(m_spriteNormalImg);
    destroyBuffer(m_particleSsbo);

    auto destroyPipe = [&](VkPipeline& p) {
        if (p != VK_NULL_HANDLE) {
            vkDestroyPipeline(m_device, p, nullptr);
            p = VK_NULL_HANDLE;
        }
    };
    destroyPipe(m_pipeTerrainInit);
    destroyPipe(m_pipeJfaSdf);
    destroyPipe(m_pipeFluidInject);
    destroyPipe(m_pipeFluidAdvect);
    destroyPipe(m_pipeFluidVorticity);
    destroyPipe(m_pipeFluidDivergence);
    destroyPipe(m_pipeFluidPressure);
    destroyPipe(m_pipeFluidGradient);
    destroyPipe(m_pipeSandCa);
    destroyPipe(m_pipeParticles);
    destroyPipe(m_pipeSpriteBake);
    destroyPipe(m_pipeComposite);
    destroyPipe(m_pipeBloomH);
    destroyPipe(m_pipeBloomV);

    if (m_simPipelineLayout != VK_NULL_HANDLE) vkDestroyPipelineLayout(m_device, m_simPipelineLayout, nullptr);
    if (m_simSetLayout != VK_NULL_HANDLE) vkDestroyDescriptorSetLayout(m_device, m_simSetLayout, nullptr);
    if (m_simDescPool != VK_NULL_HANDLE) vkDestroyDescriptorPool(m_device, m_simDescPool, nullptr);
    if (m_linearClampSampler != VK_NULL_HANDLE) vkDestroySampler(m_device, m_linearClampSampler, nullptr);

    for (auto& f : m_frames) {
        destroyBuffer(f.paramsUbo);
        destroyBuffer(f.emitterSsbo);
        destroyBuffer(f.entitySsbo);
        destroyBuffer(f.hitboxSsbo);
        if (f.timestampPool != VK_NULL_HANDLE) vkDestroyQueryPool(m_device, f.timestampPool, nullptr);
        if (f.inFlight != VK_NULL_HANDLE) vkDestroyFence(m_device, f.inFlight, nullptr);
        if (f.imageAvailable != VK_NULL_HANDLE) vkDestroySemaphore(m_device, f.imageAvailable, nullptr);
        if (f.cmdPool != VK_NULL_HANDLE) vkDestroyCommandPool(m_device, f.cmdPool, nullptr);
    }

    if (m_immFence != VK_NULL_HANDLE) vkDestroyFence(m_device, m_immFence, nullptr);
    if (m_immCmdPool != VK_NULL_HANDLE) vkDestroyCommandPool(m_device, m_immCmdPool, nullptr);

    destroySwapchain();

    if (m_allocator != VK_NULL_HANDLE) {
        vmaDestroyAllocator(m_allocator);
        m_allocator = VK_NULL_HANDLE;
    }

    if (m_device != VK_NULL_HANDLE) {
        vkDestroyDevice(m_device, nullptr);
        m_device = VK_NULL_HANDLE;
    }
    if (m_surface != VK_NULL_HANDLE) {
        vkDestroySurfaceKHR(m_instance, m_surface, nullptr);
        m_surface = VK_NULL_HANDLE;
    }
    if (m_debugMessenger != VK_NULL_HANDLE) {
        vkb::destroy_debug_utils_messenger(m_instance, m_debugMessenger);
        m_debugMessenger = VK_NULL_HANDLE;
    }
    if (m_instance != VK_NULL_HANDLE) {
        vkDestroyInstance(m_instance, nullptr);
        m_instance = VK_NULL_HANDLE;
    }
    m_initialized = false;
}

bool VulkanEngine::initVulkan(bool enableValidation) {
    vkb::InstanceBuilder instBuilder;
    instBuilder
        .set_app_name("Sandshot")
        .set_engine_name("Sandshot Vulkan 1.3 Engine")
        .require_api_version(1, 3, 0);

    if (enableValidation) {
        instBuilder
            .request_validation_layers(true)
            .set_debug_callback(debugCallback)
            .set_debug_callback_user_data_pointer(this);
    }

    auto instRet = instBuilder.build();
    if (!instRet) {
        std::cerr << "Failed to create Vulkan instance: " << instRet.error().message() << "\n";
        return false;
    }
    m_vkbInstance = instRet.value();
    m_instance = m_vkbInstance.instance;
    m_debugMessenger = m_vkbInstance.debug_messenger;

    if (!SDL_Vulkan_CreateSurface(m_window, m_instance, nullptr, &m_surface)) {
        std::cerr << "SDL_Vulkan_CreateSurface failed: " << SDL_GetError() << "\n";
        return false;
    }

    VkPhysicalDeviceVulkan13Features feat13{};
    feat13.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES;
    feat13.synchronization2 = VK_TRUE;
    feat13.dynamicRendering = VK_TRUE;

    VkPhysicalDeviceFeatures feat10{};
    feat10.shaderStorageImageExtendedFormats = VK_TRUE;

    vkb::PhysicalDeviceSelector selector{m_vkbInstance};
    auto physRet = selector
        .set_minimum_version(1, 3)
        .set_surface(m_surface)
        .set_required_features_13(feat13)
        .set_required_features(feat10)
        .select();

    if (!physRet) {
        std::cerr << "Failed to select Vulkan 1.3 GPU: " << physRet.error().message() << "\n";
        return false;
    }
    vkb::PhysicalDevice vkbPhys = physRet.value();
    m_physicalDevice = vkbPhys.physical_device;
    m_gpuName = vkbPhys.properties.deviceName;
    m_timestampPeriodNs = vkbPhys.properties.limits.timestampPeriod;

    vkb::DeviceBuilder devBuilder{vkbPhys};
    auto devRet = devBuilder.build();
    if (!devRet) {
        std::cerr << "Failed to create Vulkan device: " << devRet.error().message() << "\n";
        return false;
    }
    vkb::Device vkbDev = devRet.value();
    m_device = vkbDev.device;

    auto qRet = vkbDev.get_queue(vkb::QueueType::graphics);
    auto qfRet = vkbDev.get_queue_index(vkb::QueueType::graphics);
    if (!qRet || !qfRet) {
        std::cerr << "Failed to acquire Vulkan graphics+compute queue\n";
        return false;
    }
    m_graphicsQueue = qRet.value();
    m_graphicsQueueFamily = qfRet.value();

    VmaAllocatorCreateInfo allocInfo{};
    allocInfo.vulkanApiVersion = VK_API_VERSION_1_3;
    allocInfo.physicalDevice = m_physicalDevice;
    allocInfo.device = m_device;
    allocInfo.instance = m_instance;
    if (vmaCreateAllocator(&allocInfo, &m_allocator) != VK_SUCCESS) {
        std::cerr << "vmaCreateAllocator failed\n";
        return false;
    }

    return true;
}

bool VulkanEngine::initSwapchain() {
    int winW = 1280;
    int winH = 720;
    SDL_GetWindowSizeInPixels(m_window, &winW, &winH);
    winW = std::max(winW, 64);
    winH = std::max(winH, 64);

    VkSurfaceCapabilitiesKHR surfCaps{};
    vkGetPhysicalDeviceSurfaceCapabilitiesKHR(m_physicalDevice, m_surface, &surfCaps);
    m_swapchainSupportsTransferSrc = (surfCaps.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_SRC_BIT) != 0;
    VkImageUsageFlags scUsage = VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT;
    if (m_swapchainSupportsTransferSrc) {
        scUsage |= VK_IMAGE_USAGE_TRANSFER_SRC_BIT;
    }

    vkb::SwapchainBuilder scBuilder{m_physicalDevice, m_device, m_surface};
    scBuilder
        .set_desired_format(VkSurfaceFormatKHR{VK_FORMAT_B8G8R8A8_UNORM, VK_COLOR_SPACE_SRGB_NONLINEAR_KHR})
        .add_fallback_format(VkSurfaceFormatKHR{VK_FORMAT_R8G8B8A8_UNORM, VK_COLOR_SPACE_SRGB_NONLINEAR_KHR})
        .set_desired_extent(static_cast<std::uint32_t>(winW), static_cast<std::uint32_t>(winH))
        .add_image_usage_flags(scUsage)
        .set_desired_min_image_count(3);

    if (m_vsync) {
        scBuilder.set_desired_present_mode(VK_PRESENT_MODE_FIFO_KHR);
    } else {
        scBuilder
            .set_desired_present_mode(VK_PRESENT_MODE_MAILBOX_KHR)
            .add_fallback_present_mode(VK_PRESENT_MODE_IMMEDIATE_KHR)
            .add_fallback_present_mode(VK_PRESENT_MODE_FIFO_KHR);
    }

    auto scRet = scBuilder.build();
    if (!scRet) {
        std::cerr << "Swapchain creation failed: " << scRet.error().message() << "\n";
        return false;
    }

    m_vkbSwapchain = scRet.value();
    m_swapchain = m_vkbSwapchain.swapchain;
    m_swapchainFormat = m_vkbSwapchain.image_format;
    m_swapchainExtent = m_vkbSwapchain.extent;
    m_swapchainImages = m_vkbSwapchain.get_images().value();
    m_swapchainViews = m_vkbSwapchain.get_image_views().value();

    m_renderFinishedSemaphores.resize(m_swapchainImages.size(), VK_NULL_HANDLE);
    VkSemaphoreCreateInfo semInfo{VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO, nullptr, 0};
    for (auto& sem : m_renderFinishedSemaphores) {
        vkCreateSemaphore(m_device, &semInfo, nullptr, &sem);
    }

    computeViewportRect();
    return true;
}

void VulkanEngine::destroySwapchain() {
    for (auto sem : m_renderFinishedSemaphores) {
        if (sem != VK_NULL_HANDLE) vkDestroySemaphore(m_device, sem, nullptr);
    }
    m_renderFinishedSemaphores.clear();

    if (!m_swapchainViews.empty()) {
        m_vkbSwapchain.destroy_image_views(m_swapchainViews);
        m_swapchainViews.clear();
    }
    if (m_swapchain != VK_NULL_HANDLE) {
        vkb::destroy_swapchain(m_vkbSwapchain);
        m_swapchain = VK_NULL_HANDLE;
    }
    m_swapchainImages.clear();
}

bool VulkanEngine::recreateSwapchain() {
    int winW = 0, winH = 0;
    SDL_GetWindowSizeInPixels(m_window, &winW, &winH);
    if (winW == 0 || winH == 0) {
        return false;
    }

    vkDeviceWaitIdle(m_device);
    destroySwapchain();
    if (!initSwapchain()) {
        return false;
    }
    ImGui_ImplVulkan_SetMinImageCount(std::max<std::uint32_t>(2u, static_cast<std::uint32_t>(m_swapchainImages.size())));
    m_resizePending = false;
    return true;
}

void VulkanEngine::onWindowResized() {
    m_resizePending = true;
}

void VulkanEngine::setVsync(bool enabled) {
    if (m_vsync != enabled) {
        m_vsync = enabled;
        m_resizePending = true;
    }
}

void VulkanEngine::computeViewportRect() {
    const float targetAspect = 16.0f / 9.0f;
    const float sw = static_cast<float>(m_swapchainExtent.width);
    const float sh = static_cast<float>(m_swapchainExtent.height);
    const float curAspect = sw / std::max(1.0f, sh);

    if (curAspect > targetAspect) {
        m_viewport.h = static_cast<int>(m_swapchainExtent.height);
        m_viewport.w = static_cast<int>(std::round(sh * targetAspect));
        m_viewport.x = (static_cast<int>(m_swapchainExtent.width) - m_viewport.w) / 2;
        m_viewport.y = 0;
    } else {
        m_viewport.w = static_cast<int>(m_swapchainExtent.width);
        m_viewport.h = static_cast<int>(std::round(sw / targetAspect));
        m_viewport.x = 0;
        m_viewport.y = (static_cast<int>(m_swapchainExtent.height) - m_viewport.h) / 2;
    }
}

game::Vec2 VulkanEngine::screenToArena(float mx, float my, float arenaW, float arenaH) const {
    // Convert logical SDL mouse coords to pixel coords (handles Wayland HiDPI scaling cleanly)
    int winW = 1, winH = 1, pixW = 1, pixH = 1;
    SDL_GetWindowSize(m_window, &winW, &winH);
    SDL_GetWindowSizeInPixels(m_window, &pixW, &pixH);
    const float scaleX = static_cast<float>(pixW) / static_cast<float>(std::max(1, winW));
    const float scaleY = static_cast<float>(pixH) / static_cast<float>(std::max(1, winH));

    const float px = mx * scaleX;
    const float py = my * scaleY;

    const float sx = (px - static_cast<float>(m_viewport.x)) / static_cast<float>(std::max(1, m_viewport.w));
    const float sy = (py - static_cast<float>(m_viewport.y)) / static_cast<float>(std::max(1, m_viewport.h));

    // Exact inverse of the 2.5D tilted perspective projection (matches shaders/common/types.glsl!)
    constexpr float kD0 = 1.24f;
    constexpr float kD1 = 0.78f;
    constexpr float kTopY = 0.11f;
    constexpr float kBotY = 0.94f;
    constexpr float kScaleX = 1.00f;

    const float tNorm = std::clamp((sy - kTopY) / (kBotY - kTopY), 0.0f, 1.0f);
    const float v = (tNorm * kD0) / (kD1 + tNorm * (kD0 - kD1));
    const float d = kD0 + (kD1 - kD0) * v;
    const float u = std::clamp(0.5f + (sx - 0.5f) * (d / kScaleX), 0.0f, 1.0f);

    return {u * arenaW, v * arenaH};
}

game::Vec2 VulkanEngine::arenaToScreen(game::Vec2 arenaPos, float z, float arenaW, float arenaH) const {
    constexpr float kD0 = 1.24f;
    constexpr float kD1 = 0.78f;
    constexpr float kTopY = 0.11f;
    constexpr float kBotY = 0.94f;
    constexpr float kScaleX = 1.00f;
    constexpr float kLiftZ = 0.92f;

    const float u = arenaPos.x / std::max(1.0f, arenaW);
    const float v = arenaPos.y / std::max(1.0f, arenaH);
    const float d = kD0 + (kD1 - kD0) * std::clamp(v, -0.35f, 1.35f);
    const float invD = 1.0f / std::max(d, 0.25f);
    const float sx = 0.5f + (u - 0.5f) * (kScaleX * invD);
    const float tNorm = (v * kD1) * invD;
    const float sy = kTopY + (kBotY - kTopY) * tNorm - (z / std::max(1.0f, arenaH)) * (kLiftZ * invD);

    const float px = static_cast<float>(m_viewport.x) + sx * static_cast<float>(m_viewport.w);
    const float py = static_cast<float>(m_viewport.y) + sy * static_cast<float>(m_viewport.h);

    int winW = 1, winH = 1, pixW = 1, pixH = 1;
    SDL_GetWindowSize(m_window, &winW, &winH);
    SDL_GetWindowSizeInPixels(m_window, &pixW, &pixH);
    const float invScaleX = static_cast<float>(std::max(1, winW)) / static_cast<float>(std::max(1, pixW));
    const float invScaleY = static_cast<float>(std::max(1, winH)) / static_cast<float>(std::max(1, pixH));

    return {px * invScaleX, py * invScaleY};
}

bool VulkanEngine::initCommandsAndSync() {
    VkCommandPoolCreateInfo poolInfo{};
    poolInfo.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
    poolInfo.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
    poolInfo.queueFamilyIndex = m_graphicsQueueFamily;

    VkSemaphoreCreateInfo semInfo{VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO, nullptr, 0};
    VkFenceCreateInfo fenceInfo{VK_STRUCTURE_TYPE_FENCE_CREATE_INFO, nullptr, VK_FENCE_CREATE_SIGNALED_BIT};

    VkQueryPoolCreateInfo qpInfo{};
    qpInfo.sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO;
    qpInfo.queryType = VK_QUERY_TYPE_TIMESTAMP;
    qpInfo.queryCount = kTimestampsPerFrame;

    for (auto& f : m_frames) {
        if (vkCreateCommandPool(m_device, &poolInfo, nullptr, &f.cmdPool) != VK_SUCCESS) return false;

        VkCommandBufferAllocateInfo allocInfo{};
        allocInfo.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        allocInfo.commandPool = f.cmdPool;
        allocInfo.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        allocInfo.commandBufferCount = 1;
        if (vkAllocateCommandBuffers(m_device, &allocInfo, &f.cmd) != VK_SUCCESS) return false;

        if (vkCreateSemaphore(m_device, &semInfo, nullptr, &f.imageAvailable) != VK_SUCCESS) return false;
        if (vkCreateFence(m_device, &fenceInfo, nullptr, &f.inFlight) != VK_SUCCESS) return false;
        if (vkCreateQueryPool(m_device, &qpInfo, nullptr, &f.timestampPool) != VK_SUCCESS) return false;

        // Per-FIF persistently-mapped sequential-write buffers (zero-copy over AMD 860M UMA!)
        constexpr VmaAllocationCreateFlags kHostMapFlags =
            VMA_ALLOCATION_CREATE_HOST_ACCESS_SEQUENTIAL_WRITE_BIT | VMA_ALLOCATION_CREATE_MAPPED_BIT;

        f.paramsUbo = createBuffer(sizeof(sim::GpuSimParams), VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT,
                                   VMA_MEMORY_USAGE_AUTO, kHostMapFlags);
        f.emitterSsbo = createBuffer(sizeof(sim::GpuEmitter) * kMaxEmitters, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT,
                                     VMA_MEMORY_USAGE_AUTO, kHostMapFlags);
        f.entitySsbo = createBuffer(sizeof(sim::GpuEntity) * kMaxEntities, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT,
                                    VMA_MEMORY_USAGE_AUTO, kHostMapFlags);
        f.hitboxSsbo = createBuffer(sizeof(sim::GpuHitbox) * kMaxHitboxes, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT,
                                    VMA_MEMORY_USAGE_AUTO, kHostMapFlags);
    }

    if (vkCreateCommandPool(m_device, &poolInfo, nullptr, &m_immCmdPool) != VK_SUCCESS) return false;
    VkCommandBufferAllocateInfo immAlloc{};
    immAlloc.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    immAlloc.commandPool = m_immCmdPool;
    immAlloc.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    immAlloc.commandBufferCount = 1;
    if (vkAllocateCommandBuffers(m_device, &immAlloc, &m_immCmd) != VK_SUCCESS) return false;

    VkFenceCreateInfo immFenceInfo{VK_STRUCTURE_TYPE_FENCE_CREATE_INFO, nullptr, 0};
    if (vkCreateFence(m_device, &immFenceInfo, nullptr, &m_immFence) != VK_SUCCESS) return false;

    // Linear clamp-to-edge sampler for fluid advection & HDR bloom
    VkSamplerCreateInfo sampInfo{};
    sampInfo.sType = VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO;
    sampInfo.magFilter = VK_FILTER_LINEAR;
    sampInfo.minFilter = VK_FILTER_LINEAR;
    sampInfo.mipmapMode = VK_SAMPLER_MIPMAP_MODE_NEAREST;
    sampInfo.addressModeU = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    sampInfo.addressModeV = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    sampInfo.addressModeW = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    if (vkCreateSampler(m_device, &sampInfo, nullptr, &m_linearClampSampler) != VK_SUCCESS) return false;

    return true;
}

bool VulkanEngine::initDescriptorsAndPipelines() {
    std::vector<VkDescriptorSetLayoutBinding> bindings;
    auto addBinding = [&](std::uint32_t idx, VkDescriptorType type) {
        VkDescriptorSetLayoutBinding b{};
        b.binding = idx;
        b.descriptorType = type;
        b.descriptorCount = 1;
        b.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
        bindings.push_back(b);
    };

    addBinding(0, VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER);         // uParams
    addBinding(1, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER);         // bEmitters
    addBinding(2, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER);         // bEntities
    addBinding(3, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER);         // bHitboxes
    addBinding(4, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER);         // bParticles
    addBinding(5, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);          // uSand0
    addBinding(6, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);          // uSand1
    addBinding(7, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);          // uParticleOverlay
    addBinding(8, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);          // uVel0
    addBinding(9, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);          // uVel1
    addBinding(10, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sVel0
    addBinding(11, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sVel1
    addBinding(12, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uDye0
    addBinding(13, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uDye1
    addBinding(14, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sDye0
    addBinding(15, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sDye1
    addBinding(16, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uDivCurl
    addBinding(17, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uPress0
    addBinding(18, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uPress1
    addBinding(19, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uObstacleSdf
    addBinding(20, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uHdr
    addBinding(21, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sHdr
    addBinding(22, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uBloomA
    addBinding(23, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sBloomA
    addBinding(24, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uOutput
    addBinding(25, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uJfaScratch
    addBinding(26, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sLight (baked SDF shadows + braziers + AO in uJfaScratch)
    addBinding(27, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uGroundBase (immutable terrain for organic regrowth)
    addBinding(28, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uSpriteAlbedo
    addBinding(29, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sSpriteAlbedo
    addBinding(30, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE);         // uSpriteNormal
    addBinding(31, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER);// sSpriteNormal

    VkDescriptorSetLayoutCreateInfo dslInfo{};
    dslInfo.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
    dslInfo.bindingCount = static_cast<std::uint32_t>(bindings.size());
    dslInfo.pBindings = bindings.data();
    if (vkCreateDescriptorSetLayout(m_device, &dslInfo, nullptr, &m_simSetLayout) != VK_SUCCESS) return false;

    std::array<VkDescriptorPoolSize, 4> poolSizes{{
        {VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, 4 * kFramesInFlight},
        {VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 8 * kFramesInFlight},
        {VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, 32 * kFramesInFlight},
        {VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, 20 * kFramesInFlight},
    }};

    VkDescriptorPoolCreateInfo dpInfo{};
    dpInfo.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dpInfo.maxSets = kFramesInFlight;
    dpInfo.poolSizeCount = static_cast<std::uint32_t>(poolSizes.size());
    dpInfo.pPoolSizes = poolSizes.data();
    if (vkCreateDescriptorPool(m_device, &dpInfo, nullptr, &m_simDescPool) != VK_SUCCESS) return false;

    std::array<VkDescriptorSetLayout, kFramesInFlight> setLayouts{m_simSetLayout, m_simSetLayout};
    std::array<VkDescriptorSet, kFramesInFlight> sets{};
    VkDescriptorSetAllocateInfo dsAlloc{};
    dsAlloc.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
    dsAlloc.descriptorPool = m_simDescPool;
    dsAlloc.descriptorSetCount = kFramesInFlight;
    dsAlloc.pSetLayouts = setLayouts.data();
    if (vkAllocateDescriptorSets(m_device, &dsAlloc, sets.data()) != VK_SUCCESS) return false;
    for (std::uint32_t i = 0; i < kFramesInFlight; ++i) {
        m_frames[i].simSet = sets[i];
    }

    VkPushConstantRange pcRange{};
    pcRange.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
    pcRange.offset = 0;
    pcRange.size = sizeof(sim::PushConstants);

    VkPipelineLayoutCreateInfo plInfo{};
    plInfo.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
    plInfo.setLayoutCount = 1;
    plInfo.pSetLayouts = &m_simSetLayout;
    plInfo.pushConstantRangeCount = 1;
    plInfo.pPushConstantRanges = &pcRange;
    if (vkCreatePipelineLayout(m_device, &plInfo, nullptr, &m_simPipelineLayout) != VK_SUCCESS) return false;

    // Load all compute pipelines
    m_pipeTerrainInit     = createComputePipeline("sim/terrain_init.comp.spv");
    m_pipeJfaSdf          = createComputePipeline("sim/jfa_sdf.comp.spv");
    m_pipeFluidInject     = createComputePipeline("sim/fluid_inject.comp.spv");
    m_pipeFluidAdvect     = createComputePipeline("sim/fluid_advect.comp.spv");
    m_pipeFluidVorticity  = createComputePipeline("sim/fluid_vorticity.comp.spv");
    m_pipeFluidDivergence = createComputePipeline("sim/fluid_divergence.comp.spv");
    m_pipeFluidPressure   = createComputePipeline("sim/fluid_pressure.comp.spv");
    m_pipeFluidGradient   = createComputePipeline("sim/fluid_gradient.comp.spv");
    m_pipeSandCa          = createComputePipeline("sim/sand_ca.comp.spv");
    m_pipeParticles       = createComputePipeline("sim/particles.comp.spv");
    m_pipeSpriteBake      = createComputePipeline("render/sprite_bake.comp.spv");
    m_pipeComposite       = createComputePipeline("render/composite.comp.spv");
    m_pipeBloomH          = createComputePipeline("render/bloom_h.comp.spv");
    m_pipeBloomV          = createComputePipeline("render/bloom_v.comp.spv");

    return m_pipeTerrainInit && m_pipeJfaSdf && m_pipeFluidInject && m_pipeFluidAdvect &&
           m_pipeFluidVorticity && m_pipeFluidDivergence && m_pipeFluidPressure &&
           m_pipeFluidGradient && m_pipeSandCa && m_pipeParticles && m_pipeSpriteBake &&
           m_pipeComposite && m_pipeBloomH && m_pipeBloomV;
}

bool VulkanEngine::initImGui() {
    IMGUI_CHECKVERSION();
    ImGui::CreateContext();
    ImGuiIO& io = ImGui::GetIO();
    io.IniFilename = nullptr; // keep workspace clean

    // Load crisp TrueType game fonts across Arch/Omarchy, Debian/Ubuntu, and Fedora (with safe fallback)
    namespace fs = std::filesystem;
    auto findFirstFont = [&](std::initializer_list<const char*> candidates) -> const char* {
        for (const char* path : candidates) {
            if (fs::exists(path)) return path;
        }
        return nullptr;
    };

    const char* uiFontPath = findFirstFont({
        "/usr/share/fonts/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/google-noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf",
    });
    const char* titleFontPath = findFirstFont({
        "/usr/share/fonts/noto/NotoSans-Black.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Black.ttf",
        "/usr/share/fonts/google-noto/NotoSans-Black.ttf",
        uiFontPath ? uiFontPath : "",
    });

    if (uiFontPath) {
        io.Fonts->AddFontFromFileTTF(uiFontPath, 18.0f);
    } else {
        io.Fonts->AddFontDefault();
    }
    if (titleFontPath && titleFontPath[0] != '\0') {
        io.Fonts->AddFontFromFileTTF(titleFontPath, 44.0f);
    }

    ImGui::StyleColorsDark();

    ImGuiStyle& style = ImGui::GetStyle();
    style.WindowRounding = 12.0f;
    style.FrameRounding = 7.0f;
    style.GrabRounding = 6.0f;
    style.WindowPadding = ImVec2(22.0f, 20.0f);
    style.ItemSpacing = ImVec2(10.0f, 10.0f);
    style.WindowBorderSize = 1.5f;
    style.Colors[ImGuiCol_WindowBg]        = ImVec4(0.06f, 0.09f, 0.14f, 0.94f);
    style.Colors[ImGuiCol_Border]          = ImVec4(0.86f, 0.70f, 0.30f, 0.78f);
    style.Colors[ImGuiCol_TitleBgActive]   = ImVec4(0.10f, 0.16f, 0.24f, 0.98f);
    style.Colors[ImGuiCol_Button]          = ImVec4(0.14f, 0.22f, 0.33f, 0.92f);
    style.Colors[ImGuiCol_ButtonHovered]   = ImVec4(0.22f, 0.34f, 0.48f, 0.98f);
    style.Colors[ImGuiCol_ButtonActive]    = ImVec4(0.18f, 0.30f, 0.44f, 1.00f);
    style.Colors[ImGuiCol_FrameBg]         = ImVec4(0.11f, 0.17f, 0.26f, 0.92f);
    style.Colors[ImGuiCol_FrameBgHovered]  = ImVec4(0.16f, 0.25f, 0.38f, 0.96f);
    style.Colors[ImGuiCol_SliderGrab]      = ImVec4(0.92f, 0.75f, 0.28f, 1.00f);
    style.Colors[ImGuiCol_CheckMark]       = ImVec4(0.96f, 0.80f, 0.32f, 1.00f);
    style.Colors[ImGuiCol_Text]            = ImVec4(0.95f, 0.96f, 0.98f, 1.00f);

    if (!ImGui_ImplSDL3_InitForVulkan(m_window)) {
        std::cerr << "ImGui_ImplSDL3_InitForVulkan failed\n";
        return false;
    }

    VkPipelineRenderingCreateInfoKHR renderingInfo{};
    renderingInfo.sType = VK_STRUCTURE_TYPE_PIPELINE_RENDERING_CREATE_INFO_KHR;
    renderingInfo.colorAttachmentCount = 1;
    renderingInfo.pColorAttachmentFormats = &m_swapchainFormat;

    ImGui_ImplVulkan_InitInfo initInfo{};
    initInfo.ApiVersion = VK_API_VERSION_1_3;
    initInfo.Instance = m_instance;
    initInfo.PhysicalDevice = m_physicalDevice;
    initInfo.Device = m_device;
    initInfo.QueueFamily = m_graphicsQueueFamily;
    initInfo.Queue = m_graphicsQueue;
    initInfo.DescriptorPoolSize = 32;
    initInfo.MinImageCount = 2;
    initInfo.ImageCount = std::max<std::uint32_t>(2u, static_cast<std::uint32_t>(m_swapchainImages.size()));
    initInfo.UseDynamicRendering = true;
    initInfo.PipelineInfoMain.PipelineRenderingCreateInfo = renderingInfo;
    initInfo.CheckVkResultFn = checkVkResult;

    if (!ImGui_ImplVulkan_Init(&initInfo)) {
        std::cerr << "ImGui_ImplVulkan_Init failed\n";
        return false;
    }
    return true;
}

AllocatedImage VulkanEngine::createImage2D(std::uint32_t w, std::uint32_t h, VkFormat fmt, VkImageUsageFlags usage) {
    AllocatedImage out{};
    out.format = fmt;
    out.extent = {w, h};

    VkImageCreateInfo imgInfo{};
    imgInfo.sType = VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO;
    imgInfo.imageType = VK_IMAGE_TYPE_2D;
    imgInfo.format = fmt;
    imgInfo.extent = {w, h, 1};
    imgInfo.mipLevels = 1;
    imgInfo.arrayLayers = 1;
    imgInfo.samples = VK_SAMPLE_COUNT_1_BIT;
    imgInfo.tiling = VK_IMAGE_TILING_OPTIMAL;
    imgInfo.usage = usage;
    imgInfo.initialLayout = VK_IMAGE_LAYOUT_UNDEFINED;

    VmaAllocationCreateInfo allocInfo{};
    allocInfo.usage = VMA_MEMORY_USAGE_AUTO_PREFER_DEVICE;

    vmaCreateImage(m_allocator, &imgInfo, &allocInfo, &out.image, &out.allocation, nullptr);

    VkImageViewCreateInfo viewInfo{};
    viewInfo.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
    viewInfo.image = out.image;
    viewInfo.viewType = VK_IMAGE_VIEW_TYPE_2D;
    viewInfo.format = fmt;
    viewInfo.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
    vkCreateImageView(m_device, &viewInfo, nullptr, &out.view);

    return out;
}

void VulkanEngine::destroyImage(AllocatedImage& img) {
    if (img.view != VK_NULL_HANDLE) {
        vkDestroyImageView(m_device, img.view, nullptr);
        img.view = VK_NULL_HANDLE;
    }
    if (img.image != VK_NULL_HANDLE) {
        vmaDestroyImage(m_allocator, img.image, img.allocation);
        img.image = VK_NULL_HANDLE;
        img.allocation = VK_NULL_HANDLE;
    }
}

AllocatedBuffer VulkanEngine::createBuffer(
    VkDeviceSize size,
    VkBufferUsageFlags usage,
    VmaMemoryUsage memUsage,
    VmaAllocationCreateFlags flags
) {
    AllocatedBuffer out{};
    out.size = size;

    VkBufferCreateInfo bufInfo{};
    bufInfo.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
    bufInfo.size = size;
    bufInfo.usage = usage;

    VmaAllocationCreateInfo allocInfo{};
    allocInfo.usage = memUsage;
    allocInfo.flags = flags;

    vmaCreateBuffer(m_allocator, &bufInfo, &allocInfo, &out.buffer, &out.allocation, &out.allocInfo);
    return out;
}

void VulkanEngine::destroyBuffer(AllocatedBuffer& buf) {
    if (buf.buffer != VK_NULL_HANDLE) {
        vmaDestroyBuffer(m_allocator, buf.buffer, buf.allocation);
        buf.buffer = VK_NULL_HANDLE;
        buf.allocation = VK_NULL_HANDLE;
        buf.allocInfo = {};
    }
}

void VulkanEngine::createSimResources(std::uint32_t simW, std::uint32_t simH, std::uint32_t fluidW, std::uint32_t fluidH) {
    m_simW = simW;
    m_simH = simH;
    m_fluidW = fluidW;
    m_fluidH = fluidH;

    constexpr VkImageUsageFlags kStorageClear = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    constexpr VkImageUsageFlags kStorageSampled = kStorageClear | VK_IMAGE_USAGE_SAMPLED_BIT;

    m_sandImg[0]         = createImage2D(simW, simH, VK_FORMAT_R32_UINT, kStorageClear);
    m_sandImg[1]         = createImage2D(simW, simH, VK_FORMAT_R32_UINT, kStorageClear);
    m_groundBaseImg      = createImage2D(simW, simH, VK_FORMAT_R32_UINT, kStorageClear);
    m_particleOverlayImg = createImage2D(simW, simH, VK_FORMAT_R32_UINT, kStorageClear);

    m_velImg[0]          = createImage2D(fluidW, fluidH, VK_FORMAT_R16G16_SFLOAT, kStorageSampled);
    m_velImg[1]          = createImage2D(fluidW, fluidH, VK_FORMAT_R16G16_SFLOAT, kStorageSampled);
    m_dyeImg[0]          = createImage2D(fluidW, fluidH, VK_FORMAT_R16G16B16A16_SFLOAT, kStorageSampled);
    m_dyeImg[1]          = createImage2D(fluidW, fluidH, VK_FORMAT_R16G16B16A16_SFLOAT, kStorageSampled);
    m_divCurlImg         = createImage2D(fluidW, fluidH, VK_FORMAT_R32_SFLOAT, kStorageClear);
    m_pressImg[0]        = createImage2D(fluidW, fluidH, VK_FORMAT_R32_SFLOAT, kStorageClear);
    m_pressImg[1]        = createImage2D(fluidW, fluidH, VK_FORMAT_R32_SFLOAT, kStorageClear);
    m_obstacleSdfImg     = createImage2D(fluidW, fluidH, VK_FORMAT_R16G16B16A16_SFLOAT, kStorageClear);
    m_jfaScratchImg      = createImage2D(fluidW, fluidH, VK_FORMAT_R16G16B16A16_SFLOAT, kStorageSampled);

    m_hdrImg             = createImage2D(simW, simH, VK_FORMAT_R16G16B16A16_SFLOAT, kStorageSampled);
    m_bloomAImg          = createImage2D(std::max(1u, simW / 2), std::max(1u, simH / 2),
                                         VK_FORMAT_R16G16B16A16_SFLOAT, kStorageSampled);
    m_outputImg          = createImage2D(simW, simH, VK_FORMAT_R8G8B8A8_UNORM,
                                         VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT);

    bool createdAtlases = false;
    if (m_spriteAlbedoImg.image == VK_NULL_HANDLE) {
        m_spriteAlbedoImg = createImage2D(1024u, 1024u, VK_FORMAT_R8G8B8A8_UNORM, kStorageSampled | VK_IMAGE_USAGE_TRANSFER_SRC_BIT);
        m_spriteNormalImg = createImage2D(1024u, 1024u, VK_FORMAT_R8G8B8A8_UNORM, kStorageSampled);
        createdAtlases = true;
    }

    if (m_particleSsbo.buffer == VK_NULL_HANDLE) {
        m_particleSsbo = createBuffer(
            sizeof(sim::GpuParticle) * kMaxParticles,
            VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT,
            VMA_MEMORY_USAGE_AUTO_PREFER_DEVICE,
            0
        );
    }

    // Transition all sim images from UNDEFINED -> GENERAL once
    immediateSubmit([&](VkCommandBuffer cmd) {
        auto toGeneral = [&](const AllocatedImage& img) {
            cmdImageBarrier(
                cmd, img.image,
                VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_GENERAL,
                VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT, 0,
                VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT | VK_ACCESS_2_TRANSFER_WRITE_BIT
            );
        };
        toGeneral(m_sandImg[0]);
        toGeneral(m_sandImg[1]);
        toGeneral(m_groundBaseImg);
        toGeneral(m_particleOverlayImg);
        toGeneral(m_velImg[0]);
        toGeneral(m_velImg[1]);
        toGeneral(m_dyeImg[0]);
        toGeneral(m_dyeImg[1]);
        toGeneral(m_divCurlImg);
        toGeneral(m_pressImg[0]);
        toGeneral(m_pressImg[1]);
        toGeneral(m_obstacleSdfImg);
        toGeneral(m_jfaScratchImg);
        toGeneral(m_hdrImg);
        toGeneral(m_bloomAImg);
        toGeneral(m_outputImg);
        if (createdAtlases) {
            toGeneral(m_spriteAlbedoImg);
            toGeneral(m_spriteNormalImg);
        }
    });
}

void VulkanEngine::destroySimResources() {
    destroyImage(m_sandImg[0]);
    destroyImage(m_sandImg[1]);
    destroyImage(m_groundBaseImg);
    destroyImage(m_particleOverlayImg);
    destroyImage(m_velImg[0]);
    destroyImage(m_velImg[1]);
    destroyImage(m_dyeImg[0]);
    destroyImage(m_dyeImg[1]);
    destroyImage(m_divCurlImg);
    destroyImage(m_pressImg[0]);
    destroyImage(m_pressImg[1]);
    destroyImage(m_obstacleSdfImg);
    destroyImage(m_jfaScratchImg);
    destroyImage(m_hdrImg);
    destroyImage(m_bloomAImg);
    destroyImage(m_outputImg);
}

void VulkanEngine::bakeSpriteAtlas() {
    immediateSubmit([&](VkCommandBuffer cmd) {
        vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_simPipelineLayout, 0, 1,
                                &m_frames[0].simSet, 0, nullptr);
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeSpriteBake);
        sim::PushConstants pc{0, 0, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, divCeil(1024u, 8u), divCeil(1024u, 8u), 1);
        cmdComputeBarrier(cmd);
    });
}

void VulkanEngine::updateDescriptorSets() {
    for (auto& f : m_frames) {
        std::vector<VkWriteDescriptorSet> writes;
        std::vector<VkDescriptorBufferInfo> bufInfos;
        std::vector<VkDescriptorImageInfo> imgInfos;
        bufInfos.reserve(8);
        imgInfos.reserve(48);

        auto writeBuf = [&](std::uint32_t binding, VkDescriptorType type, const AllocatedBuffer& buf) {
            bufInfos.push_back({buf.buffer, 0, buf.size});
            VkWriteDescriptorSet w{};
            w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
            w.dstSet = f.simSet;
            w.dstBinding = binding;
            w.descriptorCount = 1;
            w.descriptorType = type;
            w.pBufferInfo = &bufInfos.back();
            writes.push_back(w);
        };

        auto writeImg = [&](std::uint32_t binding, VkDescriptorType type, const AllocatedImage& img, VkSampler sampler) {
            imgInfos.push_back({sampler, img.view, VK_IMAGE_LAYOUT_GENERAL});
            VkWriteDescriptorSet w{};
            w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
            w.dstSet = f.simSet;
            w.dstBinding = binding;
            w.descriptorCount = 1;
            w.descriptorType = type;
            w.pImageInfo = &imgInfos.back();
            writes.push_back(w);
        };

        writeBuf(0, VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, f.paramsUbo);
        writeBuf(1, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, f.emitterSsbo);
        writeBuf(2, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, f.entitySsbo);
        writeBuf(3, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, f.hitboxSsbo);
        writeBuf(4, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, m_particleSsbo);

        writeImg(5,  VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_sandImg[0],         VK_NULL_HANDLE);
        writeImg(6,  VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_sandImg[1],         VK_NULL_HANDLE);
        writeImg(7,  VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_particleOverlayImg, VK_NULL_HANDLE);
        writeImg(8,  VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_velImg[0],          VK_NULL_HANDLE);
        writeImg(9,  VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_velImg[1],          VK_NULL_HANDLE);
        writeImg(10, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_velImg[0],          m_linearClampSampler);
        writeImg(11, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_velImg[1],          m_linearClampSampler);
        writeImg(12, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_dyeImg[0],          VK_NULL_HANDLE);
        writeImg(13, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_dyeImg[1],          VK_NULL_HANDLE);
        writeImg(14, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_dyeImg[0],          m_linearClampSampler);
        writeImg(15, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_dyeImg[1],          m_linearClampSampler);
        writeImg(16, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_divCurlImg,         VK_NULL_HANDLE);
        writeImg(17, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_pressImg[0],        VK_NULL_HANDLE);
        writeImg(18, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_pressImg[1],        VK_NULL_HANDLE);
        writeImg(19, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_obstacleSdfImg,     VK_NULL_HANDLE);
        writeImg(20, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_hdrImg,             VK_NULL_HANDLE);
        writeImg(21, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_hdrImg,             m_linearClampSampler);
        writeImg(22, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_bloomAImg,          VK_NULL_HANDLE);
        writeImg(23, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_bloomAImg,          m_linearClampSampler);
        writeImg(24, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_outputImg,          VK_NULL_HANDLE);
        writeImg(25, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_jfaScratchImg,      VK_NULL_HANDLE);
        writeImg(26, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_jfaScratchImg,      m_linearClampSampler);
        writeImg(27, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_groundBaseImg,      VK_NULL_HANDLE);
        writeImg(28, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_spriteAlbedoImg,    VK_NULL_HANDLE);
        writeImg(29, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_spriteAlbedoImg,    m_linearClampSampler);
        writeImg(30, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,          m_spriteNormalImg,    VK_NULL_HANDLE);
        writeImg(31, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, m_spriteNormalImg,    m_linearClampSampler);

        vkUpdateDescriptorSets(m_device, static_cast<std::uint32_t>(writes.size()), writes.data(), 0, nullptr);
    }
}

VkShaderModule VulkanEngine::loadShaderModule(const std::string& spvRelativePath) {
    namespace fs = std::filesystem;
    fs::path p = fs::path(SANDSHOT_SHADER_DIR) / spvRelativePath;
    if (!fs::exists(p)) {
        p = fs::path("shaders") / spvRelativePath;
    }

    std::ifstream file(p, std::ios::binary | std::ios::ate);
    if (!file) {
        std::cerr << "Failed to open SPIR-V shader: " << p << "\n";
        return VK_NULL_HANDLE;
    }

    const std::streamsize size = file.tellg();
    file.seekg(0, std::ios::beg);
    std::vector<std::uint32_t> code(static_cast<std::size_t>(size) / sizeof(std::uint32_t));
    if (!file.read(reinterpret_cast<char*>(code.data()), size)) {
        std::cerr << "Failed to read SPIR-V shader: " << p << "\n";
        return VK_NULL_HANDLE;
    }

    VkShaderModuleCreateInfo ci{};
    ci.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
    ci.codeSize = code.size() * sizeof(std::uint32_t);
    ci.pCode = code.data();

    VkShaderModule mod{VK_NULL_HANDLE};
    if (vkCreateShaderModule(m_device, &ci, nullptr, &mod) != VK_SUCCESS) {
        std::cerr << "vkCreateShaderModule failed for: " << p << "\n";
        return VK_NULL_HANDLE;
    }
    return mod;
}

VkPipeline VulkanEngine::createComputePipeline(const std::string& spvRelativePath) {
    VkShaderModule mod = loadShaderModule(spvRelativePath);
    if (mod == VK_NULL_HANDLE) return VK_NULL_HANDLE;

    VkPipelineShaderStageCreateInfo stage{};
    stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
    stage.module = mod;
    stage.pName = "main";

    VkComputePipelineCreateInfo ci{};
    ci.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
    ci.stage = stage;
    ci.layout = m_simPipelineLayout;

    VkPipeline pipe{VK_NULL_HANDLE};
    if (vkCreateComputePipelines(m_device, VK_NULL_HANDLE, 1, &ci, nullptr, &pipe) != VK_SUCCESS) {
        std::cerr << "vkCreateComputePipelines failed for: " << spvRelativePath << "\n";
        pipe = VK_NULL_HANDLE;
    }
    vkDestroyShaderModule(m_device, mod, nullptr);
    return pipe;
}

void VulkanEngine::immediateSubmit(const std::function<void(VkCommandBuffer)>& fn) {
    vkResetFences(m_device, 1, &m_immFence);
    vkResetCommandBuffer(m_immCmd, 0);

    VkCommandBufferBeginInfo bi{};
    bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    vkBeginCommandBuffer(m_immCmd, &bi);

    fn(m_immCmd);

    vkEndCommandBuffer(m_immCmd);

    VkCommandBufferSubmitInfo cmdSub{};
    cmdSub.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO;
    cmdSub.commandBuffer = m_immCmd;

    VkSubmitInfo2 sub{};
    sub.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO_2;
    sub.commandBufferInfoCount = 1;
    sub.pCommandBufferInfos = &cmdSub;

    vkQueueSubmit2(m_graphicsQueue, 1, &sub, m_immFence);
    vkWaitForFences(m_device, 1, &m_immFence, VK_TRUE, UINT64_MAX);
}

void VulkanEngine::setQualityPreset(int presetIndex, const std::vector<game::RockObstacle>& rocks, game::GameMode mode) {
    presetIndex = std::clamp(presetIndex, 0, sim::kQualityPresetCount - 1);
    const auto& p = sim::kQualityPresets[presetIndex];
    if (p.simWidth == m_simW && p.simHeight == m_simH) {
        return;
    }

    vkDeviceWaitIdle(m_device);
    destroySimResources();
    createSimResources(p.simWidth, p.simHeight, p.fluidWidth, p.fluidHeight);
    updateDescriptorSets();
    resetTerrain(rocks, mode);
}

void VulkanEngine::resetTerrain(const std::vector<game::RockObstacle>& rocks, game::GameMode mode) {
    vkDeviceWaitIdle(m_device);

    m_sandParity = 0;
    m_dyeParity = 0;
    m_sandStepCounter = 0;

    // Upload rock entities and grid params into Frame 0 buffers for terrain_init + JFA SDF bake
    sim::GpuSimParams initParams{};
    initParams.simWidth = m_simW;
    initParams.simHeight = m_simH;
    initParams.fluidWidth = m_fluidW;
    initParams.fluidHeight = m_fluidH;
    initParams.arenaWidth = 960.0f;
    initParams.arenaHeight = 540.0f;
    initParams.gameMode = static_cast<std::uint32_t>(mode);
    initParams.entityCount = static_cast<std::uint32_t>(std::min<std::size_t>(rocks.size(), kMaxEntities));

    std::vector<sim::GpuEntity> rockEntities;
    rockEntities.reserve(initParams.entityCount);
    for (std::uint32_t i = 0; i < initParams.entityCount; ++i) {
        sim::GpuEntity e{};
        e.pos = rocks[i].pos;
        e.facing = {static_cast<float>(rocks[i].hp) / static_cast<float>(std::max(1, rocks[i].maxHp)), rocks[i].hitFlash};
        e.radius = rocks[i].radius;
        e.kind = 4u; // rock
        e.flags = rocks[i].id;
        rockEntities.push_back(e);
    }

    std::memcpy(m_frames[0].paramsUbo.allocInfo.pMappedData, &initParams, sizeof(initParams));
    if (!rockEntities.empty()) {
        std::memcpy(m_frames[0].entitySsbo.allocInfo.pMappedData, rockEntities.data(),
                    rockEntities.size() * sizeof(sim::GpuEntity));
    }

    immediateSubmit([&](VkCommandBuffer cmd) {
        VkClearColorValue zeroFloat{};
        zeroFloat.float32[0] = 0.0f;
        zeroFloat.float32[1] = 0.0f;
        zeroFloat.float32[2] = 0.0f;
        zeroFloat.float32[3] = 0.0f;
        VkClearColorValue zeroUint{};
        VkImageSubresourceRange range{VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};

        vkCmdClearColorImage(cmd, m_velImg[0].image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_velImg[1].image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_dyeImg[0].image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_dyeImg[1].image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_divCurlImg.image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_pressImg[0].image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_pressImg[1].image, VK_IMAGE_LAYOUT_GENERAL, &zeroFloat, 1, &range);
        vkCmdClearColorImage(cmd, m_particleOverlayImg.image, VK_IMAGE_LAYOUT_GENERAL, &zeroUint, 1, &range);
        vkCmdFillBuffer(cmd, m_particleSsbo.buffer, 0, m_particleSsbo.size, 0u);

        VkMemoryBarrier2 clearBarrier{};
        clearBarrier.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2;
        clearBarrier.srcStageMask = VK_PIPELINE_STAGE_2_TRANSFER_BIT;
        clearBarrier.srcAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT;
        clearBarrier.dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT;
        clearBarrier.dstAccessMask = VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT;
        VkDependencyInfo dep{};
        dep.sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO;
        dep.memoryBarrierCount = 1;
        dep.pMemoryBarriers = &clearBarrier;
        vkCmdPipelineBarrier2(cmd, &dep);

        vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_simPipelineLayout, 0, 1,
                                &m_frames[0].simSet, 0, nullptr);

        // 1. Procedural forest clearing terrain into uSand0 + uSand1
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeTerrainInit);
        sim::PushConstants pc{0, 0, initParams.entityCount, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, divCeil(m_simW, 8), divCeil(m_simH, 8), 1);
        cmdComputeBarrier(cmd);

        // 2. Bake 2D Obstacle SDF via JFA using dedicated uObstacleSdf <-> uJfaScratch (never touches smoke!)
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeJfaSdf);
        const std::uint32_t gx = divCeil(m_fluidW, 8);
        const std::uint32_t gy = divCeil(m_fluidH, 8);

        // Seed pass into uObstacleSdf
        pc = {0, 0, 0, initParams.entityCount};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, gx, gy, 1);
        cmdComputeBarrier(cmd);

        // 8 JFA jumps: 128 -> 1 (even count ends back in uObstacleSdf)
        std::uint32_t parity = 0;
        for (std::uint32_t step = 128; step >= 1; step >>= 1) {
            pc = {step, parity, 1, initParams.entityCount};
            vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
            vkCmdDispatch(cmd, gx, gy, 1);
            cmdComputeBarrier(cmd);
            parity ^= 1u;
        }

        // Finalize clean signed distance + solid mask into uObstacleSdf
        pc = {0, parity, 2, initParams.entityCount};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, gx, gy, 1);
        cmdComputeBarrier(cmd);

        // Bake directional light visibility + 6 braziers SDF shadows + multi-radius AO into uJfaScratch (sLight)!
        pc = {0, 0, 3, initParams.entityCount};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, gx, gy, 1);
    });
}

void VulkanEngine::readBackTimestamps(std::uint32_t frameIdx) {
    auto& f = m_frames[frameIdx];
    if (!f.submittedOnce) return;

    std::array<std::uint64_t, kTimestampsPerFrame> ts{};
    const VkResult res = vkGetQueryPoolResults(
        m_device,
        f.timestampPool,
        0,
        kTimestampsPerFrame,
        sizeof(ts),
        ts.data(),
        sizeof(std::uint64_t),
        VK_QUERY_RESULT_64_BIT
    );
    if (res != VK_SUCCESS) return;

    const float toMs = m_timestampPeriodNs * 1e-6f;
    auto deltaMs = [&](std::size_t a, std::size_t b) -> float {
        return (ts[b] >= ts[a]) ? static_cast<float>(ts[b] - ts[a]) * toMs : 0.0f;
    };

    const float alpha = 0.12f; // smooth EMA for crisp readability
    auto smooth = [&](float& dst, float val) {
        dst = (m_totalFrames < 8) ? val : (dst * (1.0f - alpha) + val * alpha);
    };

    smooth(m_timings.fluidInjectAdvectMs, deltaMs(0, 1));
    smooth(m_timings.fluidVorticityMs,    deltaMs(1, 2));
    smooth(m_timings.fluidPressureMs,     deltaMs(2, 3));
    smooth(m_timings.sandCaMs,            deltaMs(3, 4));
    smooth(m_timings.particlesMs,         deltaMs(4, 5));
    smooth(m_timings.compositeLightMs,    deltaMs(5, 6));
    smooth(m_timings.bloomToneMapMs,      deltaMs(6, 7));
    smooth(m_timings.imguiHudMs,          deltaMs(7, 8));
    smooth(m_timings.totalGpuMs,          deltaMs(0, 8));
}

void VulkanEngine::renderFrame(
    const sim::GpuSimParams& inParams,
    const std::vector<sim::GpuEmitter>& emitters,
    const std::vector<sim::GpuEntity>& entities,
    const std::vector<sim::GpuHitbox>& hitboxes,
    const SimTuning& tuning,
    bool refreshObstaclesSdf,
    const std::function<void()>& buildImGuiFn
) {
    if (m_resizePending) {
        if (!recreateSwapchain()) return;
    }

    auto& frame = m_frames[m_frameIndex];
    vkWaitForFences(m_device, 1, &frame.inFlight, VK_TRUE, UINT64_MAX);
    readBackTimestamps(m_frameIndex);

    std::uint32_t swapIdx = 0;
    const VkResult acqRes = vkAcquireNextImageKHR(
        m_device, m_swapchain, UINT64_MAX, frame.imageAvailable, VK_NULL_HANDLE, &swapIdx
    );
    if (acqRes == VK_ERROR_OUT_OF_DATE_KHR) {
        m_resizePending = true;
        return;
    }

    vkResetFences(m_device, 1, &frame.inFlight);

    // Build ImGui frame
    ImGui_ImplVulkan_NewFrame();
    ImGui_ImplSDL3_NewFrame();
    ImGui::NewFrame();
    buildImGuiFn();
    ImGui::Render();
    ImDrawData* drawData = ImGui::GetDrawData();

    // Populate per-FIF GPU staging/uniform buffers (zero race!)
    sim::GpuSimParams params = inParams;
    params.simWidth = m_simW;
    params.simHeight = m_simH;
    params.fluidWidth = m_fluidW;
    params.fluidHeight = m_fluidH;
    params.frameIndex = static_cast<std::uint32_t>(m_totalFrames);
    params.emitterCount = static_cast<std::uint32_t>(std::min<std::size_t>(emitters.size(), kMaxEmitters));
    params.entityCount = static_cast<std::uint32_t>(std::min<std::size_t>(entities.size(), kMaxEntities));
    params.hitboxCount = static_cast<std::uint32_t>(std::min<std::size_t>(hitboxes.size(), kMaxHitboxes));
    params.particleCount = static_cast<std::uint32_t>(std::clamp(tuning.activeParticles, 4096, static_cast<int>(kMaxParticles)));
    params.showHitboxes = tuning.showHitboxes ? 1u : 0u;
    params.showFluidDebug = tuning.showFluidDebug ? 1u : 0u;
    params.vorticityStrength = tuning.vorticity;
    params.fluidDissipation = tuning.fluidDissipation;
    params.dyeDissipation = tuning.dyeDissipation;
    params.fireSpreadRate = tuning.fireSpread;
    params.bloomIntensity = tuning.bloomIntensity;
    params.ambientLight = tuning.ambientLight;

    std::memcpy(frame.paramsUbo.allocInfo.pMappedData, &params, sizeof(params));
    if (params.emitterCount > 0) {
        std::memcpy(frame.emitterSsbo.allocInfo.pMappedData, emitters.data(),
                    params.emitterCount * sizeof(sim::GpuEmitter));
    }
    if (params.entityCount > 0) {
        std::memcpy(frame.entitySsbo.allocInfo.pMappedData, entities.data(),
                    params.entityCount * sizeof(sim::GpuEntity));
    }
    if (params.hitboxCount > 0) {
        std::memcpy(frame.hitboxSsbo.allocInfo.pMappedData, hitboxes.data(),
                    params.hitboxCount * sizeof(sim::GpuHitbox));
    }

    VkCommandBuffer cmd = frame.cmd;
    vkResetCommandBuffer(cmd, 0);

    VkCommandBufferBeginInfo bi{};
    bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    vkBeginCommandBuffer(cmd, &bi);

    vkCmdResetQueryPool(cmd, frame.timestampPool, 0, kTimestampsPerFrame);
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT, frame.timestampPool, 0);

    vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_simPipelineLayout, 0, 1,
                            &frame.simSet, 0, nullptr);

    const std::uint32_t fgx = divCeil(m_fluidW, 8);
    const std::uint32_t fgy = divCeil(m_fluidH, 8);
    const std::uint32_t sgx = divCeil(m_simW, 8);
    const std::uint32_t sgy = divCeil(m_simH, 8);

    // Inline zero-stall JFA Obstacle SDF refresh whenever a boulder breaks or new boulders spawn!
    if (refreshObstaclesSdf) {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeJfaSdf);
        sim::PushConstants jpc{0, 0, 0, params.entityCount};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(jpc), &jpc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);

        std::uint32_t jpar = 0;
        for (std::uint32_t step = 128; step >= 1; step >>= 1) {
            jpc = {step, jpar, 1, params.entityCount};
            vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(jpc), &jpc);
            vkCmdDispatch(cmd, fgx, fgy, 1);
            cmdComputeBarrier(cmd);
            jpar ^= 1u;
        }

        jpc = {0, jpar, 2, params.entityCount};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(jpc), &jpc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);

        // Re-bake static directional + brazier SDF lightmap into uJfaScratch (sLight) whenever boulders change!
        jpc = {0, 0, 3, params.entityCount};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(jpc), &jpc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);
    }

    // === STAGE 1: Fluid Inject + Semi-Lagrangian Advect ===
    {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeFluidInject);
        sim::PushConstants pc{0, m_dyeParity, m_sandParity, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);

        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeFluidAdvect);
        pc = {0, m_dyeParity, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);
        m_dyeParity ^= 1u; // dye result now lives in m_dyeParity
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 1);

    // === STAGE 2: Vorticity Confinement (uVel1 -> uVel0) ===
    {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeFluidVorticity);
        sim::PushConstants pc{0, 0, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 2);

    // === STAGE 3: Divergence + Jacobi Pressure (even iters, zero copy) + Gradient Subtract ===
    {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeFluidDivergence);
        sim::PushConstants pc{0, 0, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);

        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeFluidPressure);
        // Each 16x16 shared-memory dispatch runs 2 exact Jacobi iterations; even dispatch count lands in uPress0!
        const std::uint32_t pgx = divCeil(m_fluidW, 16);
        const std::uint32_t pgy = divCeil(m_fluidH, 16);
        const int pairDispatches = std::clamp(((tuning.pressureIters + 2) / 4) * 2, 2, 32);
        for (int iter = 0; iter < pairDispatches; ++iter) {
            pc = {static_cast<std::uint32_t>(iter), static_cast<std::uint32_t>(iter & 1), 0, 0};
            vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
            vkCmdDispatch(cmd, pgx, pgy, 1);
            cmdComputeBarrier(cmd);
        }

        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeFluidGradient);
        pc = {0, 0, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, fgx, fgy, 1);
        cmdComputeBarrier(cmd);
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 3);

    // === STAGE 4: Pixel-Sand Cellular Automata (1 thread per 2x2 Margolus block!) ===
    {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeSandCa);
        const std::uint32_t blockW = divCeil(m_simW + 1u, 2u);
        const std::uint32_t blockH = divCeil(m_simH + 1u, 2u);
        const std::uint32_t mgx = divCeil(blockW, 8);
        const std::uint32_t mgy = divCeil(blockH, 8);

        const int passes = std::clamp(tuning.sandPasses, 1, 4);
        for (int p = 0; p < passes; ++p) {
            sim::PushConstants pc{
                m_sandStepCounter,
                m_sandParity,
                static_cast<std::uint32_t>(p == 0 ? 1u : 0u), // apply emitters on pass 0 only
                static_cast<std::uint32_t>(passes)            // pass count for FPS/pass-invariant CA timing
            };
            vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
            vkCmdDispatch(cmd, mgx, mgy, 1);
            cmdComputeBarrier(cmd);
            m_sandParity ^= 1u;
            ++m_sandStepCounter;
        }
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 4);

    // === STAGE 5: 2.5D GPU Particles (fluid-coupled + ground deposit + atomicMax overlay) ===
    {
        // Fast clear particle overlay image
        cmdImageBarrier(
            cmd, m_particleOverlayImg.image,
            VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_GENERAL,
            VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT
        );
        VkClearColorValue zeroUint{};
        VkImageSubresourceRange range{VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
        vkCmdClearColorImage(cmd, m_particleOverlayImg.image, VK_IMAGE_LAYOUT_GENERAL, &zeroUint, 1, &range);
        cmdImageBarrier(
            cmd, m_particleOverlayImg.image,
            VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_GENERAL,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
            VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_READ_BIT | VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT
        );

        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeParticles);
        sim::PushConstants pc{static_cast<std::uint32_t>(m_totalFrames), m_sandParity, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, divCeil(params.particleCount, 256u), 1, 1);
        cmdComputeBarrier(cmd);
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 5);

    // === STAGE 6: HDR Composite + 2D SDF Soft-Shadow Lighting + Pixel-Art Entities ===
    {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeComposite);
        sim::PushConstants pc{static_cast<std::uint32_t>(m_totalFrames), m_sandParity, m_dyeParity, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, sgx, sgy, 1);
        cmdComputeBarrier(cmd);
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 6);

    // === STAGE 7: Fused Half-Res HDR Bloom + ACES Filmic Tone-Mapping ===
    {
        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeBloomH);
        sim::PushConstants pc{0, 0, 0, 0};
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, divCeil(std::max(1u, m_simW / 2), 8), divCeil(std::max(1u, m_simH / 2), 8), 1);
        cmdComputeBarrier(cmd);

        vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, m_pipeBloomV);
        vkCmdPushConstants(cmd, m_simPipelineLayout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), &pc);
        vkCmdDispatch(cmd, sgx, sgy, 1);
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, frame.timestampPool, 7);

    // === STAGE 8: Blit Output -> Swapchain + Dear ImGui HUD (Dynamic Rendering) ===
    VkImage swapImg = m_swapchainImages[swapIdx];
    VkImageView swapView = m_swapchainViews[swapIdx];

    cmdImageBarrier(
        cmd, m_outputImg.image,
        VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
        VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT
    );
    cmdImageBarrier(
        cmd, swapImg,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, 0,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT
    );

    // Clear letterbox borders if needed
    if (m_viewport.x > 0 || m_viewport.y > 0) {
        VkClearColorValue bg{};
        bg.float32[0] = 0.025f;
        bg.float32[1] = 0.032f;
        bg.float32[2] = 0.042f;
        bg.float32[3] = 1.0f;
        VkImageSubresourceRange range{VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
        vkCmdClearColorImage(cmd, swapImg, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &bg, 1, &range);
        cmdImageBarrier(
            cmd, swapImg,
            VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT
        );
    }

    VkImageBlit2 blitRegion{};
    blitRegion.sType = VK_STRUCTURE_TYPE_IMAGE_BLIT_2;
    blitRegion.srcSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
    blitRegion.srcOffsets[0] = {0, 0, 0};
    blitRegion.srcOffsets[1] = {static_cast<std::int32_t>(m_simW), static_cast<std::int32_t>(m_simH), 1};
    blitRegion.dstSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
    blitRegion.dstOffsets[0] = {m_viewport.x, m_viewport.y, 0};
    blitRegion.dstOffsets[1] = {m_viewport.x + m_viewport.w, m_viewport.y + m_viewport.h, 1};

    VkBlitImageInfo2 blitInfo{};
    blitInfo.sType = VK_STRUCTURE_TYPE_BLIT_IMAGE_INFO_2;
    blitInfo.srcImage = m_outputImg.image;
    blitInfo.srcImageLayout = VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL;
    blitInfo.dstImage = swapImg;
    blitInfo.dstImageLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    blitInfo.regionCount = 1;
    blitInfo.pRegions = &blitRegion;
    blitInfo.filter = VK_FILTER_LINEAR;
    vkCmdBlitImage2(cmd, &blitInfo);

    cmdImageBarrier(
        cmd, m_outputImg.image,
        VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_IMAGE_LAYOUT_GENERAL,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
        VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT
    );
    cmdImageBarrier(
        cmd, swapImg,
        VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
        VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_WRITE_BIT,
        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, VK_ACCESS_2_COLOR_ATTACHMENT_READ_BIT | VK_ACCESS_2_COLOR_ATTACHMENT_WRITE_BIT
    );

    VkRenderingAttachmentInfo colorAtt{};
    colorAtt.sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO;
    colorAtt.imageView = swapView;
    colorAtt.imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL;
    colorAtt.loadOp = VK_ATTACHMENT_LOAD_OP_LOAD;
    colorAtt.storeOp = VK_ATTACHMENT_STORE_OP_STORE;

    VkRenderingInfo renderInfo{};
    renderInfo.sType = VK_STRUCTURE_TYPE_RENDERING_INFO;
    renderInfo.renderArea = {{0, 0}, m_swapchainExtent};
    renderInfo.layerCount = 1;
    renderInfo.colorAttachmentCount = 1;
    renderInfo.pColorAttachments = &colorAtt;

    vkCmdBeginRendering(cmd, &renderInfo);
    ImGui_ImplVulkan_RenderDrawData(drawData, cmd);
    vkCmdEndRendering(cmd);

    cmdImageBarrier(
        cmd, swapImg,
        VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL, VK_IMAGE_LAYOUT_PRESENT_SRC_KHR,
        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT, VK_ACCESS_2_COLOR_ATTACHMENT_WRITE_BIT,
        VK_PIPELINE_STAGE_2_BOTTOM_OF_PIPE_BIT, 0
    );

    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, frame.timestampPool, 8);
    vkEndCommandBuffer(cmd);

    // Submit with Synchronization2
    VkSemaphoreSubmitInfo waitSem{};
    waitSem.sType = VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO;
    waitSem.semaphore = frame.imageAvailable;
    waitSem.stageMask = VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT;

    VkSemaphoreSubmitInfo sigSem{};
    sigSem.sType = VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO;
    sigSem.semaphore = m_renderFinishedSemaphores[swapIdx];
    sigSem.stageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT;

    VkCommandBufferSubmitInfo cmdSub{};
    cmdSub.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO;
    cmdSub.commandBuffer = cmd;

    VkSubmitInfo2 submitInfo{};
    submitInfo.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO_2;
    submitInfo.waitSemaphoreInfoCount = 1;
    submitInfo.pWaitSemaphoreInfos = &waitSem;
    submitInfo.commandBufferInfoCount = 1;
    submitInfo.pCommandBufferInfos = &cmdSub;
    submitInfo.signalSemaphoreInfoCount = 1;
    submitInfo.pSignalSemaphoreInfos = &sigSem;

    vkQueueSubmit2(m_graphicsQueue, 1, &submitInfo, frame.inFlight);
    frame.submittedOnce = true;

    VkPresentInfoKHR presentInfo{};
    presentInfo.sType = VK_STRUCTURE_TYPE_PRESENT_INFO_KHR;
    presentInfo.waitSemaphoreCount = 1;
    presentInfo.pWaitSemaphores = &m_renderFinishedSemaphores[swapIdx];
    presentInfo.swapchainCount = 1;
    presentInfo.pSwapchains = &m_swapchain;
    presentInfo.pImageIndices = &swapIdx;

    const VkResult presRes = vkQueuePresentKHR(m_graphicsQueue, &presentInfo);
    m_lastSwapIdx = swapIdx;
    if (presRes == VK_ERROR_OUT_OF_DATE_KHR || presRes == VK_SUBOPTIMAL_KHR) {
        m_resizePending = true;
    }

    m_frameIndex = (m_frameIndex + 1u) % kFramesInFlight;
    ++m_totalFrames;
}

bool VulkanEngine::dumpOutputToPpm(const std::string& path) {
    if (!m_initialized || m_outputImg.image == VK_NULL_HANDLE) return false;
    vkDeviceWaitIdle(m_device);
    const std::uint32_t w = m_outputImg.extent.width;
    const std::uint32_t h = m_outputImg.extent.height;
    const VkDeviceSize byteSize = static_cast<VkDeviceSize>(w) * h * 4u;

    AllocatedBuffer staging = createBuffer(
        byteSize,
        VK_BUFFER_USAGE_TRANSFER_DST_BIT,
        VMA_MEMORY_USAGE_AUTO,
        VMA_ALLOCATION_CREATE_HOST_ACCESS_RANDOM_BIT | VMA_ALLOCATION_CREATE_MAPPED_BIT
    );

    immediateSubmit([&](VkCommandBuffer cmd) {
        cmdImageBarrier(
            cmd, m_outputImg.image,
            VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_MEMORY_WRITE_BIT,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT
        );
        VkBufferImageCopy reg{};
        reg.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
        reg.imageExtent = {w, h, 1};
        vkCmdCopyImageToBuffer(cmd, m_outputImg.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, staging.buffer, 1, &reg);
        cmdImageBarrier(
            cmd, m_outputImg.image,
            VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_IMAGE_LAYOUT_GENERAL,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT
        );
    });

    vmaInvalidateAllocation(m_allocator, staging.allocation, 0, byteSize);
    std::ofstream ofs(path, std::ios::binary);
    if (!ofs) {
        destroyBuffer(staging);
        return false;
    }
    ofs << "P6\n" << w << " " << h << "\n255\n";
    const auto* px = static_cast<const std::uint8_t*>(staging.allocInfo.pMappedData);
    std::vector<std::uint8_t> rgb(static_cast<std::size_t>(w) * h * 3u);
    for (std::size_t i = 0; i < static_cast<std::size_t>(w) * h; ++i) {
        rgb[i * 3 + 0] = px[i * 4 + 0];
        rgb[i * 3 + 1] = px[i * 4 + 1];
        rgb[i * 3 + 2] = px[i * 4 + 2];
    }
    ofs.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
    destroyBuffer(staging);
    return true;
}

bool VulkanEngine::dumpScreenToPpm(const std::string& path) {
    if (!m_initialized || !m_swapchainSupportsTransferSrc || m_lastSwapIdx >= m_swapchainImages.size()) {
        return dumpOutputToPpm(path);
    }
    vkDeviceWaitIdle(m_device);
    VkImage swapImg = m_swapchainImages[m_lastSwapIdx];
    const std::uint32_t w = m_swapchainExtent.width;
    const std::uint32_t h = m_swapchainExtent.height;
    const VkDeviceSize byteSize = static_cast<VkDeviceSize>(w) * h * 4u;

    AllocatedBuffer staging = createBuffer(
        byteSize,
        VK_BUFFER_USAGE_TRANSFER_DST_BIT,
        VMA_MEMORY_USAGE_AUTO,
        VMA_ALLOCATION_CREATE_HOST_ACCESS_RANDOM_BIT | VMA_ALLOCATION_CREATE_MAPPED_BIT
    );

    immediateSubmit([&](VkCommandBuffer cmd) {
        cmdImageBarrier(
            cmd, swapImg,
            VK_IMAGE_LAYOUT_PRESENT_SRC_KHR, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_MEMORY_WRITE_BIT,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT
        );
        VkBufferImageCopy reg{};
        reg.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
        reg.imageExtent = {w, h, 1};
        vkCmdCopyImageToBuffer(cmd, swapImg, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, staging.buffer, 1, &reg);
        cmdImageBarrier(
            cmd, swapImg,
            VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_IMAGE_LAYOUT_PRESENT_SRC_KHR,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_2_BOTTOM_OF_PIPE_BIT, 0
        );
    });

    vmaInvalidateAllocation(m_allocator, staging.allocation, 0, byteSize);
    std::ofstream ofs(path, std::ios::binary);
    if (!ofs) {
        destroyBuffer(staging);
        return false;
    }
    ofs << "P6\n" << w << " " << h << "\n255\n";
    const auto* px = static_cast<const std::uint8_t*>(staging.allocInfo.pMappedData);
    const bool isBgra = (m_swapchainFormat == VK_FORMAT_B8G8R8A8_UNORM || m_swapchainFormat == VK_FORMAT_B8G8R8A8_SRGB);
    std::vector<std::uint8_t> rgb(static_cast<std::size_t>(w) * h * 3u);
    for (std::size_t i = 0; i < static_cast<std::size_t>(w) * h; ++i) {
        rgb[i * 3 + 0] = px[i * 4 + (isBgra ? 2 : 0)];
        rgb[i * 3 + 1] = px[i * 4 + 1];
        rgb[i * 3 + 2] = px[i * 4 + (isBgra ? 0 : 2)];
    }
    ofs.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
    destroyBuffer(staging);
    return true;
}

bool VulkanEngine::dumpSpriteAtlasToPpm(const std::string& path) {
    if (!m_initialized || m_spriteAlbedoImg.image == VK_NULL_HANDLE) return false;
    vkDeviceWaitIdle(m_device);
    const std::uint32_t w = m_spriteAlbedoImg.extent.width;
    const std::uint32_t h = m_spriteAlbedoImg.extent.height;
    const VkDeviceSize byteSize = static_cast<VkDeviceSize>(w) * h * 4u;

    AllocatedBuffer staging = createBuffer(
        byteSize,
        VK_BUFFER_USAGE_TRANSFER_DST_BIT,
        VMA_MEMORY_USAGE_AUTO,
        VMA_ALLOCATION_CREATE_HOST_ACCESS_RANDOM_BIT | VMA_ALLOCATION_CREATE_MAPPED_BIT
    );

    immediateSubmit([&](VkCommandBuffer cmd) {
        cmdImageBarrier(
            cmd, m_spriteAlbedoImg.image,
            VK_IMAGE_LAYOUT_GENERAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_MEMORY_WRITE_BIT,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT
        );
        VkBufferImageCopy reg{};
        reg.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
        reg.imageExtent = {w, h, 1};
        vkCmdCopyImageToBuffer(cmd, m_spriteAlbedoImg.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, staging.buffer, 1, &reg);
        cmdImageBarrier(
            cmd, m_spriteAlbedoImg.image,
            VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_IMAGE_LAYOUT_GENERAL,
            VK_PIPELINE_STAGE_2_TRANSFER_BIT, VK_ACCESS_2_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, VK_ACCESS_2_SHADER_SAMPLED_READ_BIT
        );
    });

    vmaInvalidateAllocation(m_allocator, staging.allocation, 0, byteSize);
    std::ofstream ofs(path, std::ios::binary);
    if (!ofs) {
        destroyBuffer(staging);
        return false;
    }
    ofs << "P6\n" << w << " " << h << "\n255\n";
    const auto* px = static_cast<const std::uint8_t*>(staging.allocInfo.pMappedData);
    std::vector<std::uint8_t> rgb(static_cast<std::size_t>(w) * h * 3u);
    for (std::size_t y = 0; y < h; ++y) {
        // Flip Y vertically when dumping atlas so feet are at bottom for easy human inspection!
        const std::size_t srcY = (h - 1u - y);
        for (std::size_t x = 0; x < w; ++x) {
            const std::size_t si = (srcY * w + x) * 4u;
            const std::size_t di = (y * w + x) * 3u;
            const float a = static_cast<float>(px[si + 3]) / 255.0f;
            rgb[di + 0] = static_cast<std::uint8_t>(std::clamp(px[si + 0] * a + 32.0f * (1.0f - a), 0.0f, 255.0f));
            rgb[di + 1] = static_cast<std::uint8_t>(std::clamp(px[si + 1] * a + 44.0f * (1.0f - a), 0.0f, 255.0f));
            rgb[di + 2] = static_cast<std::uint8_t>(std::clamp(px[si + 2] * a + 52.0f * (1.0f - a), 0.0f, 255.0f));
        }
    }
    ofs.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
    destroyBuffer(staging);
    return true;
}

} // namespace sandshot::vk
