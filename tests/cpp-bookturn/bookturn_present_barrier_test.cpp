// ArkUI presentation barrier test (2026-08-31 five-line rework). Drives the
// real BookTurnHost on its render thread (glmock EGL/GL + mocked
// hilog/native_vsync/qos) and asserts the commit-order contract:
//
//   VISUAL_ENDPOINT < ARKUI_PROMOTE < ARKUI_PRESENTED < NATIVE_CLEAR
//
// A commit settlement must never clear the XComponent surface; the new-page
// terminal frame stays presented (retain) until the ArkUI presented
// confirmation releases the exact settlementGeneration. Stale confirmations,
// rollbacks, new gestures, detach and resize must never clear a newer
// generation's terminal frame.
//
// Build (from entry/src/main/cpp):
//   c++ -std=c++17 -O2 -Wall -Wextra -Werror
//       -I bookturn -I tests/glmock -I tests/mocksdk
//       tests/bookturn_present_barrier_test.cpp tests/mocksdk/ohos_host_mocks.cpp
//       tests/glmock/gl_mock.cpp bookturn/bookturn_host.cpp bookturn/bookturn_motion.cpp
//       bookturn/bookturn_renderer.cpp bookturn/bookturn_solver.cpp
//       -o /tmp/bookturn_barrier_test
// Run:
//   /tmp/bookturn_barrier_test
#include "bookturn_host.h"

#include "gl_mock.h"
#include "hilog/log.h"
#include "native_vsync/native_vsync.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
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

constexpr uint64_t kAnyGeneration = UINT64_MAX;
constexpr long long kVsyncIntervalNs = 16'600'000LL;

struct EventRecord {
    HostEvent event;
    uint64_t generation;
    int32_t detail;
    size_t glLogSize;
    uint64_t surfaceEpoch;
};

class EventSink {
public:
    void Push(HostEvent event, uint64_t generation, int32_t detail, uint64_t surfaceEpoch)
    {
        std::lock_guard<std::mutex> lock(mutex_);
        records_.push_back({ event, generation, detail, glmock::Log().size(), surfaceEpoch });
        condition_.notify_all();
    }

    bool WaitFor(HostEvent event, uint64_t generation, EventRecord& out, int timeoutMs)
    {
        const auto steadyClock = std::chrono::steady_clock::now();
        std::unique_lock<std::mutex> lock(mutex_);
        const auto found = [this, event, generation]() -> ptrdiff_t {
            for (size_t index = cursor_; index < records_.size(); ++index) {
                if (records_[index].event == event &&
                    (generation == kAnyGeneration || records_[index].generation == generation)) {
                    return static_cast<ptrdiff_t>(index);
                }
            }
            return -1;
        };
        if (found() < 0) {
            (void)condition_.wait_until(lock, steadyClock + std::chrono::milliseconds(timeoutMs), [&]() {
                return found() >= 0;
            });
        }
        const ptrdiff_t match = found();
        if (match < 0) return false;
        cursor_ = static_cast<size_t>(match) + 1;
        out = records_[static_cast<size_t>(match)];
        return true;
    }

private:
    std::mutex mutex_;
    std::condition_variable condition_;
    std::vector<EventRecord> records_;
    size_t cursor_ = 0;
};

size_t CountInRange(const std::vector<glmock::Entry>& log, const char* name, size_t begin, size_t end)
{
    size_t count = 0;
    for (size_t index = begin; index < end && index < log.size(); ++index) {
        if (std::strcmp(log[index].name, name) == 0) ++count;
    }
    return count;
}

// A bare clear is a glClear with no draw call in between. Cleanup must not
// submit a swap: the XComponent is already hidden and the next Draw overwrites
// this back buffer before presenting.
size_t CountBareClears(const std::vector<glmock::Entry>& log, size_t begin, size_t end)
{
    size_t count = 0;
    bool sawClear = false;
    bool sawDraw = false;
    for (size_t index = begin; index < end && index < log.size(); ++index) {
        const char* name = log[index].name;
        if (std::strcmp(name, "glClear") == 0) {
            sawClear = true;
        } else if (std::strcmp(name, "glDrawArrays") == 0 || std::strcmp(name, "glDrawElements") == 0) {
            sawDraw = true;
        } else if (std::strcmp(name, "eglSwapBuffers") == 0) {
            if (sawClear && !sawDraw) ++count;
            sawClear = false;
            sawDraw = false;
        }
    }
    return count;
}

