#version 460

layout(location = 0) in vec2 inPos;
layout(location = 1) in vec2 inUv;
layout(location = 2) in uint inColor;
layout(location = 3) in uint inMode;

layout(push_constant) uniform UiPush {
    vec2 invScreenSize;
} pc;

layout(location = 0) out vec2 outUv;
layout(location = 1) out vec4 outColor;
layout(location = 2) flat out uint outMode;

void main() {
    vec2 ndc = inPos * pc.invScreenSize * 2.0 - 1.0;
    gl_Position = vec4(ndc, 0.0, 1.0);
    outUv = inUv;
    outColor = unpackUnorm4x8(inColor);
    outMode = inMode;
}
