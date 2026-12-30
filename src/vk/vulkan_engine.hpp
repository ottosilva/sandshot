#pragma once

#include "game/types.hpp"
#include "sim/gpu_types.hpp"

#include <SDL3/SDL.h>
#include <vulkan/vulkan.h>
#include <vk_mem_alloc.h>
#include <VkBootstrap.h>

#include <array>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace sandshot::vk {

struct AllocatedImage {
    VkImage image{VK_NULL_HANDLE};
    VkImageView view{VK_NULL_HANDLE};
    VmaAllocation allocation{VK_NULL_HANDLE};
    VkFormat format{VK_FORMAT_UNDEFINED};
    VkExtent2D extent{0, 0};
};

struct AllocatedBuffer {
    VkBuffer buffer{VK_NULL_HANDLE};
    VmaAllocation allocation{VK_NULL_HANDLE};
    VmaAllocationInfo allocInfo{};
    VkDeviceSize size{0};
};

struct SimTuning {
    int qualityPreset{sim::kDefaultQualityPreset};
    int pressureIters{24};   // always rounded to multiple of 4 (2 iters/dispatch, even dispatches)
    int sandPasses{2};       // 1..4 Margolus passes/frame
    int activeParticles{131072};
    float vorticity{24.0f};
    float fluidDissipation{0.985f};
    float dyeDissipation{0.932f};
    float fireSpread{0.24f};
    float bloomIntensity{0.76f};
    float ambientLight{0.66f};
    bool showHitboxes{false};
    bool showFluidDebug{false};
    bool vsync{false};
};

struct ViewportRect {
    int x{0};
    int y{0};
    int w{1280};
    int h{720};
};

class VulkanEngine {
public:
    static constexpr std::uint32_t kFramesInFlight = 2;
    static constexpr std::uint32_t kTimestampsPerFrame = 9;
    static constexpr std::uint32_t kMaxEmitters = 256;
    static constexpr std::uint32_t kMaxEntities = 512;
    static constexpr std::uint32_t kMaxHitboxes = 512;
    static constexpr std::uint32_t kMaxParticles = 524288;

    VulkanEngine() = default;
    ~VulkanEngine();

    VulkanEngine(const VulkanEngine&) = delete;
    VulkanEngine& operator=(const VulkanEngine&) = delete;

    bool init(SDL_Window* window, bool enableValidation);
    void shutdown();

    void onWindowResized();
    void setVsync(bool enabled);
    void setQualityPreset(int presetIndex, const std::vector<game::RockObstacle>& rocks, game::GameMode mode = game::GameMode::Classic);
    void resetTerrain(const std::vector<game::RockObstacle>& rocks, game::GameMode mode = game::GameMode::Classic);
    bool dumpOutputToPpm(const std::string& path);
    bool dumpScreenToPpm(const std::string& path);
    bool dumpSpriteAtlasToPpm(const std::string& path);

    // Maps SDL window pixel coordinates into logical arena coordinates (960x540)
    game::Vec2 screenToArena(float mx, float my, float arenaW, float arenaH) const;
    // Projects 2.5D arena coordinates (pos, height z) into logical ImGui screen coordinates
    game::Vec2 arenaToScreen(game::Vec2 arenaPos, float z, float arenaW, float arenaH) const;
    ViewportRect viewportRect() const { return m_viewport; }

    // Renders a full GPU simulation + lighting + bloom + ImGui HUD frame
    void renderFrame(
        const sim::GpuSimParams& params,
        const std::vector<sim::GpuEmitter>& emitters,
        const std::vector<sim::GpuEntity>& entities,
        const std::vector<sim::GpuHitbox>& hitboxes,
        const SimTuning& tuning,
        bool refreshObstaclesSdf,
        const std::function<void()>& buildImGuiFn
    );

    const sim::GpuPassTimings& gpuTimings() const { return m_timings; }
    const std::string& gpuName() const { return m_gpuName; }
    std::uint32_t simWidth() const { return m_simW; }
    std::uint32_t simHeight() const { return m_simH; }
    std::uint32_t fluidWidth() const { return m_fluidW; }
    std::uint32_t fluidHeight() const { return m_fluidH; }
    std::uint32_t validationErrors() const { return m_validationErrors; }
    VkExtent2D swapchainExtent() const { return m_swapchainExtent; }

private:
    bool initVulkan(bool enableValidation);
    bool initSwapchain();
    void destroySwapchain();
    bool recreateSwapchain();
    bool initCommandsAndSync();
    bool initDescriptorsAndPipelines();
    bool initImGui();
    void createSimResources(std::uint32_t simW, std::uint32_t simH, std::uint32_t fluidW, std::uint32_t fluidH);
    void destroySimResources();
    void updateDescriptorSets();
    void bakeSpriteAtlas();

    AllocatedImage createImage2D(std::uint32_t w, std::uint32_t h, VkFormat fmt, VkImageUsageFlags usage);
    void destroyImage(AllocatedImage& img);
    AllocatedBuffer createBuffer(VkDeviceSize size, VkBufferUsageFlags usage, VmaMemoryUsage memUsage, VmaAllocationCreateFlags flags);
    void destroyBuffer(AllocatedBuffer& buf);

    VkPipeline createComputePipeline(const std::string& spvRelativePath);
    VkShaderModule loadShaderModule(const std::string& spvRelativePath);

    void immediateSubmit(const std::function<void(VkCommandBuffer)>& fn);
    void computeViewportRect();
    void readBackTimestamps(std::uint32_t frameIdx);