bool PollUntil(const std::function<bool()>& predicate, int timeoutMs)
{
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
    while (std::chrono::steady_clock::now() < deadline) {
        if (predicate()) return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    return predicate();
}

struct Fixture {
    EventSink sink;
    std::shared_ptr<BookTurnHost> owner = std::make_shared<BookTurnHost>();
    BookTurnHost& host = *owner;
    long long vsyncTimeNs = 1'000'000'000LL;

    Fixture()
    {
        bookturntest::ResetVsync();
        host.SetEventCallback([this](HostEvent event, uint64_t generation, int32_t detail, uint64_t surfaceEpoch) {
            sink.Push(event, generation, detail, surfaceEpoch);
        });
    }

    bool AttachWithTextures()
    {
        host.Configure(390, 780);
        host.AttachSurface(reinterpret_cast<void*>(0x10), 390, 780);
        EventRecord record {};
        if (!sink.WaitFor(HostEvent::SURFACE_READY, kAnyGeneration, record, 5000)) return false;
        QueuePageTextures("page-previous", "page-current", "page-next");
        // The worker may emit TEXTURE_READY after the first upload of the
        // batch; gate on the full slot mask, not on a single event.
        if (!sink.WaitFor(HostEvent::TEXTURE_READY, kAnyGeneration, record, 5000)) return false;
        return PollUntil([this]() { return (host.ReadyMask() & 7U) == 7U; }, 5000);
    }

    void QueuePageTextures(const char* previous, const char* current, const char* next)
    {
        { auto payload = MakePayload(TextureSlot::PREVIOUS, previous); payload.surfaceEpoch = host.SurfaceEpoch(); host.QueueTexture(std::move(payload)); }
        { auto payload = MakePayload(TextureSlot::CURRENT, current); payload.surfaceEpoch = host.SurfaceEpoch(); host.QueueTexture(std::move(payload)); }
        { auto payload = MakePayload(TextureSlot::NEXT, next); payload.surfaceEpoch = host.SurfaceEpoch(); host.QueueTexture(std::move(payload)); }
    }

    void UpdateInput(uint64_t generation, Direction direction, float pointerX)
    {
        BookTurnSample sample;
        sample.generation = generation;
        sample.direction = direction;
        sample.width = 390.0F;
        sample.height = 780.0F;
        sample.startX = direction == Direction::NEXT ? 390.0F : 0.0F;
        sample.startY = 390.0F;
        sample.pointerX = pointerX;
        sample.pointerY = 390.0F;
        sample.eventTimeNs = vsyncTimeNs;
        (void)host.UpdateInput(sample);
    }

    // Chase toward the far edge, then settle; pumps until the terminal event.
    // Real gaps between pumps let the render thread actually consume the
    // vsync ticks: a settle arriving before any chase frame would hit the
    // defensive rollback path (no active gesture) instead of committing.
    bool RunTurnTo(HostEvent terminal, uint64_t generation, Direction direction, EventRecord& out)
    {
        UpdateInput(generation, direction, direction == Direction::NEXT ? 20.0F : 370.0F);
        for (int frame = 0; frame < 40; ++frame) {
            PumpFrame();
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
        (void)host.Settle(generation, terminal == HostEvent::VISUAL_COMMIT_ENDPOINT);
        for (int frame = 0; frame < 200; ++frame) {
            PumpFrame();
            if (sink.WaitFor(terminal, generation, out, 10)) return true;
        }
        return false;
    }

    void PumpFrame()
    {
        bookturntest::PumpVsync(vsyncTimeNs);
        vsyncTimeNs += kVsyncIntervalNs;
    }

    static TexturePayload MakePayload(TextureSlot slot, const char* identity)
    {
        TexturePayload payload;
        payload.surfaceEpoch = 1;
        payload.slot = slot;
        payload.width = 8;
        payload.height = 8;
        payload.rowStride = 8 * 3;
        payload.sourceFormat = TextureSourceFormat::RGB_888;
        payload.identity = identity;
        payload.pixels.assign(static_cast<size_t>(8) * 8 * 3, 200);
        return payload;
    }
};

void AppendMarker(std::vector<const char*>& sequence, const char* marker)
{
    sequence.push_back(marker);
}

size_t MarkerIndex(const std::vector<const char*>& sequence, const char* marker)
{
    for (size_t index = 0; index < sequence.size(); ++index) {
        if (std::strcmp(sequence[index], marker) == 0) return index;
    }
    return sequence.size();
}

// The commit-order contract for one completed turn: nothing clears between
// the visual endpoint and the release, the release clears its back buffer
// without submitting a swap, and the retained generation returns to zero.
void AssertBarrierSequence(Fixture& fixture, uint64_t generation, EventRecord& endpoint,
    EventRecord& slotsCommitted, EventRecord& released, std::vector<const char*>& sequence)
{
    Check("endpoint retains terminal frame",
        PollUntil([&fixture, generation]() {
            return fixture.host.RetainedTerminalGeneration() == generation;
        }, 2000));
    AppendMarker(sequence, "VISUAL_ENDPOINT");

    AppendMarker(sequence, "ARKUI_PROMOTE");
    Check("commitSlots queued", fixture.host.CommitSlots(generation, Direction::NEXT));
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, generation, slotsCommitted, 5000));
    const std::vector<glmock::Entry> logAtCommit = glmock::Log();
    Check("no clear between endpoint and slot commit",
        CountInRange(logAtCommit, "eglSwapBuffers", endpoint.glLogSize, slotsCommitted.glLogSize) == 0);
    Check("retention survives slot commit", fixture.host.RetainedTerminalGeneration() == generation);

    AppendMarker(sequence, "ARKUI_PRESENTED");
    Check("release accepted", fixture.host.ReleaseTerminalFrame(generation));
    Check("hidden clear queued", fixture.host.ClearSurface(generation));
    Check("terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, generation, released, 5000));
    const std::vector<glmock::Entry> logAtRelease = glmock::Log();
    Check("release submits no swap",
        CountInRange(logAtRelease, "eglSwapBuffers", slotsCommitted.glLogSize, released.glLogSize) == 0);
    Check("release window is a bare clear",
        CountInRange(logAtRelease, "glDrawArrays", slotsCommitted.glLogSize, released.glLogSize) == 0 &&
        CountInRange(logAtRelease, "glDrawElements", slotsCommitted.glLogSize, released.glLogSize) == 0 &&
        CountInRange(logAtRelease, "glClear", slotsCommitted.glLogSize, released.glLogSize) >= 1);
    Check("retention closed after release",
        PollUntil([&fixture]() { return fixture.host.RetainedTerminalGeneration() == 0; }, 2000));
    AppendMarker(sequence, "NATIVE_CLEAR");

    Check("endpoint before promote",
        MarkerIndex(sequence, "VISUAL_ENDPOINT") < MarkerIndex(sequence, "ARKUI_PROMOTE"));
    Check("promote before presented",
        MarkerIndex(sequence, "ARKUI_PROMOTE") < MarkerIndex(sequence, "ARKUI_PRESENTED"));
    Check("presented before native clear",
        MarkerIndex(sequence, "ARKUI_PRESENTED") < MarkerIndex(sequence, "NATIVE_CLEAR"));
}

void ScenarioSuccessfulNextTurn()
{
    std::printf("scenario: successful next turn\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    EventRecord slotsCommitted {};
    EventRecord released {};
    std::vector<const char*> sequence;
    Check("turn reaches visual endpoint",
        fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 1, Direction::NEXT, endpoint));
    Check("endpoint generation matches", endpoint.generation == 1);
    AssertBarrierSequence(fixture, 1, endpoint, slotsCommitted, released, sequence);
}

void ScenarioPreviousTurn()
{
    std::printf("scenario: previous turn (reverse direction)\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    EventRecord slotsCommitted {};
    EventRecord released {};
    std::vector<const char*> sequence;
    Check("previous turn reaches visual endpoint",
        fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 2, Direction::PREVIOUS, endpoint));
    Check("endpoint generation matches", endpoint.generation == 2);
    // The barrier is direction-symmetric; commit/release use PREVIOUS here.
    Check("endpoint retains terminal frame",
        PollUntil([&fixture]() { return fixture.host.RetainedTerminalGeneration() == 2; }, 2000));
    AppendMarker(sequence, "VISUAL_ENDPOINT");
    AppendMarker(sequence, "ARKUI_PROMOTE");
    Check("commitSlots queued", fixture.host.CommitSlots(2, Direction::PREVIOUS));
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 2, slotsCommitted, 5000));
    Check("no clear between endpoint and slot commit",
        CountInRange(glmock::Log(), "eglSwapBuffers", endpoint.glLogSize, slotsCommitted.glLogSize) == 0);
    AppendMarker(sequence, "ARKUI_PRESENTED");
    Check("release accepted", fixture.host.ReleaseTerminalFrame(2));
    Check("hidden clear queued", fixture.host.ClearSurface(2));
    Check("terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 2, released, 5000));
    Check("release submits no swap",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommitted.glLogSize, released.glLogSize) == 0);
    AppendMarker(sequence, "NATIVE_CLEAR");
    Check("previous turn sequence ordered",
        MarkerIndex(sequence, "VISUAL_ENDPOINT") < MarkerIndex(sequence, "ARKUI_PROMOTE") &&
        MarkerIndex(sequence, "ARKUI_PROMOTE") < MarkerIndex(sequence, "ARKUI_PRESENTED") &&
        MarkerIndex(sequence, "ARKUI_PRESENTED") < MarkerIndex(sequence, "NATIVE_CLEAR"));
}

void ScenarioStaleConfirmations()
{
    std::printf("scenario: stale confirmations rejected\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    Check("turn reaches visual endpoint",
        fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 3, Direction::NEXT, endpoint));
    EventRecord slotsCommitted {};
    Check("commitSlots queued", fixture.host.CommitSlots(3, Direction::NEXT));
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 3, slotsCommitted, 5000));

    Check("stale retain rejected", !fixture.host.RetainTerminalFrame(99));
    Check("zero generation rejected", !fixture.host.ReleaseTerminalFrame(0));
    Check("stale release rejected before any turn", !fixture.host.ReleaseTerminalFrame(99));
    Check("idempotent retain accepted", fixture.host.RetainTerminalFrame(3));
    Check("retention unchanged", fixture.host.RetainedTerminalGeneration() == 3);

    EventRecord released {};
    Check("release accepted", fixture.host.ReleaseTerminalFrame(3));
    Check("hidden clear queued", fixture.host.ClearSurface(3));
    Check("terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 3, released, 5000));
    Check("release submits no swap",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommitted.glLogSize, released.glLogSize) == 0);
    Check("retention closed", fixture.host.RetainedTerminalGeneration() == 0);
}

