// Recording implementation behind the glmock headers. The renderer is
// compiled unchanged against the mock headers and linked with this file, so
// the state log reflects the exact GL command stream the real renderer emits.
#include "gl_mock.h"

#include "EGL/egl.h"
#include "GLES3/gl3.h"

#include <cctype>
#include <cmath>
#include <initializer_list>
#include <mutex>
#include <sstream>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace glmock {

constexpr GLenum kGlInvalidValue = 0x0501;
constexpr GLenum kGlInvalidOperation = 0x0502;

std::mutex g_mutex;
std::vector<Entry> g_log;
int g_nextHandle = 1;
bool g_blendEnabled = false;
bool g_depthMaskOn = true;
std::function<void()> g_textureUploadHook;
int g_swapFailureCount = 0;
GLenum g_glError = GL_NO_ERROR;
int g_invalidUniformCount = 0;
int g_nonFiniteUniformCount = 0;
GLuint g_currentProgram = 0;
std::unordered_map<GLuint, std::unordered_set<std::string>> g_shaderUniforms;
std::unordered_map<GLuint, std::vector<GLuint>> g_programShaders;
std::unordered_map<GLuint, std::unordered_set<std::string>> g_programUniforms;
std::unordered_map<GLint, GLuint> g_uniformLocationToProgram;

std::string StripLineComments(const std::string& source)
{
    std::string cleaned;
    cleaned.reserve(source.size());
    std::istringstream lines(source);
    std::string line;
    while (std::getline(lines, line)) {
        const size_t commentPos = line.find("//");
        if (commentPos != std::string::npos) {
            line.erase(commentPos);
        }
        cleaned.append(line);
        cleaned.push_back('\n');
    }
    return cleaned;
}

std::unordered_set<std::string> ExtractDeclaredUniforms(const std::string& source)
{
    std::unordered_set<std::string> names;
    const std::string cleaned = StripLineComments(source);
    size_t pos = 0;
    while (pos < cleaned.size()) {
        const size_t delim = cleaned.find_first_of(";{}", pos);
        const std::string stmt = delim == std::string::npos
            ? cleaned.substr(pos)
            : cleaned.substr(pos, delim - pos);
        pos = delim == std::string::npos ? cleaned.size() : delim + 1;
        if (delim != std::string::npos && cleaned[delim] != ';') continue;
        std::istringstream tokens(stmt);
        std::string first;
        if (!(tokens >> first) || first != "uniform") continue;
        std::string lastToken;
        std::string token;
        while (tokens >> token) {
            lastToken = token;
        }
        if (lastToken.empty()) continue;
        const size_t bracket = lastToken.find('[');
        if (bracket != std::string::npos) {
            lastToken.erase(bracket);
        }
        while (!lastToken.empty() && !std::isalnum(static_cast<unsigned char>(lastToken.back())) &&
            lastToken.back() != '_') {
            lastToken.pop_back();
        }
        if (!lastToken.empty()) {
            names.insert(lastToken);
        }
    }
    return names;
}

std::string NormalizeUniformLookupName(const GLchar* name)
{
    if (name == nullptr) return {};
    std::string lookup(name);
    if (lookup.size() > 3 && lookup.compare(lookup.size() - 3, 3, "[0]") == 0) {
        lookup.erase(lookup.size() - 3);
    }
    return lookup;
}

void ValidateUniformCallLocked(GLint location, std::initializer_list<GLfloat> values)
{
    const auto owner = g_uniformLocationToProgram.find(location);
    if (location < 0 || owner == g_uniformLocationToProgram.end() || owner->second != g_currentProgram) {
        ++g_invalidUniformCount;
        g_glError = kGlInvalidOperation;
    }
    for (const GLfloat value : values) {
        if (!std::isfinite(value)) {
            ++g_nonFiniteUniformCount;
            g_glError = kGlInvalidValue;
        }
    }
}

void SetGlError(unsigned int error)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_glError = static_cast<GLenum>(error);
}

void SetSwapFailureCount(int count)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_swapFailureCount = count;
}

void SetTextureUploadHook(std::function<void()> hook)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_textureUploadHook = std::move(hook);
}

void RunTextureUploadHook()
{
    std::function<void()> hook;
    { std::lock_guard<std::mutex> lock(g_mutex); hook = g_textureUploadHook; }
    if (hook) hook();
}

void Reset()
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_log.clear();
    g_blendEnabled = false;
    g_depthMaskOn = true;
    g_swapFailureCount = 0;
    g_glError = GL_NO_ERROR;
    g_invalidUniformCount = 0;
    g_nonFiniteUniformCount = 0;
    g_currentProgram = 0;
}

int InvalidUniformCount()
{
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_invalidUniformCount;
}

int NonFiniteUniformCount()
{
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_nonFiniteUniformCount;
}

std::vector<Entry> Log()
{
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_log;
}

void Record(const char* name, int64_t a, int64_t b)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_log.push_back({ name, a, b });
}

}  // namespace glmock

using namespace glmock;

EGLDisplay eglGetDisplay(EGLNativeDisplayType)
{
    return (EGLDisplay)1;
}

