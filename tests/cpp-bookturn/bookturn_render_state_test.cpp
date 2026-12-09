// Bookturn renderer state-assertion test (contract 13.3 item 4, standalone;
// not part of the HAP build). The renderer compiles unchanged against the
// glmock headers, so every frame's GL command stream is observable:
//   - exactly 3 draw commands (2 quad strips + 1 sheet element draw),
//   - exactly 2 blend state switches per frame (enter draw 2, enter draw 3),
//   - depth write off during the shadow pass, back on for the sheet,
//   - depth func LEQUAL, blend func SRC_ALPHA / ONE_MINUS_SRC_ALPHA,
//   - no FBO/MSAA/blit/readback surface anywhere (those symbols do not even
//     exist in the mock link surface, so a new use would fail to link).
#include "bookturn_renderer.h"

#include "gl_mock.h"

#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

using namespace reader::bookturn;

namespace {

int g_checks = 0;
int g_failures = 0;

void Check(const char* label, bool condition)
{
    ++g_checks;
    if (!condition) {
        ++g_failures;
        std::printf("FAIL %s\n", label);
    }
}

int CountName(const char* name)
{
    int count = 0;
    for (const glmock::Entry& entry : glmock::Log()) {
        if (std::strcmp(entry.name, name) == 0) {
            ++count;
        }
    }
    return count;
}

bool HasPair(const char* name, int64_t a, int64_t b)
{
    for (const glmock::Entry& entry : glmock::Log()) {
        if (std::strcmp(entry.name, name) == 0 && entry.a == a && entry.b == b) {
            return true;
        }
    }
    return false;
}

TexturePayload MakePayload(TextureSlot slot, const char* identity)
{
    TexturePayload payload;
    payload.slot = slot;
    payload.width = 8;
    payload.height = 8;
    payload.rowStride = 8 * 3;
    payload.sourceFormat = TextureSourceFormat::RGB_888;
    payload.identity = identity;
    payload.pixels.assign(static_cast<size_t>(8) * 8 * 3, 200);
    return payload;
}

void AssertFrameState(const char* context)
{
    const std::string prefix = std::string(context);
    Check((prefix + " drawArrays == 2").c_str(), CountName("glDrawArrays") == 2);
    Check((prefix + " drawElements == 1").c_str(), CountName("glDrawElements") == 1);
    Check((prefix + " blend switches == 2").c_str(), CountName("BLEND_SWITCH") == 2);
    Check((prefix + " blend ends off").c_str(), HasPair("BLEND_SWITCH", 0, 0));
    Check((prefix + " blend func src/1m").c_str(),
        HasPair("glBlendFuncSeparate", GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA));
    // The shadow pass must not scale the destination ALPHA: the composited
    // EGL surface would let the ArkUI page underneath bleed through the band.
    Check((prefix + " blend alpha pinned").c_str(),
        HasPair("glBlendFuncSeparateAlpha", GL_ZERO, GL_ONE));
    Check((prefix + " depth func LEQUAL").c_str(), HasPair("glDepthFunc", GL_LEQUAL, 0));
    Check((prefix + " depth write off once").c_str(), HasPair("DEPTH_MASK_SWITCH", 0, 0));
    Check((prefix + " depth write on once").c_str(), HasPair("DEPTH_MASK_SWITCH", 1, 0));
    // FBO/MSAA/blit/readback symbols do not exist in the mock link surface, so
    // any new renderer use of them fails to link; the runtime check guards the
    // one MSAA capability that shares glEnable.
    Check((prefix + " no MSAA enable").c_str(), !HasPair("glEnable", GL_MULTISAMPLE, 0));
    Check((prefix + " valid uniforms").c_str(), glmock::InvalidUniformCount() == 0);
    Check((prefix + " finite uniforms").c_str(), glmock::NonFiniteUniformCount() == 0);
}

void AssertRendererLifecycleReset()
{
    // Presentation state belongs to one EGL surface.  Seed the transient
    // flags on the first surface, tear it down, and verify that a new surface
    // starts in the normal full-sheet path with no stale draw refusal.
    BookTurnRenderer renderer;
    Check("lifecycle seed initialize", renderer.Initialize((void*)0x3, 390, 780));
    renderer.SetThemePaper(0.70F, 0.72F, 0.74F);
    renderer.SetSheetVisible(false);
    BookTurnInput blocked;
    blocked.generation = 901;
    blocked.direction = Direction::NEXT;
    blocked.width = 390.0F;
    blocked.height = 780.0F;
    blocked.edge = { 195.0F, 390.0F };
    Check("lifecycle seed refusal", !renderer.Draw(BookTurnSolver::Solve(blocked)));
    Check("lifecycle refusal recorded",
        renderer.LastDrawRefusal() != BookTurnRenderer::DrawRefusal::NONE);

    renderer.Shutdown();
    Check("lifecycle clean initialize", renderer.Initialize((void*)0x4, 390, 780));
    Check("lifecycle refusal reset",
        renderer.LastDrawRefusal() == BookTurnRenderer::DrawRefusal::NONE);
    Check("lifecycle current upload",
        renderer.Upload(MakePayload(TextureSlot::CURRENT, "lifecycle-current")));
    Check("lifecycle next upload",
        renderer.Upload(MakePayload(TextureSlot::NEXT, "lifecycle-next")));

    BookTurnInput input;
    input.generation = 902;
    input.direction = Direction::NEXT;
    input.width = 390.0F;
    input.height = 780.0F;
    input.start = { 390.0F, 390.0F };
    input.pointer = { 195.0F, 390.0F };
    input.edge = { 195.0F, 390.0F };
    input.eventTimeNs = 1;
    const BookTurnPose pose = BookTurnSolver::Solve(input);
    glmock::Reset();
    Check("lifecycle full frame after reinitialize", renderer.Draw(pose));
    Check("lifecycle sheet visibility reset",
        CountName("glDrawArrays") == 2 && CountName("glDrawElements") == 1);
}

}  // namespace