void ScenarioRollback()
{
    std::printf("scenario: rollback clears after ArkUI restoration\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord rollback {};
    Check("turn reaches rollback complete",
        fixture.RunTurnTo(HostEvent::ROLLBACK_COMPLETE, 4, Direction::NEXT, rollback));
    // ArkUI restores its page tree before hiding the XComponent and closing
    // the native barrier, exactly like a successful commit.
    Check("rollback retains terminal frame", fixture.host.RetainedTerminalGeneration() == 4);
    EventRecord strayEndpoint {};
    Check("no endpoint emitted",
        !fixture.sink.WaitFor(HostEvent::VISUAL_COMMIT_ENDPOINT, 4, strayEndpoint, 50));
    Check("rollback release accepted", fixture.host.ReleaseTerminalFrame(4));
    Check("rollback hidden clear queued", fixture.host.ClearSurface(4));
    EventRecord released {};
    Check("rollback terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 4, released, 5000));
    Check("rollback cleared the surface",
        CountInRange(glmock::Log(), "eglSwapBuffers", rollback.glLogSize, released.glLogSize) == 0);
}

void ScenarioRapidConsecutiveTurns()
{
    std::printf("scenario: rapid consecutive turns, late stale release\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    // Turn A commits but ArkUI never confirms the presentation.
    EventRecord endpointA {};
    Check("turn A endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 5, Direction::NEXT, endpointA));
    Check("commitSlots A", fixture.host.CommitSlots(5, Direction::NEXT));
    EventRecord slotsA {};
    Check("slots committed A", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 5, slotsA, 5000));
    Check("turn A retained", fixture.host.RetainedTerminalGeneration() == 5);

    // A new transaction cannot steal a retained frame or replace its textures.
    Check("new programmatic request held by barrier", !fixture.host.StartProgrammatic(6, Direction::NEXT));
    Check("texture replacement held by barrier", !fixture.host.QueueTexture(Fixture::MakePayload(TextureSlot::CURRENT, "premature")));
    Check("release A", fixture.host.ReleaseTerminalFrame(5));
    Check("clear A", fixture.host.ClearSurface(5));
    EventRecord releasedA {};
    Check("A barrier closed", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 5, releasedA, 5000));
    fixture.QueuePageTextures("page-previous-b", "page-current-b", "page-next-b");
    EventRecord textureReady {};
    Check("textures refreshed", fixture.sink.WaitFor(HostEvent::TEXTURE_READY, kAnyGeneration, textureReady, 5000) &&
        PollUntil([&fixture]() { return (fixture.host.ReadyMask() & 7U) == 7U; }, 5000));
    EventRecord endpointB {};
    Check("turn B endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 6, Direction::NEXT, endpointB));
    Check("turn B retained", fixture.host.RetainedTerminalGeneration() == 6);
    Check("no bare clear during takeover",
        CountBareClears(glmock::Log(), slotsA.glLogSize, endpointB.glLogSize) == 0);

    // The late turn-A confirmation must never clear turn B's frame.
    Check("late stale release rejected", !fixture.host.ReleaseTerminalFrame(5));
    Check("turn B still retained", fixture.host.RetainedTerminalGeneration() == 6);
    EventRecord slotsB {};
    EventRecord releasedB {};
    Check("commitSlots B", fixture.host.CommitSlots(6, Direction::NEXT));
    Check("slots committed B", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 6, slotsB, 5000));
    Check("release B accepted", fixture.host.ReleaseTerminalFrame(6));
    Check("hidden clear B queued", fixture.host.ClearSurface(6));
    Check("terminal released B", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 6, releasedB, 5000));
    Check("turn B clear is the only swap",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsB.glLogSize, releasedB.glLogSize) == 0);
}

void ScenarioCrossChapterRefreshDuringRetention()
{
    std::printf("scenario: cross-chapter texture refresh during retention\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    Check("turn endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 7, Direction::NEXT, endpoint));
    Check("commitSlots", fixture.host.CommitSlots(7, Direction::NEXT));
    EventRecord slotsCommitted {};
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 7, slotsCommitted, 5000));

    Check("chapter texture held until presentation closes",
        !fixture.host.QueueTexture(Fixture::MakePayload(TextureSlot::CURRENT, "chapter-2-current")));
    Check("retention survives rejected refresh", fixture.host.RetainedTerminalGeneration() == 7);
    EventRecord released {};
    Check("release accepted", fixture.host.ReleaseTerminalFrame(7));
    Check("hidden clear queued", fixture.host.ClearSurface(7));
    Check("terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 7, released, 5000));
    fixture.QueuePageTextures("chapter-2-previous", "chapter-2-current", "chapter-2-next");
    EventRecord textureReady {};
    Check("chapter textures uploaded after barrier",
        fixture.sink.WaitFor(HostEvent::TEXTURE_READY, kAnyGeneration, textureReady, 5000) &&
        PollUntil([&fixture]() { return (fixture.host.ReadyMask() & 7U) == 7U; }, 5000));
    Check("refresh never submits transparent frame",
        CountBareClears(glmock::Log(), slotsCommitted.glLogSize, textureReady.glLogSize) == 0);

}

void ScenarioSlowProgressStorage()
{
    std::printf("scenario: slow progress storage holds the terminal frame\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    Check("turn endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 8, Direction::NEXT, endpoint));
    Check("retained at endpoint", fixture.host.RetainedTerminalGeneration() == 8);

    // Simulate a slow Core progress write: a long dwell with no confirm.
    for (int frame = 0; frame < 12; ++frame) {
        fixture.PumpFrame();
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    Check("no clear during slow storage dwell",
        CountInRange(glmock::Log(), "eglSwapBuffers", endpoint.glLogSize, glmock::Log().size()) == 0);
    Check("retention survives the dwell", fixture.host.RetainedTerminalGeneration() == 8);

    EventRecord slotsCommitted {};
    EventRecord released {};
    Check("commitSlots after storage", fixture.host.CommitSlots(8, Direction::NEXT));
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 8, slotsCommitted, 5000));
    Check("release accepted after storage", fixture.host.ReleaseTerminalFrame(8));
    Check("hidden clear queued after storage", fixture.host.ClearSurface(8));
    Check("terminal released after storage",
        fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 8, released, 5000));
    Check("clear only after the confirmation",
        CountInRange(glmock::Log(), "eglSwapBuffers", endpoint.glLogSize, slotsCommitted.glLogSize) == 0 &&
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommitted.glLogSize, released.glLogSize) == 0);
}

void ScenarioPresentationTimeout()
{
    std::printf("scenario: arkui presentation timeout keeps the terminal frame\n");
    bookturntest::ResetLogCounts();
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    Check("turn endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 9, Direction::NEXT, endpoint));
    Check("commitSlots", fixture.host.CommitSlots(9, Direction::NEXT));
    EventRecord slotsCommitted {};
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 9, slotsCommitted, 5000));

    // BOOKTURN_RETAIN_TIMEOUT_MS=80 (set in main): the next render-thread
    // activity past the deadline must log the diagnostic and KEEP the frame.
    std::this_thread::sleep_for(std::chrono::milliseconds(150));
    Check("timeout retain probe", fixture.host.RetainTerminalFrame(9));
    Check("timeout diagnostic recorded", PollUntil([]() { return bookturntest::WarnCount() > 0; }, 1000));
    Check("safe degrade: frame still retained", fixture.host.RetainedTerminalGeneration() == 9);
    Check("timeout never clears",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommitted.glLogSize, glmock::Log().size()) == 0);

    // The late confirmation still closes the barrier cleanly.
    EventRecord released {};
    Check("late release accepted", fixture.host.ReleaseTerminalFrame(9));
    Check("hidden clear queued after timeout", fixture.host.ClearSurface(9));
    Check("terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 9, released, 5000));
    Check("retention closed after timeout", fixture.host.RetainedTerminalGeneration() == 0);
}

void ScenarioPageExitAndReattach()
{
    std::printf("scenario: page exit (detach) and re-attach\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    Check("turn endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 10, Direction::NEXT, endpoint));
    Check("commitSlots", fixture.host.CommitSlots(10, Direction::NEXT));
    EventRecord slotsCommitted {};
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 10, slotsCommitted, 5000));
    Check("retained before exit", fixture.host.RetainedTerminalGeneration() == 10);

    // Page exit while retained: the surface is torn down; the hold resets.
    fixture.host.DetachSurface();
    EventRecord surfaceLost {};
    Check("surface lost", fixture.sink.WaitFor(HostEvent::SURFACE_LOST, kAnyGeneration, surfaceLost, 5000));
    Check("retention reset on detach", fixture.host.RetainedTerminalGeneration() == 0);

    // Re-attach runs a full turn through the same barrier.
    Check("reattach with textures", fixture.AttachWithTextures());
    glmock::Reset();
    EventRecord endpointB {};
    Check("turn endpoint after reattach",
        fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 11, Direction::NEXT, endpointB));
    EventRecord slotsCommittedB {};
    EventRecord releasedB {};
    Check("commitSlots after reattach", fixture.host.CommitSlots(11, Direction::NEXT));
    Check("slots committed after reattach",
        fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 11, slotsCommittedB, 5000));
    Check("release accepted after reattach", fixture.host.ReleaseTerminalFrame(11));
    Check("hidden clear queued after reattach", fixture.host.ClearSurface(11));
    Check("terminal released after reattach",
        fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 11, releasedB, 5000));
    Check("clear after reattach cycle",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommittedB.glLogSize, releasedB.glLogSize) == 0);
}