    static VKAPI_ATTR VkBool32 VKAPI_CALL debugCallback(
        VkDebugUtilsMessageSeverityFlagBitsEXT severity,
        VkDebugUtilsMessageTypeFlagsEXT type,
        const VkDebugUtilsMessengerCallbackDataEXT* data,
        void* userData
    );

    SDL_Window* m_window{nullptr};
    bool m_initialized{false};
    bool m_resizePending{false};
    bool m_vsync{false};

    vkb::Instance m_vkbInstance{};
    VkInstance m_instance{VK_NULL_HANDLE};
    VkDebugUtilsMessengerEXT m_debugMessenger{VK_NULL_HANDLE};
    VkSurfaceKHR m_surface{VK_NULL_HANDLE};
    VkPhysicalDevice m_physicalDevice{VK_NULL_HANDLE};
    VkDevice m_device{VK_NULL_HANDLE};
    VkQueue m_graphicsQueue{VK_NULL_HANDLE};
    std::uint32_t m_graphicsQueueFamily{0};
    float m_timestampPeriodNs{1.0f};
    std::string m_gpuName{"Unknown GPU"};
    std::uint32_t m_validationErrors{0};

    VmaAllocator m_allocator{VK_NULL_HANDLE};

    // Swapchain
    vkb::Swapchain m_vkbSwapchain{};
    VkSwapchainKHR m_swapchain{VK_NULL_HANDLE};
    VkFormat m_swapchainFormat{VK_FORMAT_B8G8R8A8_UNORM};
    VkExtent2D m_swapchainExtent{1280, 720};
    std::vector<VkImage> m_swapchainImages;
    std::vector<VkImageView> m_swapchainViews;
    std::vector<VkSemaphore> m_renderFinishedSemaphores; // per swapchain image!
    std::uint32_t m_lastSwapIdx{0};
    bool m_swapchainSupportsTransferSrc{false};
    ViewportRect m_viewport{};

    // Frame-in-flight resources
    struct FrameData {
        VkCommandPool cmdPool{VK_NULL_HANDLE};
        VkCommandBuffer cmd{VK_NULL_HANDLE};
        VkSemaphore imageAvailable{VK_NULL_HANDLE};
        VkFence inFlight{VK_NULL_HANDLE};
        VkQueryPool timestampPool{VK_NULL_HANDLE};
        bool submittedOnce{false};

        AllocatedBuffer paramsUbo{};
        AllocatedBuffer emitterSsbo{};
        AllocatedBuffer entitySsbo{};
        AllocatedBuffer hitboxSsbo{};
        VkDescriptorSet simSet{VK_NULL_HANDLE};
    };
    std::array<FrameData, kFramesInFlight> m_frames{};
    std::uint32_t m_frameIndex{0};
    std::uint64_t m_totalFrames{0};

    // Immediate submit context
    VkCommandPool m_immCmdPool{VK_NULL_HANDLE};
    VkCommandBuffer m_immCmd{VK_NULL_HANDLE};
    VkFence m_immFence{VK_NULL_HANDLE};

    // Simulation dimensions & ping-pong state
    std::uint32_t m_simW{1280};
    std::uint32_t m_simH{720};
    std::uint32_t m_fluidW{640};
    std::uint32_t m_fluidH{360};
    std::uint32_t m_sandParity{0};
    std::uint32_t m_dyeParity{0};
    std::uint32_t m_sandStepCounter{0};

    // Simulation GPU images & buffers
    AllocatedImage m_sandImg[2];
    AllocatedImage m_groundBaseImg{};
    AllocatedImage m_particleOverlayImg{};
    AllocatedImage m_velImg[2];
    AllocatedImage m_dyeImg[2];
    AllocatedImage m_divCurlImg{};
    AllocatedImage m_pressImg[2];
    AllocatedImage m_obstacleSdfImg{};
    AllocatedImage m_jfaScratchImg{};
    AllocatedImage m_hdrImg{};
    AllocatedImage m_bloomAImg{};
    AllocatedImage m_outputImg{};
    AllocatedImage m_spriteAlbedoImg{};
    AllocatedImage m_spriteNormalImg{};
    AllocatedBuffer m_particleSsbo{};
    VkSampler m_linearClampSampler{VK_NULL_HANDLE};

    // Descriptors & compute pipelines
    VkDescriptorPool m_simDescPool{VK_NULL_HANDLE};
    VkDescriptorSetLayout m_simSetLayout{VK_NULL_HANDLE};
    VkPipelineLayout m_simPipelineLayout{VK_NULL_HANDLE};

    VkPipeline m_pipeTerrainInit{VK_NULL_HANDLE};
    VkPipeline m_pipeJfaSdf{VK_NULL_HANDLE};
    VkPipeline m_pipeFluidInject{VK_NULL_HANDLE};
    VkPipeline m_pipeFluidAdvect{VK_NULL_HANDLE};
    VkPipeline m_pipeFluidVorticity{VK_NULL_HANDLE};
    VkPipeline m_pipeFluidDivergence{VK_NULL_HANDLE};
    VkPipeline m_pipeFluidPressure{VK_NULL_HANDLE};
    VkPipeline m_pipeFluidGradient{VK_NULL_HANDLE};
    VkPipeline m_pipeSandCa{VK_NULL_HANDLE};
    VkPipeline m_pipeParticles{VK_NULL_HANDLE};
    VkPipeline m_pipeSpriteBake{VK_NULL_HANDLE};
    VkPipeline m_pipeComposite{VK_NULL_HANDLE};
    VkPipeline m_pipeBloomH{VK_NULL_HANDLE};
    VkPipeline m_pipeBloomV{VK_NULL_HANDLE};

    sim::GpuPassTimings m_timings{};
};

} // namespace sandshot::vk