int main()
{
    BookTurnRenderer renderer;
    Check("initialize", renderer.Initialize((void*)0x1, 390, 780));
    Check("upload current", renderer.Upload(MakePayload(TextureSlot::CURRENT, "page-current")));
    Check("upload next", renderer.Upload(MakePayload(TextureSlot::NEXT, "page-next")));
    Check("upload previous", renderer.Upload(MakePayload(TextureSlot::PREVIOUS, "page-previous")));
    Check("ready next", renderer.HasRequiredTextures(Direction::NEXT));
    Check("ready previous", renderer.HasRequiredTextures(Direction::PREVIOUS));

    // Refusal path: without textures no draw command may be emitted.
    BookTurnRenderer bare;
    Check("bare initialize", bare.Initialize((void*)0x2, 390, 780));
    glmock::Reset();
    const BookTurnInput blocked;
    Check("bare draw refused", !bare.Draw(BookTurnSolver::Solve(blocked)));
    Check("refused emits no draw", CountName("glDrawArrays") == 0 && CountName("glDrawElements") == 0);

    constexpr float kWidth = 390.0F;
    constexpr float kHeight = 780.0F;
    constexpr int kTauSamples = 13;
    uint64_t generation = 1;
    int frame = 0;
    for (int pass = 0; pass < 2; ++pass) {
        const Direction direction = pass == 0 ? Direction::NEXT : Direction::PREVIOUS;
        for (int index = 0; index < kTauSamples; ++index) {
            // Same-edge ladder: edge.x = W * xNorm(tau) drives tau for both
            // directions (tau = s^-1(edge/W) is direction-independent).
            const float tau = static_cast<float>(index) / static_cast<float>(kTauSamples - 1);
            float xNorm = 1.0F;
            float beta = 0.0F;
            float scale = 1.0F;
            BookTurnSolver::Schedule(tau, xNorm, beta, scale);
            (void)beta;
            (void)scale;
            BookTurnInput input;
            input.generation = generation++;
            input.direction = direction;
            input.width = kWidth;
            input.height = kHeight;
            input.start = { 0.5F * kWidth, 0.5F * kHeight };
            input.pointer = input.start;
            input.edge = { kWidth * xNorm, 0.5F * kHeight };
            input.eventTimeNs = static_cast<int64_t>(tau * 6.0e8);
            const BookTurnPose pose = BookTurnSolver::Solve(input);
            glmock::Reset();
            const std::string label = (pass == 0 ? "next" : "previous") + std::string("[") +
                std::to_string(index) + "]";
            Check(("draw " + label).c_str(), renderer.Draw(pose));
            AssertFrameState(label.c_str());
            ++frame;
        }
    }
    Check("frames exercised", frame == 2 * kTauSamples);

    // Tilted frame: cone taper and highlight uniforms flow through the same
    // state structure.
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT;
        input.width = kWidth;
        input.height = kHeight;
        input.start = { 0.5F * kWidth, 0.5F * kHeight };
        input.pointer = { 0.25F * kWidth, 0.25F * kHeight };
        input.edge = { 0.45F * kWidth, 0.25F * kHeight };
        input.eventTimeNs = 1;
        const BookTurnPose pose = BookTurnSolver::Solve(input);
        glmock::Reset();
        Check("draw tilted", renderer.Draw(pose));
        AssertFrameState("tilted");
    }

    // Theme paper fallback toggles a uniform, never the frame structure.
    renderer.SetThemePaper(0.98F, 0.96F, 0.92F);
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT;
        input.width = kWidth;
        input.height = kHeight;
        input.edge = { 0.5F * kWidth, 0.5F * kHeight };
        const BookTurnPose pose = BookTurnSolver::Solve(input);
        glmock::Reset();
        Check("draw fallback", renderer.Draw(pose));
        AssertFrameState("fallback");
    }
    renderer.SetThemePaper(1.0F, 1.0F, -1.0F);

    // §7.3 early swap: after the coverage-time rotation the hidden-sheet
    // frame is a single static base draw from CURRENT, ignoring the
    // invalidated NEXT slot (which a full Draw would refuse on).
    renderer.CommitSlots(Direction::NEXT);
    renderer.SetSheetVisible(false);
    GLuint swappedBaseBinding = 0;
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT;
        input.width = kWidth;
        input.height = kHeight;
        input.start = { kWidth, 0.5F * kHeight };
        input.pointer = input.start;
        float xNorm = 0.0F;
        float beta = 0.0F;
        float scale = 0.0F;
        BookTurnSolver::Schedule(0.95F, xNorm, beta, scale);
        input.edge = { kWidth * xNorm, 0.5F * kHeight };
        input.overrideTheta = true;
        input.radiusScale = scale;
        const BookTurnPose pose = BookTurnSolver::Solve(input);
        glmock::Reset();
        Check("draw base-only after early swap", renderer.Draw(pose));
        Check("base-only one binding", CountName("glBindTexture") == 1);
        Check("base-only one draw", CountName("glDrawArrays") == 1 && CountName("glDrawElements") == 0);
        Check("base-only no blend", CountName("BLEND_SWITCH") == 0);
        for (const glmock::Entry& entry : glmock::Log()) {
            if (std::strcmp(entry.name, "glBindTexture") == 0) {
                swappedBaseBinding = static_cast<GLuint>(entry.b);
                break;
            }
        }
        Check("base-only bound a texture", swappedBaseBinding != 0);
    }

    // Rollback replay after an early swap: UndoCommitSlots restores the
    // pre-rotation layout, so the full 3-draw structure returns and the
    // bottom slot holds the very texture the base-only frame bound.
    renderer.UndoCommitSlots();
    renderer.SetSheetVisible(true);
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT;
        input.width = kWidth;
        input.height = kHeight;
        input.start = { kWidth, 0.5F * kHeight };
        input.pointer = input.start;
        float xNorm = 0.0F;
        float beta = 0.0F;
        float scale = 0.0F;
        BookTurnSolver::Schedule(0.5F, xNorm, beta, scale);
        input.edge = { kWidth * xNorm, 0.5F * kHeight };
        input.overrideTheta = true;
        input.radiusScale = scale;
        const BookTurnPose pose = BookTurnSolver::Solve(input);
        glmock::Reset();
        Check("draw rollback after undo", renderer.Draw(pose));
        AssertFrameState("undo");
        GLuint rollbackBottomBinding = 0;
        for (const glmock::Entry& entry : glmock::Log()) {
            if (std::strcmp(entry.name, "glBindTexture") == 0) {
                rollbackBottomBinding = static_cast<GLuint>(entry.b);
                break;
            }
        }
        Check("undo keeps the admitted page under the sheet",
            rollbackBottomBinding == swappedBaseBinding);
    }

    // Base-only refusal: with the sheet hidden and CURRENT invalidated, the
    // frame refuses without emitting any draw command.
    renderer.Invalidate(TextureSlot::CURRENT);
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT;
        input.width = kWidth;
        input.height = kHeight;
        const BookTurnPose pose = BookTurnSolver::Solve(input);
        glmock::Reset();
        Check("base-only refused without current", !renderer.Draw(pose));
        Check("base-only refusal emits no draw",
            CountName("glDrawArrays") == 0 && CountName("glDrawElements") == 0);
    }
    renderer.Upload(MakePayload(TextureSlot::CURRENT, "page-current-refreshed"));

    Check("clear", renderer.Clear());

    // Clear restores the visible sheet, so a full NEXT frame draws again
    // (NEXT texture is invalidated by the rotation above; re-upload first).
    renderer.Upload(MakePayload(TextureSlot::NEXT, "page-next-refreshed"));
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT;
        input.width = kWidth;
        input.height = kHeight;
        input.edge = { 0.5F * kWidth, 0.5F * kHeight };
        const BookTurnPose pose = BookTurnSolver::Solve(input);
        glmock::Reset();
        Check("draw full frame after clear", renderer.Draw(pose));
        AssertFrameState("after-clear");
    }

    // Updating a highlight changes uniforms only; no snapshot/texture upload,
    // extra geometry, or draw is introduced. Identity follows slot rotation.
    {
        BookTurnInput input;
        input.generation = generation++;
        input.direction = Direction::NEXT; input.width = kWidth; input.height = kHeight;
        input.edge = { 0.5F * kWidth, 0.5F * kHeight };
        const auto pose = BookTurnSolver::Solve(input);
        DynamicHighlights marks;
        marks.identity = "page-current-refreshed";
        marks.rects.push_back({0.1F, 0.2F, 0.8F, 0.25F});
        marks.colors.push_back({0.3F, 0.2F, 0.1F, -0.2F});
        renderer.SetDynamicHighlights(std::move(marks));
        glmock::Reset(); Check("dynamic source highlight draws", renderer.Draw(pose));
        Check("dynamic marks bind two arrays to one matching page", CountName("glUniform4fv") == 2);
        Check("highlight update never reuploads text", CountName("glTexImage2D") == 0 && CountName("glTexSubImage2D") == 0);
        AssertFrameState("dynamic-highlight");
        DynamicHighlights stale; stale.identity = "other-content-revision";
        stale.rects.push_back({0.1F, 0.2F, 0.8F, 0.25F}); stale.colors.push_back({0, 0, 0, 1});
        renderer.SetDynamicHighlights(std::move(stale));
        glmock::Reset(); Check("stale highlight leaves frame drawable", renderer.Draw(pose));
        Check("stale identity binds no highlight", CountName("glUniform4fv") == 0);
    }

    AssertRendererLifecycleReset();

    {
        // Bounded GL error drain: persistent GL_CONTEXT_LOST (0x0507) must
        // fail cleanly instead of spinning indefinitely in Upload / ClearSurface.
        BookTurnRenderer lostRenderer;
        Check("lost renderer initializes", lostRenderer.Initialize((void*)0x5, 390, 780));
        glmock::Reset();
        glmock::SetGlError(0x0507);
        Check("upload fails bounded on GL_CONTEXT_LOST", !lostRenderer.Upload(MakePayload(TextureSlot::NEXT, "lost-ctx")));
        Check("upload emits no glTexImage2D when context lost", CountName("glTexImage2D") == 0);
        glmock::Reset();
        glmock::SetGlError(0x0507);
        Check("clearSurface fails bounded on GL_CONTEXT_LOST", !lostRenderer.ClearSurface());
        Check("clearSurface emits no glClear when context lost", CountName("glClear") == 0);
        glmock::SetGlError(0);
        lostRenderer.Shutdown();
    }

    // Wave 2 hardening: invalid TexturePayload bounds, non-finite SetThemePaper,
    // zero/NaN poses, and >64 dynamic highlights must never emit invalid or non-finite GL state.
    {
        TexturePayload zeroPayload = MakePayload(TextureSlot::STAGING, "zero");
        zeroPayload.width = 0;
        Check("upload rejects zero width", !renderer.Upload(std::move(zeroPayload)));

        TexturePayload shortRow = MakePayload(TextureSlot::STAGING, "short-row");
        shortRow.rowStride = 4;
        Check("upload rejects rowStride smaller than width * bpp", !renderer.Upload(std::move(shortRow)));

        TexturePayload truncated = MakePayload(TextureSlot::STAGING, "truncated");
        truncated.pixels.pop_back();
        Check("upload rejects pixel buffer size mismatch", !renderer.Upload(std::move(truncated)));

        BookTurnPose zeroPose;
        zeroPose.width = 0.0F;
        zeroPose.height = kHeight;
        glmock::Reset();
        Check("draw rejects zero width pose", !renderer.Draw(zeroPose));
        Check("zero width draw emits no draws", CountName("glDrawArrays") == 0 && CountName("glDrawElements") == 0);

        BookTurnPose nanPose;
        nanPose.width = kWidth;
        nanPose.height = kHeight;
        nanPose.radius = std::nanf("");
        glmock::Reset();
        Check("draw rejects non-finite pose", !renderer.Draw(nanPose));
        Check("non-finite draw emits no draws", CountName("glDrawArrays") == 0 && CountName("glDrawElements") == 0);

        renderer.SetThemePaper(std::nanf(""), 0.9F, 0.9F);
        BookTurnInput validInput;
        validInput.generation = generation++;
        validInput.direction = Direction::NEXT;
        validInput.width = kWidth;
        validInput.height = kHeight;
        validInput.edge = { 0.5F * kWidth, 0.5F * kHeight };
        const auto validPose = BookTurnSolver::Solve(validInput);
        glmock::Reset();
        Check("nan theme paper safely disables fallback instead of emitting NaN", renderer.Draw(validPose));
        AssertFrameState("nan-theme-paper");

        DynamicHighlights oversized;
        oversized.identity = "page-current-refreshed";
        for (int i = 0; i < 80; ++i) {
            oversized.rects.push_back({0.1F, 0.2F, 0.8F, 0.25F});
            oversized.colors.push_back({0.3F, 0.2F, 0.1F, -0.2F});
        }
        renderer.SetDynamicHighlights(std::move(oversized));
        glmock::Reset();
        Check("oversized highlights clamp and draw cleanly", renderer.Draw(validPose));
        Check("clamped highlight count is 64", CountName("glUniform4fv") == 2);
        bool sawCount64 = false;
        for (const glmock::Entry& entry : glmock::Log()) {
            if (std::strcmp(entry.name, "glUniform1i") == 0 && entry.b == 64) {
                sawCount64 = true;
                break;
            }
        }
        Check("clamped uniform count == 64", sawCount64);
        AssertFrameState("oversized-highlights");

        TexturePayload maxValidWide = MakePayload(TextureSlot::STAGING, "valid-max-wide");
        maxValidWide.width = 16384;
        maxValidWide.height = 1;
        maxValidWide.rowStride = 16384U * 3U;
        maxValidWide.pixels.assign(static_cast<size_t>(16384U) * 3U, 200);
        Check("upload accepts exact max width == 16384", renderer.Upload(std::move(maxValidWide)));

        TexturePayload overWide = MakePayload(TextureSlot::STAGING, "over-wide");
        overWide.width = 16385;
        overWide.height = 1;
        overWide.rowStride = overWide.width * 3U;
        overWide.pixels.assign(static_cast<size_t>(overWide.width) * 3U, 200);
        Check("upload rejects width > 16384", !renderer.Upload(std::move(overWide)));

        DynamicHighlights mismatched;
        mismatched.identity = "page-current-refreshed";
        mismatched.rects.push_back({0.1F, 0.2F, 0.8F, 0.25F});
        mismatched.rects.push_back({0.1F, 0.5F, 0.8F, 0.55F});
        mismatched.colors.push_back({0.3F, 0.2F, 0.1F, 0.4F});
        renderer.SetDynamicHighlights(std::move(mismatched));
        glmock::Reset();
        Check("mismatched colors draw safely", renderer.Draw(validPose));
        Check("mismatched colors upload 1 pair via glUniform4fv", CountName("glUniform4fv") == 2);
        bool sawBothMismatchedCount1 = true;
        int glUniform4fvSeen = 0;
        for (const glmock::Entry& entry : glmock::Log()) {
            if (std::strcmp(entry.name, "glUniform4fv") == 0) {
                ++glUniform4fvSeen;
                if (entry.b != 1) sawBothMismatchedCount1 = false;
            }
        }
        Check("mismatched colors pass clamped count 1 to both glUniform4fv calls",
            glUniform4fvSeen == 2 && sawBothMismatchedCount1);
        AssertFrameState("mismatched-highlight-colors");

        glmock::Reset();
        glmock::SetGlError(0);
        const GLint testLoc = 1;
        glUniform1f(testLoc, std::nanf(""));
        Check("gl_mock sets GL_INVALID_VALUE on non-finite uniform", glGetError() == 0x0501);
        Check("glGetError clears one-shot error after read per GLES 3.0", glGetError() == 0);
        glmock::Reset();

        // H-4165-7: drive real BookTurnRenderer through shader compile failure & LastUniformFloatValues check.
        glmock::SetForceShaderCompileFail(true);
        {
            BookTurnRenderer failRenderer;
            Check("BookTurnRenderer::Initialize fails when shader compilation fails",
                !failRenderer.Initialize((void*)0x5, 390, 780));
        }
        glmock::Reset();
        {
            BookTurnRenderer realRenderer;
            Check("BookTurnRenderer::Initialize succeeds after Reset",
                realRenderer.Initialize((void*)0x6, 390, 780));
            GLint pageSizeLoc = -1;
            for (const glmock::Entry& entry : glmock::Log()) {
                if (std::strcmp(entry.name, "glGetUniformLocation") == 0) {
                    pageSizeLoc = static_cast<GLint>(entry.b);
                    break;
                }
            }
            Check("BookTurnRenderer resolved bottom uPageSize uniform location", pageSizeLoc >= 0);
            Check("BookTurnRenderer::Upload CURRENT succeeds", realRenderer.Upload(MakePayload(TextureSlot::CURRENT, "u-current")));
            Check("BookTurnRenderer::Upload NEXT succeeds", realRenderer.Upload(MakePayload(TextureSlot::NEXT, "u-next")));
            glmock::Reset();
            Check("BookTurnRenderer::Draw succeeds for uniform inspection", realRenderer.Draw(validPose));
            const auto pageSizeVals = glmock::LastUniformFloatValues(pageSizeLoc);
            Check("LastUniformFloatValues captures real BookTurnRenderer uPageSize upload",
                pageSizeVals.size() == 2 && pageSizeVals[0] == 390.0F && pageSizeVals[1] == 780.0F);
            realRenderer.Shutdown();
        }
        glmock::Reset();
        {
            BookTurnRenderer paperRenderer;
            Check("paperRenderer initializes", paperRenderer.Initialize((void*)0x7, 390, 780));
            GLint paperFallbackLoc = -1;
            for (const glmock::Entry& entry : glmock::Log()) {
                if (std::strcmp(entry.name, "glGetUniformLocation") == 0) {
                    paperFallbackLoc = static_cast<GLint>(entry.b);
                }
            }
            Check("paperRenderer resolved sheet uPaperFallback uniform location", paperFallbackLoc >= 0);
            Check("paperRenderer CURRENT upload", paperRenderer.Upload(MakePayload(TextureSlot::CURRENT, "p-current")));
            Check("paperRenderer NEXT upload", paperRenderer.Upload(MakePayload(TextureSlot::NEXT, "p-next")));
            paperRenderer.SetThemePaper(0.95F, 0.92F, 0.88F);
            glmock::Reset();
            Check("paperRenderer draws with enabled fallback", paperRenderer.Draw(validPose));
            const auto enabledFallback = glmock::LastUniformFloatValues(paperFallbackLoc);
            Check("uPaperFallback == 1.0F when theme paper enabled",
                enabledFallback.size() == 1 && enabledFallback[0] == 1.0F);
            paperRenderer.SetThemePaper(std::nanf(""), 0.9F, 0.9F);
            glmock::Reset();
            Check("paperRenderer draws cleanly after NaN disables fallback", paperRenderer.Draw(validPose));
            const auto clearedFallback = glmock::LastUniformFloatValues(paperFallbackLoc);
            Check("uPaperFallback == 0.0F after NaN theme paper clears enabled fallback",
                clearedFallback.size() == 1 && clearedFallback[0] == 0.0F);
            AssertFrameState("nan-theme-paper-clears-enabled");
            paperRenderer.Shutdown();
        }
        glmock::Reset();
    }

    std::printf("%d checks, %d failures\n", g_checks, g_failures);
    return g_failures == 0 ? 0 : 1;
}