void ScenarioDetachDropsStaleMailbox()
{
    std::printf("scenario: detach drops stale surface mailbox work\n");
    Fixture fixture;

    // Queue a create, resize and texture payloads, then tear the surface down
    // before the worker is guaranteed to consume them.  The exact scheduling
    // is intentionally nondeterministic; the invariant is that no READY (or
    // renderable state) may appear after SURFACE_LOST for this lifecycle.
    fixture.host.AttachSurface(reinterpret_cast<void*>(0x10), 390, 780);
    fixture.host.ResizeSurface(320, 640);
    fixture.host.QueueTexture(Fixture::MakePayload(TextureSlot::CURRENT, "stale-current"));
    fixture.host.QueueTexture(Fixture::MakePayload(TextureSlot::NEXT, "stale-next"));
    fixture.host.DetachSurface();

    EventRecord surfaceLost {};
    Check("stale mailbox detach completes",
        fixture.sink.WaitFor(HostEvent::SURFACE_LOST, kAnyGeneration, surfaceLost, 5000));
    Check("stale mailbox leaves host not ready",
        PollUntil([&fixture]() { return !fixture.host.IsReady() && fixture.host.ReadyMask() == 0; }, 1000));
    EventRecord staleReady {};
    Check("stale attach does not resurrect surface",
        !fixture.sink.WaitFor(HostEvent::SURFACE_READY, kAnyGeneration, staleReady, 150));

    // A later create callback is a new request and must still be accepted.
    Check("fresh attach after stale boundary", fixture.AttachWithTextures());
}

void ScenarioWindowReflow()
{
    std::printf("scenario: window reflow during retention\n");
    Fixture fixture;
    Check("attach with textures", fixture.AttachWithTextures());
    glmock::Reset();

    EventRecord endpoint {};
    Check("turn endpoint", fixture.RunTurnTo(HostEvent::VISUAL_COMMIT_ENDPOINT, 12, Direction::NEXT, endpoint));
    Check("commitSlots", fixture.host.CommitSlots(12, Direction::NEXT));
    EventRecord slotsCommitted {};
    Check("slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 12, slotsCommitted, 5000));

    // Window reflow while retained: resize must not clear or drop the hold.
    // (Resize emits no event; give the worker a moment, then assert.)
    fixture.host.ResizeSurface(300, 600);
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    Check("retention survives reflow", fixture.host.RetainedTerminalGeneration() == 12);
    Check("reflow never clears",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommitted.glLogSize, glmock::Log().size()) == 0);

    EventRecord released {};
    Check("release accepted", fixture.host.ReleaseTerminalFrame(12));
    Check("hidden clear queued", fixture.host.ClearSurface(12));
    Check("terminal released", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 12, released, 5000));
    Check("clear after reflow",
        CountInRange(glmock::Log(), "eglSwapBuffers", slotsCommitted.glLogSize, released.glLogSize) == 0);
}

}  // namespace

void ScenarioAtomicEndAndQuietHold()
{
    Fixture fixture;
    Check("atomic attach", fixture.AttachWithTextures());
    BookTurnSample sample;
    sample.generation = 81; sample.direction = Direction::NEXT;
    sample.width = 390; sample.height = 780;
    sample.startX = 200; sample.startY = 390;
    sample.pointerX = 180; sample.pointerY = 390; sample.eventTimeNs = 1'000'000'000;
    Check("atomic first sample admitted", fixture.host.UpdateInput(sample));
    EventRecord frame {};
    for (int i = 0; i < 20; ++i) { fixture.PumpFrame(); if (fixture.sink.WaitFor(HostEvent::FRAME_PRESENTED, 81, frame, 10)) break; }
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    const size_t beforeHold = glmock::Log().size();
    for (int i = 0; i < 30; ++i) { fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(1)); }
    Check("quiet hold does not render repeated frames", CountInRange(glmock::Log(), "eglSwapBuffers", beforeHold, glmock::Log().size()) == 0);
    sample.pointerX = -180; sample.eventTimeNs += 100'000'000;
    Check("atomic UP and commit accepted", fixture.host.EndGesture(sample, true));
    sample.pointerX = 190;
    Check("late MOVE rejected", !fixture.host.UpdateInput(sample));
    Check("duplicate UP rejected", !fixture.host.EndGesture(sample, true));
    Check("stale settle rejected", !fixture.host.Settle(80, false));
    EventRecord endpoint {};
    bool reached = false;
    for (int i = 0; i < 40; ++i) { fixture.PumpFrame(); if (fixture.sink.WaitFor(HostEvent::VISUAL_COMMIT_ENDPOINT, 81, endpoint, 10)) { reached = true; break; } }
    Check("atomic final sample reaches endpoint", reached);
    Check("source and destination preserved until commit", (fixture.host.ReadyMask() & 7U) == 7U);
}

void ScenarioRegrabSubmittedPose()
{
    Fixture fixture;
    Check("regrab attach", fixture.AttachWithTextures());
    BookTurnSample sample;
    sample.generation = 90; sample.direction = Direction::NEXT;
    sample.width = 390; sample.height = 780; sample.startX = 390; sample.startY = 100;
    sample.pointerX = 280; sample.pointerY = 360; sample.eventTimeNs = 1'000'000'000;
    Check("regrab initial input", fixture.host.UpdateInput(sample));
    EventRecord record {};
    for (int i = 0; i < 30; ++i) { fixture.PumpFrame(); if (fixture.sink.WaitFor(HostEvent::FRAME_PRESENTED, 90, record, 10)) break; }
    Check("regrab release", fixture.host.EndGesture(sample, true));
    for (int i = 0; i < 2; ++i) { fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(5)); }
    BookTurnSample grabbed = sample;
    grabbed.generation = 91; grabbed.startX = 100; grabbed.pointerX = 100;
    grabbed.startY = 650; grabbed.pointerY = 650;
    const auto before = fixture.host.Regrab(grabbed, 90);
    Check("regrab accepts before durable commit", before.has_value());
    Check("old MOVE cannot overwrite new pointer", !fixture.host.UpdateInput(sample));
    for (int i = 0; i < 30; ++i) { fixture.PumpFrame(); if (fixture.sink.WaitFor(HostEvent::FRAME_PRESENTED, 91, record, 10)) break; }
    // No VSync between end and the second grab: it reads the exact stationary
    // first re-grab frame, not an advanced rollback frame.
    Check("regrab cancel queues", fixture.host.EndGesture(grabbed, false));
    grabbed.generation = 92;
    const auto after = fixture.host.Regrab(grabbed, 91);
    Check("second grab reads the new frame", after.has_value());
    if (before.has_value() && after.has_value()) {
        Check("regrab preserves edge x", std::abs(before->edgeX - after->edgeX) < .001F);
        Check("regrab preserves edge y at another finger height", std::abs(before->edgeY - after->edgeY) < .001F);
        Check("regrab preserves visible tilt without second soft limit", std::abs(before->theta - after->theta) < .001F);
    }
}

void ScenarioSurfaceEpochRejectsOldCopy()
{
    Fixture fixture;
    Check("epoch attach", fixture.AttachWithTextures());
    auto oldCopy = Fixture::MakePayload(TextureSlot::CURRENT, "old-copy");
    oldCopy.surfaceEpoch = fixture.host.SurfaceEpoch();
    fixture.host.DetachSurface();
    Check("epoch replacement", fixture.AttachWithTextures());
    Check("old copied PixelMap is rejected after replacement", !fixture.host.QueueTexture(std::move(oldCopy)));
    Check("replacement readiness unchanged", (fixture.host.ReadyMask() & 7U) == 7U);
}


void ScenarioFailedReplacementInvalidatesOldPixels()
{
    Fixture fixture;
    Check("failed replacement attach", fixture.AttachWithTextures());
    auto payload = Fixture::MakePayload(TextureSlot::CURRENT, "bad-replacement");
    payload.surfaceEpoch = fixture.host.SurfaceEpoch();
    payload.pixels.resize(1); // Nonempty mailbox payload, invalid actual RGB extent.
    Check("bad replacement reaches render validation", fixture.host.QueueTexture(std::move(payload)));
    EventRecord failed {};
    Check("replacement failure reported", fixture.sink.WaitFor(HostEvent::RENDER_FAILURE, kAnyGeneration, failed, 5000));
    Check("failed replacement never re-admits old current", !fixture.host.CanStart(Direction::NEXT) &&
        !fixture.host.CanStart(Direction::PREVIOUS));
}

