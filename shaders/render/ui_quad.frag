#version 460

layout(set = 0, binding = 0) uniform sampler2D uFontAtlas;

layout(location = 0) in vec2 inUv;
layout(location = 1) in vec4 inColor;
layout(location = 2) flat in uint inMode;

layout(location = 0) out vec4 outFragColor;

void main() {
    if (inMode == 1u) {
        float cov = texture(uFontAtlas, inUv).r;
        outFragColor = vec4(inColor.rgb, inColor.a * cov);
    } else {
        outFragColor = inColor;
    }
}