EGLBoolean eglInitialize(EGLDisplay, EGLint*, EGLint*)
{
    return EGL_TRUE;
}

EGLBoolean eglChooseConfig(EGLDisplay, const EGLint*, EGLConfig* configs, EGLint, EGLint* count)
{
    if (configs != nullptr && count != nullptr) {
        configs[0] = (EGLConfig)2;
        *count = 1;
    }
    return EGL_TRUE;
}

EGLContext eglCreateContext(EGLDisplay, EGLConfig, EGLContext, const EGLint*)
{
    return (EGLContext)3;
}

EGLSurface eglCreateWindowSurface(EGLDisplay, EGLConfig, EGLNativeWindowType, const EGLint*)
{
    return (EGLSurface)4;
}

EGLBoolean eglMakeCurrent(EGLDisplay, EGLSurface, EGLSurface, EGLContext)
{
    return EGL_TRUE;
}

EGLBoolean eglSwapBuffers(EGLDisplay, EGLSurface)
{
    Record("eglSwapBuffers", 0, 0);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_swapFailureCount > 0) {
        --g_swapFailureCount;
        return EGL_FALSE;
    }
    return EGL_TRUE;
}

EGLBoolean eglSwapInterval(EGLDisplay, EGLint)
{
    Record("eglSwapInterval", 0, 0);
    return EGL_TRUE;
}

EGLBoolean eglDestroySurface(EGLDisplay, EGLSurface)
{
    Record("eglDestroySurface", 0, 0);
    return EGL_TRUE;
}

EGLBoolean eglDestroyContext(EGLDisplay, EGLContext)
{
    Record("eglDestroyContext", 0, 0);
    return EGL_TRUE;
}

EGLBoolean eglTerminate(EGLDisplay)
{
    Record("eglTerminate", 0, 0);
    return EGL_TRUE;
}

void glViewport(GLint, GLint, GLsizei, GLsizei) {}

void glClearColor(GLfloat, GLfloat, GLfloat, GLfloat) {}

void glClear(GLbitfield)
{
    Record("glClear", 0, 0);
}

void glEnable(GLenum capability)
{
    if (capability == GL_BLEND && !g_blendEnabled) {
        g_blendEnabled = true;
        Record("BLEND_SWITCH", 1, 0);
    }
    Record("glEnable", capability, 0);
}

void glDisable(GLenum capability)
{
    if (capability == GL_BLEND && g_blendEnabled) {
        g_blendEnabled = false;
        Record("BLEND_SWITCH", 0, 0);
    }
    Record("glDisable", capability, 0);
}

void glDepthFunc(GLenum function)
{
    Record("glDepthFunc", function, 0);
}

void glDepthMask(GLboolean flag)
{
    const bool on = flag != 0;
    if (on != g_depthMaskOn) {
        g_depthMaskOn = on;
        Record("DEPTH_MASK_SWITCH", on ? 1 : 0, 0);
    }
    Record("glDepthMask", on ? 1 : 0, 0);
}

void glBlendFunc(GLenum source, GLenum destination)
{
    Record("glBlendFunc", source, destination);
}

void glBlendFuncSeparate(GLenum sourceRGB, GLenum destinationRGB, GLenum sourceAlpha,
    GLenum destinationAlpha)
{
    Record("glBlendFuncSeparate", sourceRGB, destinationRGB);
    Record("glBlendFuncSeparateAlpha", sourceAlpha, destinationAlpha);
}

void glActiveTexture(GLenum unit)
{
    Record("glActiveTexture", unit, 0);
}

void glBindTexture(GLenum target, GLuint texture)
{
    Record("glBindTexture", target, texture);
}

void glUniform4fv(GLint location, GLsizei count, const GLfloat* values)
{
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        ValidateUniformCallLocked(location, {});
        if (count < 0) {
            ++g_invalidUniformCount;
            g_glError = kGlInvalidValue;
        } else if (values != nullptr) {
            const size_t floatCount = static_cast<size_t>(count) * 4U;
            for (size_t index = 0; index < floatCount; ++index) {
                if (!std::isfinite(values[index])) {
                    ++g_nonFiniteUniformCount;
                }
            }
        }
        g_log.push_back({ "glUniform4fv", location, count });
    }
}

void glUniform1i(GLint location, GLint value)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    ValidateUniformCallLocked(location, {});
    g_log.push_back({ "glUniform1i", location, value });
}

void glUniform1f(GLint location, GLfloat value)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    ValidateUniformCallLocked(location, { value });
    g_log.push_back({ "glUniform1f", location, 0 });
}

void glUniform2f(GLint location, GLfloat x, GLfloat y)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    ValidateUniformCallLocked(location, { x, y });
    g_log.push_back({ "glUniform2f", location, (int64_t)(x * 100.0F) * 10000 + (int64_t)(y * 100.0F) });
}

void glUniform3f(GLint location, GLfloat x, GLfloat y, GLfloat z)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    ValidateUniformCallLocked(location, { x, y, z });
    g_log.push_back({ "glUniform3f", location, 0 });
}