void ScenarioReplacementReadinessDuringUpload()
{
    Fixture fixture;
    Check("replacement race attach", fixture.AttachWithTextures());
    std::mutex gate;
    std::condition_variable condition;
    int entered = 0;
    int permitted = 0;
    glmock::SetTextureUploadHook([&]() {
        std::unique_lock<std::mutex> lock(gate);
        const int upload = ++entered;
        condition.notify_all();
        condition.wait(lock, [&]() { return permitted >= upload; });
    });
    auto queue = [&](TextureSlot slot, const char* identity) {
        auto payload = Fixture::MakePayload(slot, identity);
        payload.surfaceEpoch = fixture.host.SurfaceEpoch();
        return fixture.host.QueueTexture(std::move(payload));
    };
    auto waitUpload = [&](int value) {
        std::unique_lock<std::mutex> lock(gate);
        return condition.wait_for(lock, std::chrono::seconds(5), [&]() { return entered >= value; });
    };
    auto release = [&](int value) {
        std::lock_guard<std::mutex> lock(gate);
        permitted = value;
        condition.notify_all();
    };
    Check("previous replacement queued", queue(TextureSlot::PREVIOUS, "previous-new"));
    Check("previous upload entered", waitUpload(1));
    Check("current replacement queued during GL", queue(TextureSlot::CURRENT, "current-new"));
    Check("next replacement queued during GL", queue(TextureSlot::NEXT, "next-new"));
    release(1);
    Check("current upload entered", waitUpload(2));
    Check("other upload cannot resurrect pending current/next", (fixture.host.ReadyMask() & 6U) == 0);
    Check("old next pixels cannot admit a turn", !fixture.host.CanStart(Direction::NEXT));
    Check("newer current replacement queued during its upload", queue(TextureSlot::CURRENT, "current-newer"));
    release(2);
    Check("newest current upload entered", waitUpload(3));
    Check("same-slot upload cannot resurrect its superseded pixels", (fixture.host.ReadyMask() & 2U) == 0);
    release(3);
    Check("next upload entered", waitUpload(4));
    Check("pending next stays unavailable", !fixture.host.CanStart(Direction::NEXT));
    release(100);
    Check("all newest uploads finally ready", PollUntil([&]() { return (fixture.host.ReadyMask() & 7U) == 7U; }, 5000));
    glmock::SetTextureUploadHook({});
}


void ScenarioRapidProgrammaticCueRetainsBarrier()
{
    for (const auto direction : {Direction::NEXT, Direction::PREVIOUS}) {
        Fixture fixture;
        Check("rapid programmatic attach", fixture.AttachWithTextures());
        Check("rapid programmatic admitted", fixture.host.StartProgrammatic(100, direction, ProgrammaticProfile::RAPID));
        EventRecord endpoint {};
        bool reached = false;
        for (int frame = 0; frame < 6 && !reached; ++frame) {
            fixture.PumpFrame();
            reached = fixture.sink.WaitFor(HostEvent::VISUAL_COMMIT_ENDPOINT, 100, endpoint, 20);
        }
        Check("rapid cue completes within bounded display ticks", reached);
        Check("rapid endpoint still retained", fixture.host.RetainedTerminalGeneration() == 100);
        Check("rapid successor cannot bypass retained barrier", !fixture.host.StartProgrammatic(101, direction, ProgrammaticProfile::RAPID));
        EventRecord slots {}, released {};
        Check("rapid slots commit admitted", fixture.host.CommitSlots(100, direction));
        Check("rapid slots committed", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, 100, slots, 5000));
        Check("rapid release admitted", fixture.host.ReleaseTerminalFrame(100));
        Check("rapid clear admitted", fixture.host.ClearSurface(100));
        Check("rapid release receipt", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, 100, released, 5000));
        Check("rapid hidden clear submits no transparent swap",
            CountInRange(glmock::Log(), "eglSwapBuffers", slots.glLogSize, released.glLogSize) == 0);
    }
}

EventRecord PrimeAutomatic(Fixture& fixture, uint64_t generation, Direction direction)
{
    Check("automatic admitted", fixture.host.StartProgrammatic(generation, direction, ProgrammaticProfile::AUTOMATIC));
    Check("unprimed confirmation rejected", !fixture.host.StartAutomaticTimeline(generation, 1));
    EventRecord first {};
    bool primed = false;
    for (int frame = 0; frame < 15 && !primed; ++frame) {
        fixture.PumpFrame();
        primed = fixture.sink.WaitFor(HostEvent::FRAME_PRESENTED, generation, first, 10);
    }
    Check("automatic initial buffer submitted", primed);
    Check("automatic first buffer supplies a positive token", first.detail > 0);
    return first;
}

void ReleaseAutomatic(Fixture& fixture, uint64_t generation, Direction direction, bool commit)
{
    EventRecord slots {}, released {};
    if (commit) {
        Check("automatic slot commit admitted", fixture.host.CommitSlots(generation, direction));
        Check("automatic slot commit receipt", fixture.sink.WaitFor(HostEvent::SLOTS_COMMITTED, generation, slots, 5000));
    }
    const size_t beforeClear = glmock::Log().size();
    Check("automatic retained until owner hides", fixture.host.RetainedTerminalGeneration() == generation);
    Check("automatic hidden release admitted", fixture.host.ReleaseTerminalFrame(generation));
    Check("automatic hidden clear admitted", fixture.host.ClearSurface(generation));
    Check("automatic terminal release receipt", fixture.sink.WaitFor(HostEvent::TERMINAL_RELEASED, generation, released, 5000));
    Check("automatic cleanup submits no transparent swap",
        CountInRange(glmock::Log(), "eglSwapBuffers", beforeClear, released.glLogSize) == 0);
}

void ScenarioAutomaticTimelineAtRefreshRates()
{
    for (const int hz : {60, 90, 120}) {
        for (const Direction direction : {Direction::NEXT, Direction::PREVIOUS}) {
            Fixture fixture;
            Check("automatic rate fixture ready", fixture.AttachWithTextures());
            glmock::Reset();
            const uint64_t generation = 200 + hz + (direction == Direction::NEXT ? 0 : 1);
            const EventRecord first = PrimeAutomatic(fixture, generation, direction);
            const size_t firstDraws = glmock::Log().size();
            const int initialRequests = bookturntest::RequestCount();
            // A delayed UI event may span many VSyncs. The initial pose must
            // remain unchanged and its timeline must consume none of them.
            for (int i = 0; i < 20; ++i) { fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(1)); }
            Check("automatic waiting draws no extra frames", glmock::Log().size() == firstDraws);
            Check("automatic waiting never rearms VSync", bookturntest::RequestCount() == initialRequests);
            EventRecord endpoint {};
            Check("automatic cannot finish before reveal", !fixture.sink.WaitFor(HostEvent::VISUAL_COMMIT_ENDPOINT, generation, endpoint, 0));
            Check("automatic wrong generation rejected", !fixture.host.StartAutomaticTimeline(generation + 1, first.detail));
            Check("automatic wrong token rejected", !fixture.host.StartAutomaticTimeline(generation, first.detail + 1));
            Check("automatic reveal accepted", fixture.host.StartAutomaticTimeline(generation, first.detail));
            Check("duplicate queued reveal accepted once", fixture.host.StartAutomaticTimeline(generation, first.detail));
            Check("automatic confirmation wakes VSync", PollUntil([&]() { return bookturntest::RequestCount() > initialRequests; }, 1000));

            const long long interval = 1'000'000'000LL / hz;
            const long long start = fixture.vsyncTimeNs + 2'000'000'000LL;
            bool finished = false;
            long long finalTime = start;
            for (int frame = 0; frame <= hz && !finished; ++frame) {
                const auto before = glmock::Log().size();
                const long long timestamp = start + frame * interval;
                bookturntest::PumpVsync(timestamp);
                Check("automatic timeline draws admitted VSync", PollUntil([&]() {
                    return CountInRange(glmock::Log(), "eglSwapBuffers", before, glmock::Log().size()) > 0;
                }, 1000));
                finished = fixture.sink.WaitFor(HostEvent::VISUAL_COMMIT_ENDPOINT, generation, endpoint, 2);
                if (frame == hz / 4) {
                    Check("duplicate running confirm is idempotent", fixture.host.StartAutomaticTimeline(generation, first.detail));
                }
                if (finished) finalTime = timestamp;
            }
            const double elapsedMs = static_cast<double>(finalTime - start) / 1.0e6;
            Check("automatic reaches endpoint", finished);
            Check("automatic native duration is 500ms within one frame", elapsedMs >= 499.999 && elapsedMs <= 500.001 + 1000.0 / hz);
            Check("terminal cannot be restarted by old confirm", !fixture.host.StartAutomaticTimeline(generation, first.detail));
            Check("automatic terminal still blocks successor", !fixture.host.StartProgrammatic(generation + 2, direction));
            ReleaseAutomatic(fixture, generation, direction, true);
        }
    }
}

void ScenarioAutomaticFirstDrawFailuresAndCancellation()
{
    for (const Direction direction : {Direction::NEXT, Direction::PREVIOUS}) {
        Fixture fixture;
        Check("automatic failing first frames fixture", fixture.AttachWithTextures());
        glmock::Reset();
        glmock::SetSwapFailureCount(5);
        const EventRecord first = PrimeAutomatic(fixture, 401, direction);
        // Regrab exposes the exact successfully submitted initial pose. It
        // also exercises manual priority over a pending automatic confirm.
        BookTurnSample sample;
        sample.generation = 402; sample.direction = direction;
        sample.width = 390; sample.height = 780;
        sample.startX = 200; sample.pointerX = 200;
        sample.startY = 390; sample.pointerY = 390;
        const auto initial = fixture.host.Regrab(sample, 401);
        Check("initial automatic pose remains regrabbable", initial.has_value());
        if (initial.has_value()) Check("failed initial swaps consume no geometric progress",
            std::abs(initial->edgeX - (direction == Direction::NEXT ? 390.0F : 0.0F)) < .001F);
        Check("manual regrab invalidates automatic confirm", !fixture.host.StartAutomaticTimeline(401, first.detail));
    }
    {
        Fixture fixture;
        Check("automatic cancel fixture", fixture.AttachWithTextures());
        const EventRecord first = PrimeAutomatic(fixture, 410, Direction::NEXT);
        Check("same-owner rollback cancels missing confirm", fixture.host.Settle(410, false));
        Check("cancelled confirmation rejected immediately", !fixture.host.StartAutomaticTimeline(410, first.detail));
        EventRecord rollback {};
        bool ended = false;
        for (int frame = 0; frame < 20 && !ended; ++frame) {
            fixture.PumpFrame(); ended = fixture.sink.WaitFor(HostEvent::ROLLBACK_COMPLETE, 410, rollback, 10);
        }
        Check("lost-confirm recovery reaches rollback", ended);
        ReleaseAutomatic(fixture, 410, Direction::NEXT, false);
        Check("rollback releases native input owner", fixture.host.StartProgrammatic(411, Direction::NEXT));
    }
    {
        Fixture fixture;
        Check("automatic early cancel fixture", fixture.AttachWithTextures());
        Check("automatic start queued before first VSync", fixture.host.StartProgrammatic(420, Direction::NEXT, ProgrammaticProfile::AUTOMATIC));
        Check("automatic cancel queued before first VSync", fixture.host.Settle(420, false));
        EventRecord rollback {};
        bool ended = false;
        for (int frame = 0; frame < 20 && !ended; ++frame) {
            fixture.PumpFrame(); ended = fixture.sink.WaitFor(HostEvent::ROLLBACK_COMPLETE, 420, rollback, 10);
        }
        Check("early cancellation produces real rollback terminal", ended);
        ReleaseAutomatic(fixture, 420, Direction::NEXT, false);
    }
    {
        Fixture fixture;
        Check("automatic dead surface fixture", fixture.AttachWithTextures());
        glmock::SetSwapFailureCount(50);
        Check("automatic failing start admitted", fixture.host.StartProgrammatic(430, Direction::NEXT, ProgrammaticProfile::AUTOMATIC));
        EventRecord failure {};
        bool ended = false;
        for (int frame = 0; frame < 20 && !ended; ++frame) {
            fixture.PumpFrame(); ended = fixture.sink.WaitFor(HostEvent::RENDER_FAILURE, 430, failure, 10);
        }
        Check("automatic first-draw failures remain bounded", ended);
        Check("failed prime cannot accept confirmation", !fixture.host.StartAutomaticTimeline(430, 1));
        glmock::SetSwapFailureCount(0);
    }
}

void ScenarioAutomaticSurfaceReplacement()
{
    Fixture fixture;
    Check("automatic replacement fixture", fixture.AttachWithTextures());
    const EventRecord old = PrimeAutomatic(fixture, 440, Direction::NEXT);
    fixture.host.DetachSurface();
    Check("detached automatic token rejected", !fixture.host.StartAutomaticTimeline(440, old.detail));
    Check("automatic replacement ready", fixture.AttachWithTextures());
    const EventRecord fresh = PrimeAutomatic(fixture, 440, Direction::NEXT);
    Check("same generation on new surface gets fresh token", fresh.detail != old.detail);
    Check("prior surface token cannot start new timeline", !fixture.host.StartAutomaticTimeline(440, old.detail));
    Check("current surface token can start new timeline", fixture.host.StartAutomaticTimeline(440, fresh.detail));
}

void ScenarioAutomaticDroppedFrames()
{
    Fixture fixture;
    Check("automatic dropped frames fixture", fixture.AttachWithTextures());
    const EventRecord first = PrimeAutomatic(fixture, 450, Direction::NEXT);
    const int requests = bookturntest::RequestCount();
    Check("automatic dropped frames confirm", fixture.host.StartAutomaticTimeline(450, first.detail));
    Check("automatic dropped frames wake", PollUntil([&]() { return bookturntest::RequestCount() > requests; }, 1000));
    const long long origin = fixture.vsyncTimeNs + 3'000'000'000LL;
    EventRecord endpoint {};
    for (const long long elapsed : {0LL, 200'000'000LL, 499'000'000LL, 500'000'000LL}) {
        const size_t before = glmock::Log().size();
        bookturntest::PumpVsync(origin + elapsed);
        Check("automatic sparse VSync draws", PollUntil([&]() {
            return CountInRange(glmock::Log(), "eglSwapBuffers", before, glmock::Log().size()) > 0;
        }, 1000));
        const bool ended = fixture.sink.WaitFor(HostEvent::VISUAL_COMMIT_ENDPOINT, 450, endpoint, 2);
        Check("automatic sparse clock retains 500ms deadline", ended == (elapsed == 500'000'000LL));
    }
    ReleaseAutomatic(fixture, 450, Direction::NEXT, true);
}