GLint glGetUniformLocation(GLuint program, const GLchar* name)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    const std::string lookup = NormalizeUniformLookupName(name);
    const auto programEntry = g_programUniforms.find(program);
    if (lookup.empty() || programEntry == g_programUniforms.end() ||
        programEntry->second.find(lookup) == programEntry->second.end()) {
        g_log.push_back({ "glGetUniformLocation", program, -1 });
        return -1;
    }
    const GLint location = g_nextHandle++;
    g_uniformLocationToProgram[location] = program;
    g_log.push_back({ "glGetUniformLocation", program, location });
    return location;
}

GLuint glCreateShader(GLenum type)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    const GLuint shader = (GLuint)(g_nextHandle++ * 10 + (type == GL_VERTEX_SHADER ? 1 : 2));
    g_shaderUniforms[shader] = {};
    return shader;
}

void glDeleteShader(GLuint shader)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_shaderUniforms.erase(shader);
}

void glShaderSource(GLuint shader, GLsizei count, const GLchar* const* strings, const GLint* lengths)
{
    if (count <= 0 || strings == nullptr) return;
    std::string combined;
    for (GLsizei index = 0; index < count; ++index) {
        if (strings[index] == nullptr) continue;
        if (lengths != nullptr && lengths[index] >= 0) {
            combined.append(strings[index], static_cast<size_t>(lengths[index]));
        } else {
            combined.append(strings[index]);
        }
        combined.push_back('\n');
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    g_shaderUniforms[shader] = ExtractDeclaredUniforms(combined);
}

void glCompileShader(GLuint) {}

void glGetShaderiv(GLuint, GLenum, GLint* value)
{
    *value = GL_TRUE;
}

GLuint glCreateProgram()
{
    std::lock_guard<std::mutex> lock(g_mutex);
    const GLuint program = (GLuint)g_nextHandle++;
    g_programShaders[program] = {};
    return program;
}

void glAttachShader(GLuint program, GLuint shader)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_programShaders[program].push_back(shader);
}

void glLinkProgram(GLuint program)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    auto& uniforms = g_programUniforms[program];
    uniforms.clear();
    const auto attached = g_programShaders.find(program);
    if (attached == g_programShaders.end()) return;
    for (const GLuint shader : attached->second) {
        const auto shaderEntry = g_shaderUniforms.find(shader);
        if (shaderEntry == g_shaderUniforms.end()) continue;
        uniforms.insert(shaderEntry->second.begin(), shaderEntry->second.end());
    }
}

void glGetProgramiv(GLuint, GLenum, GLint* value)
{
    *value = GL_TRUE;
}

void glDeleteProgram(GLuint program)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_programShaders.erase(program);
    g_programUniforms.erase(program);
    for (auto it = g_uniformLocationToProgram.begin(); it != g_uniformLocationToProgram.end();) {
        if (it->second == program) {
            it = g_uniformLocationToProgram.erase(it);
        } else {
            ++it;
        }
    }
    if (g_currentProgram == program) g_currentProgram = 0;
}

void glUseProgram(GLuint program)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_currentProgram = program;
    g_log.push_back({ "glUseProgram", program, 0 });
}

void glGenVertexArrays(GLsizei count, GLuint* arrays)
{
    for (GLsizei index = 0; index < count; ++index) {
        arrays[index] = (GLuint)g_nextHandle++;
    }
}

void glDeleteVertexArrays(GLsizei, const GLuint*) {}

void glBindVertexArray(GLuint array)
{
    Record("glBindVertexArray", array, 0);
}

void glGenBuffers(GLsizei count, GLuint* buffers)
{
    for (GLsizei index = 0; index < count; ++index) {
        buffers[index] = (GLuint)g_nextHandle++;
    }
}

void glDeleteBuffers(GLsizei, const GLuint*) {}

void glBindBuffer(GLenum, GLuint) {}

void glBufferData(GLenum, GLsizeiptr, const void*, GLenum) {}

void glGenTextures(GLsizei count, GLuint* textures)
{
    for (GLsizei index = 0; index < count; ++index) {
        textures[index] = (GLuint)g_nextHandle++;
    }
}

void glDeleteTextures(GLsizei, const GLuint*) {}

void glTexParameteri(GLenum, GLenum, GLint) {}

void glVertexAttribPointer(GLuint, GLint, GLenum, GLboolean, GLsizei, const void*) {}

void glEnableVertexAttribArray(GLuint) {}

void glPixelStorei(GLenum, GLint) {}

void glTexImage2D(GLenum, GLint, GLint, GLsizei, GLsizei, GLint, GLenum, GLenum, const void*)
{
    RunTextureUploadHook();
    Record("glTexImage2D", 0, 0);
}

GLenum glGetError()
{
    std::lock_guard<std::mutex> lock(g_mutex);
    return g_glError;
}

void glDrawArrays(GLenum mode, GLint first, GLsizei count)
{
    Record("glDrawArrays", mode, (int64_t)first << 32 | count);
}

void glDrawElements(GLenum mode, GLsizei count, GLenum type, const void* indices)
{
    (void)indices;
    Record("glDrawElements", mode, (int64_t)count << 32 | type);
}