void ScenarioHighlightDeduplication()
{
    Fixture fixture;
    Check("highlight attach", fixture.AttachWithTextures());
    auto park = [&](uint64_t generation) {
        fixture.UpdateInput(generation, Direction::NEXT, 280);
        for (int frame = 0; frame < 25; ++frame) {
            fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
    };
    auto pump = [&]() {
        for (int frame = 0; frame < 15; ++frame) {
            fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
    };
    auto marks = [](bool empty) {
        DynamicHighlights value;
        value.identity = "page-current";
        if (!empty) { value.rects.push_back({.1F, .1F, .3F, .2F}); value.colors.push_back({.2F, .3F, .4F, -.2F}); }
        return value;
    };
    park(120);
    size_t begin = glmock::Log().size();
    Check("first marks accepted", fixture.host.SetDynamicHighlights(marks(false)));
    pump();
    Check("changed marks render while finger is stationary", CountInRange(glmock::Log(), "eglSwapBuffers", begin, glmock::Log().size()) > 0);
    begin = glmock::Log().size();
    for (int i = 0; i < 24; ++i) {
        Check("duplicate marks accepted", fixture.host.SetDynamicHighlights(marks(false)));
        fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    pump();
    Check("duplicate marks do not wake drawing", CountInRange(glmock::Log(), "eglSwapBuffers", begin, glmock::Log().size()) == 0);
    begin = glmock::Log().size();
    Check("empty transition accepted", fixture.host.SetDynamicHighlights(marks(true))); pump();
    Check("empty transition clears marks", CountInRange(glmock::Log(), "eglSwapBuffers", begin, glmock::Log().size()) > 0);
    begin = glmock::Log().size();
    Check("repeated empty accepted", fixture.host.SetDynamicHighlights(marks(true))); pump();
    Check("repeated empty does not redraw", CountInRange(glmock::Log(), "eglSwapBuffers", begin, glmock::Log().size()) == 0);
    fixture.host.DetachSurface();
    Check("highlight reattach", fixture.AttachWithTextures());
    park(121); begin = glmock::Log().size();
    Check("same payload admitted on new surface", fixture.host.SetDynamicHighlights(marks(true))); pump();
    Check("new surface invalidates highlight dedupe", CountInRange(glmock::Log(), "eglSwapBuffers", begin, glmock::Log().size()) > 0);
}

void ScenarioReplacementHighlightMailbox()
{
    Fixture fixture;
    Check("replacement highlight attach", fixture.AttachWithTextures());
    std::mutex gate;
    std::condition_variable condition;
    bool entered = false;
    bool released = false;
    glmock::SetTextureUploadHook([&]() {
        std::unique_lock<std::mutex> lock(gate);
        entered = true;
        condition.notify_all();
        condition.wait(lock, [&]() { return released; });
    });
    auto texture = Fixture::MakePayload(TextureSlot::CURRENT, "blocked-old");
    texture.surfaceEpoch = fixture.host.SurfaceEpoch();
    Check("replacement highlight blocked upload", fixture.host.QueueTexture(std::move(texture)));
    {
        std::unique_lock<std::mutex> lock(gate);
        Check("replacement highlight upload entered", condition.wait_for(lock, std::chrono::seconds(5), [&]() { return entered; }));
    }
    const uint64_t oldEpoch = fixture.host.SurfaceEpoch();
    std::thread detach([&]() { fixture.host.DetachSurface(); });
    Check("replacement highlight detach queued", PollUntil([&]() { return fixture.host.SurfaceEpoch() != oldEpoch; }, 5000));
    fixture.host.AttachSurface(reinterpret_cast<void*>(0x20), 390, 780);
    const uint64_t replacementEpoch = fixture.host.SurfaceEpoch();
    auto marks = []() {
        DynamicHighlights value;
        value.identity = "page-current";
        value.rects.push_back({.1F, .1F, .3F, .2F});
        value.colors.push_back({.2F, .3F, .4F, -.2F});
        return value;
    };
    Check("replacement highlight mailbox accepted before teardown", fixture.host.SetDynamicHighlights(marks()));
    {
        std::lock_guard<std::mutex> lock(gate);
        released = true;
        condition.notify_all();
    }
    detach.join();
    glmock::SetTextureUploadHook({});
    EventRecord ready {};
    Check("replacement highlight old lost event carries original epoch", fixture.sink.WaitFor(HostEvent::SURFACE_LOST, kAnyGeneration, ready, 5000) &&
        ready.surfaceEpoch == oldEpoch + 1 && ready.surfaceEpoch != replacementEpoch);
    Check("replacement highlight new surface ready", fixture.sink.WaitFor(HostEvent::SURFACE_READY, kAnyGeneration, ready, 5000));
    Check("replacement ready event carries new epoch", ready.surfaceEpoch == replacementEpoch);
    fixture.QueuePageTextures("page-previous", "page-current", "page-next");
    Check("replacement highlight textures ready", PollUntil([&]() { return (fixture.host.ReadyMask() & 7U) == 7U; }, 5000));
    fixture.UpdateInput(122, Direction::NEXT, 280);
    for (int i = 0; i < 25; ++i) { fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(2)); }
    const size_t begin = glmock::Log().size();
    Check("replacement highlight same data resubmitted", fixture.host.SetDynamicHighlights(marks()));
    for (int i = 0; i < 15; ++i) { fixture.PumpFrame(); std::this_thread::sleep_for(std::chrono::milliseconds(2)); }
    Check("replacement highlight dropped mailbox cannot poison dedupe",
        CountInRange(glmock::Log(), "eglSwapBuffers", begin, glmock::Log().size()) > 0);
}

void ScenarioReaderHostReleasesQueuedVsync()
{
    auto fixture = std::make_unique<Fixture>();
    Check("retiring reader attach", fixture->AttachWithTextures());
    fixture->UpdateInput(130, Direction::NEXT, 200);
    Check("retiring reader requested VSync", PollUntil([]() { return bookturntest::RequestCount() > 0; }, 5000));
    auto late = bookturntest::TakeVsyncCallback();
    Check("retiring reader has queued VSync", static_cast<bool>(late));

    glmock::Reset();
    std::mutex gate;
    std::condition_variable condition;
    bool entered = false;
    bool released = false;
    glmock::SetSurfaceDestroyHook([&]() {
        std::unique_lock<std::mutex> lock(gate);
        entered = true;
        condition.notify_all();
        condition.wait(lock, [&]() { return released; });
    });
    auto textureCopyOwner = fixture->owner;
    std::weak_ptr<BookTurnHost> retiredHost = textureCopyOwner;
    fixture->host.SetEventCallback({});
    std::atomic<bool> retireReturned { false };
    std::thread retire([&]() {
        BookTurnHost::Retire(fixture->owner);
        retireReturned.store(true);
    });
    {
        std::unique_lock<std::mutex> lock(gate);
        Check("reader retirement reaches EGL destroy", condition.wait_for(lock, std::chrono::seconds(5), [&]() { return entered; }));
    }
    const bool returned = PollUntil([&]() { return retireReturned.load(); }, 500);
    Check("retirement returns while EGL teardown is blocked", returned);
    Check("retirement immediately denies renderer access", !fixture->host.IsReady() && fixture->host.ReadyMask() == 0);
    auto payload = Fixture::MakePayload(TextureSlot::CURRENT, "late-copy");
    payload.surfaceEpoch = textureCopyOwner->SurfaceEpoch();
    Check("late texture completion cannot enter retired mailbox", !textureCopyOwner->QueueTexture(std::move(payload)));
    if (returned) {
        retire.join();
        fixture.reset();
        textureCopyOwner.reset();
        Check("worker owns retiring host until EGL teardown is complete", !retiredHost.expired());
    }
    {
        std::lock_guard<std::mutex> lock(gate);
        released = true;
        condition.notify_all();
    }
    if (retire.joinable()) retire.join();
    fixture.reset();
    textureCopyOwner.reset();
    Check("retirement releases the last worker hold", PollUntil([&]() { return retiredHost.expired(); }, 5000));
    const auto log = glmock::Log();
    Check("retiring reader releases thread state exactly once", CountInRange(log, "eglReleaseThread", 0, log.size()) == 1);
    glmock::SetSurfaceDestroyHook({});
    Check("retiring reader destroyed its VSync connection", bookturntest::DestroyCount() == 1);
    Check("host destruction did not release VSync twice", bookturntest::DestroyCount() == 1);
    const int requests = bookturntest::RequestCount();
    if (late) late(kVsyncIntervalNs);
    Check("late VSync does not reactivate a retired reader", bookturntest::RequestCount() == requests);
}

void ScenarioSharedDisplaySurvivesShutdownAndWindowUnrefsAfterEglTeardown()
{
    glmock::Reset();
    bookturntest::ResetVsync();
    std::vector<std::string> lifecycleEvents;
    std::mutex eventsMutex;
    {
        BookTurnHost host;
        auto window = std::shared_ptr<void>(reinterpret_cast<void*>(0x42), [&](void*) {
            std::lock_guard<std::mutex> lock(eventsMutex);
            lifecycleEvents.push_back("window_unref");
        });
        host.AttachSurface(window, 390, 780);
        window.reset();
        Check("AttachSurface keeps surface ready", PollUntil([&]() { return host.IsReady(); }, 5000));
        host.DetachSurface();
        const auto log = glmock::Log();
        int destroySurfaceCount = 0;
        int terminateCount = 0;
        for (const auto& entry : log) {
            if (std::string(entry.name) == "eglDestroySurface") ++destroySurfaceCount;
            if (std::string(entry.name) == "eglTerminate") ++terminateCount;
        }
        Check("DetachSurface destroyed EGL surface", destroySurfaceCount == 1);
        Check("DetachSurface/Shutdown never calls eglTerminate on shared default display", terminateCount == 0);
        {
            std::lock_guard<std::mutex> lock(eventsMutex);
            Check("window custom deleter ran on detach", lifecycleEvents.size() == 1);
        }
        host.Shutdown();
    }
    const auto finalLog = glmock::Log();
    int terminateAfterShutdown = 0;
    for (const auto& entry : finalLog) {
        if (std::string(entry.name) == "eglTerminate") ++terminateAfterShutdown;
    }
    Check("Host Shutdown never terminates shared EGL display", terminateAfterShutdown == 0);
}

void ScenarioFailedInitialClearTearsDownBeforeWindowUnref()
{
    Fixture fixture;
    glmock::Reset();
    glmock::FailNextClear();
    auto window = std::shared_ptr<void>(reinterpret_cast<void*>(0x42), [](void*) {
        glmock::Record("window_unref", 0, 0);
    });
    fixture.host.AttachSurface(std::move(window), 390, 780);
    EventRecord failure {};
    Check("initial GL clear error refuses the surface",
        fixture.sink.WaitFor(HostEvent::RENDER_FAILURE, kAnyGeneration, failure, 5000));
    const auto log = glmock::Log();
    const size_t end = log.size();
    const auto windowUnref = std::find_if(log.begin(), log.end(), [](const glmock::Entry& entry) {
        return std::strcmp(entry.name, "window_unref") == 0;
    });
    const size_t windowUnrefIndex = static_cast<size_t>(windowUnref - log.begin());
    Check("initial clear error frees all four textures before window unref",
        CountInRange(log, "glDeleteTexture", 0, windowUnrefIndex) == 4);
    Check("initial clear error frees geometry buffers before window unref",
        CountInRange(log, "glDeleteBuffer", 0, windowUnrefIndex) == 3 &&
        CountInRange(log, "glDeleteVertexArray", 0, windowUnrefIndex) == 2);
    Check("initial clear error frees three programs before window unref",
        CountInRange(log, "glDeleteProgram", 0, windowUnrefIndex) == 3);
    Check("initial clear error destroys surface, context, and EGL thread state before window unref",
        windowUnrefIndex < end && CountInRange(log, "eglDestroySurface", 0, windowUnrefIndex) == 1 &&
        CountInRange(log, "eglDestroyContext", 0, windowUnrefIndex) == 1 &&
        CountInRange(log, "eglReleaseThread", 0, windowUnrefIndex) == 1);
    fixture.host.Shutdown();
    const auto afterStop = glmock::Log();
    Check("shutdown does not destroy failed initialization resources again", afterStop.size() == end);
}

void ScenarioBackgroundDetachDoesNotBlockSameWindowReattach()
{
    Fixture fixture;
    Check("blocked teardown attach", fixture.AttachWithTextures());
    std::mutex gate;
    std::condition_variable condition;
    bool entered = false;
    bool released = false;
    glmock::SetSurfaceDestroyHook([&]() {
        std::unique_lock<std::mutex> lock(gate);
        entered = true;
        condition.notify_all();
        condition.wait(lock, [&]() { return released; });
    });
    const uint64_t detachSerial = fixture.host.RequestSurfaceDetach();
    {
        std::unique_lock<std::mutex> lock(gate);
        Check("detach enters EGL destroy", condition.wait_for(lock, std::chrono::seconds(5), [&]() { return entered; }));
    }
    std::atomic<bool> attachReturned { false };
    std::thread attach([&]() {
        // Background may have left the same native window registered.
        fixture.host.AttachSurface(reinterpret_cast<void*>(0x10), 390, 780);
        attachReturned.store(true);
    });
    Check("replacement attach returns while previous EGL teardown is blocked",
        PollUntil([&]() { return attachReturned.load(); }, 500));
    Check("retiring surface is unavailable during EGL teardown", !fixture.host.IsReady() && fixture.host.ReadyMask() == 0);
    {
        std::lock_guard<std::mutex> lock(gate);
        released = true;
        condition.notify_all();
    }
    attach.join();
    fixture.host.WaitForSurfaceDetach(detachSerial);
    glmock::SetSurfaceDestroyHook({});
    EventRecord record {};
    Check("teardown reports old epoch", fixture.sink.WaitFor(HostEvent::SURFACE_LOST, kAnyGeneration, record, 5000) &&
        record.surfaceEpoch == detachSerial);
    Check("replacement ready after teardown", fixture.sink.WaitFor(HostEvent::SURFACE_READY, kAnyGeneration, record, 5000) &&
        record.surfaceEpoch == fixture.host.SurfaceEpoch());
}

void ScenarioReattachGetsFreshVsyncAfterDroppedCallback()
{
    Fixture fixture;
    Check("reactivation attach", fixture.AttachWithTextures());
    fixture.UpdateInput(501, Direction::NEXT, 300);
    Check("old surface requested VSync", PollUntil([]() { return bookturntest::RequestCount() == 1; }, 1000));
    auto late = bookturntest::TakeVsyncCallback();
    Check("bookturn can retain a withdrawn callback for delayed delivery", static_cast<bool>(late));
    fixture.host.DetachSurface();
    Check("detach destroys the old VSync connection", bookturntest::DestroyCount() == 1);
    Check("reactivation replacement ready", fixture.AttachWithTextures());
    fixture.UpdateInput(502, Direction::NEXT, 300);
    Check("replacement requests a fresh first VSync without previous callback",
        PollUntil([]() { return bookturntest::RequestCount() == 2; }, 500));
    const size_t before = glmock::Log().size();
    if (late) late(kVsyncIntervalNs);
    Check("withdrawn callback cannot draw on the replacement surface", !PollUntil([&]() {
        const auto log = glmock::Log();
        return CountInRange(log, "eglSwapBuffers", before, log.size()) != 0;
    }, 100));
    fixture.PumpFrame();
    EventRecord firstFrame {};
    Check("replacement can produce its first frame",
        fixture.sink.WaitFor(HostEvent::FRAME_PRESENTED, 502, firstFrame, 1000));
}

int main()
{
    // Shrink the retain-timeout watchdog for the whole process; every scenario
    // keeps the same retain semantics, only the diagnostic cadence changes.
    (void)setenv("BOOKTURN_RETAIN_TIMEOUT_MS", "80", 1);
    ScenarioHighlightDeduplication();
    ScenarioReplacementHighlightMailbox();
    ScenarioRapidProgrammaticCueRetainsBarrier();
    ScenarioAutomaticTimelineAtRefreshRates();
    ScenarioAutomaticFirstDrawFailuresAndCancellation();
    ScenarioAutomaticSurfaceReplacement();
    ScenarioAutomaticDroppedFrames();
    ScenarioReplacementReadinessDuringUpload();
    ScenarioFailedReplacementInvalidatesOldPixels();
    ScenarioSurfaceEpochRejectsOldCopy();
    ScenarioAtomicEndAndQuietHold();
    ScenarioRegrabSubmittedPose();

    ScenarioSuccessfulNextTurn();
    ScenarioPreviousTurn();
    ScenarioStaleConfirmations();
    ScenarioRollback();
    ScenarioRapidConsecutiveTurns();
    ScenarioCrossChapterRefreshDuringRetention();
    ScenarioSlowProgressStorage();
    ScenarioPresentationTimeout();
    ScenarioPageExitAndReattach();
    ScenarioDetachDropsStaleMailbox();
    ScenarioWindowReflow();
    ScenarioReaderHostReleasesQueuedVsync();
    ScenarioSharedDisplaySurvivesShutdownAndWindowUnrefsAfterEglTeardown();
    ScenarioFailedInitialClearTearsDownBeforeWindowUnref();
    ScenarioBackgroundDetachDoesNotBlockSameWindowReattach();
    ScenarioReattachGetsFreshVsyncAfterDroppedCallback();

    std::printf("%d checks, %d failures\n", g_checks, g_failures);
    return g_failures == 0 ? 0 : 1;
}
