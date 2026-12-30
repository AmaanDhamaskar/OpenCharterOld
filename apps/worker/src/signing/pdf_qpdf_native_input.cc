// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_set.hh"

#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <charconv>
#include <string>

namespace {
using namespace opencharter::signing;

constexpr int frames_fd = 3;
constexpr int projections_fd = 4;
constexpr int cancel_fd = 5;
constexpr int result_fd = 6;
constexpr int pull_fd = 7;
constexpr std::size_t mib = 1024 * 1024;
constexpr std::size_t frame_header_size = 20;
constexpr std::size_t projection_header_size = 71;
constexpr std::uint64_t second = 1'000'000'000;
constexpr std::size_t chunk = 4096;

struct Denied {};

void require(bool condition)
{
    if (!condition) {
        throw Denied{};
    }
}

std::uint64_t monotonic_ns()
{
    timespec now{};
    require(clock_gettime(CLOCK_MONOTONIC, &now) == 0);
    return static_cast<std::uint64_t>(now.tv_sec) * second + now.tv_nsec;
}

void check_pipe(int fd, int access)
{
    struct stat info{};
    require(fstat(fd, &info) == 0 && S_ISFIFO(info.st_mode));
    auto flags = fcntl(fd, F_GETFL);
    require(flags >= 0 && (flags & O_ACCMODE) == access && (flags & O_NONBLOCK));
}

bool cancel_ready()
{
    pollfd cancel{cancel_fd, POLLIN, 0};
    return poll(&cancel, 1, 0) != 0;
}

class PipeIO
{
  public:
    explicit PipeIO(NativeLayout::Cancelled const& stop): stop_(stop) {}

    void exact(int fd, char* bytes, std::size_t size) const
    {
        while (size != 0) {
            auto count = receive(fd, bytes, std::min(chunk, size));
            require(count > 0);
            bytes += count;
            size -= count;
        }
    }

    void eof(int fd) const
    {
        char extra{};
        require(receive(fd, &extra, 1) == 0);
    }

    void send(int fd, unsigned char const* bytes, std::size_t size) const
    {
        std::size_t offset = 0;
        while (offset < size) {
            wait(fd, POLLOUT);
            auto count = write(fd, bytes + offset, size - offset);
            if (count < 0 && retry()) {
                continue;
            }
            require(count > 0);
            offset += count;
        }
        require(!stop_());
    }

  private:
    NativeLayout::Cancelled const& stop_;

    static bool retry() { return errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK; }

    void wait(int fd, short events) const
    {
        for (;;) {
            require(!stop_());
            pollfd fds[]{{fd, events, 0}, {cancel_fd, POLLIN, 0}};
            auto count = poll(fds, 2, 20);
            if (count < 0 && errno == EINTR) {
                continue;
            }
            require(count >= 0 && fds[1].revents == 0 && !stop_());
            require(!(fds[0].revents & (POLLERR | POLLNVAL)));
            if (fds[0].revents & (events | POLLHUP)) {
                return;
            }
        }
    }

    ssize_t receive(int fd, char* bytes, std::size_t size) const
    {
        for (;;) {
            wait(fd, POLLIN);
            auto count = read(fd, bytes, size);
            if (count >= 0 || !retry()) {
                return count;
            }
        }
    }
};

std::uint32_t number(std::string_view data, std::size_t start, std::size_t size)
{
    std::uint32_t result = 0;
    for (unsigned char byte : data.substr(start, size)) {
        result = (result << 8) | byte;
    }
    return result;
}

NativeSetDescriptor descriptor(PipeIO const& input, std::chrono::steady_clock::time_point deadline)
{
    std::array<char, 42> header{};
    input.exact(frames_fd, header.data(), header.size());
    std::string_view bytes(header.data(), header.size());
    require(bytes.substr(0, 8) == std::string_view("OCNPIP1\0", 8));

    NativeSetDescriptor job{};
    std::copy_n(bytes.begin() + 8, job.job_id.size(), job.job_id.begin());
    auto count = number(bytes, 40, 2);
    require(count > 0 && count <= job.slots.size());
    job.document_count = static_cast<int>(count);
    job.deadline = deadline;
    for (unsigned index = 0; index < count; ++index) {
        std::array<char, 38> entry{};
        input.exact(frames_fd, entry.data(), entry.size());
        std::string_view slot(entry.data(), entry.size());
        require(number(slot, 0, 2) == index);
        auto& expected = job.slots[index];
        expected.ordinal = static_cast<int>(index);
        expected.source_size = number(slot, 2, 4);
        std::copy_n(entry.begin() + 6, expected.source_digest.size(), expected.source_digest.begin());
    }
    NativeSetJobId projection_id{};
    input.exact(projections_fd, reinterpret_cast<char*>(projection_id.data()), projection_id.size());
    require(projection_id == job.job_id);
    return job;
}

void read_frame(PipeIO const& input, NativeSetSlot const& slot, std::string& frame)
{
    std::array<char, frame_header_size> header{};
    input.exact(frames_fd, header.data(), header.size());
    std::string_view bytes(header.data(), header.size());
    auto const facts = number(bytes, 12, 4);
    auto const source = number(bytes, 16, 4);
    require(bytes.substr(0, 8) == std::string_view("OCPDFIN\0", 8) &&
            number(bytes, 8, 4) == 0x10000 && source == slot.source_size &&
            facts >= 48 && facts <= source + 507'948);
    frame.resize(header.size() + facts + source);
    std::copy(header.begin(), header.end(), frame.begin());
    input.exact(frames_fd, frame.data() + header.size(), facts + source);
}

void read_projection(
    PipeIO const& input, NativeSetSlot const& slot, int count, std::size_t& remaining,
    std::string& projection)
{
    std::array<char, projection_header_size> header{};
    input.exact(projections_fd, header.data(), header.size());
    std::string_view bytes(header.data(), header.size());
    auto length = number(bytes, 12, 4);
    require(bytes.substr(0, 8) == std::string_view("OCPDFPV\0", 8) &&
            number(bytes, 8, 4) == 0x10000 &&
            number(bytes, 16, 2) == static_cast<unsigned>(slot.ordinal) &&
            number(bytes, 18, 2) == static_cast<unsigned>(count) &&
            number(bytes, 20, 4) == slot.source_size &&
            bytes.substr(24, slot.source_digest.size()) ==
                std::string_view(reinterpret_cast<char const*>(slot.source_digest.data()), slot.source_digest.size()) &&
            length >= header.size() && length <= std::min(9 * mib, remaining));
    projection.resize(length);
    std::copy(header.begin(), header.end(), projection.begin());
    input.exact(projections_fd, projection.data() + header.size(), length - header.size());
    remaining -= length;
}
} // namespace

int qualify_native_input_pipes(std::string_view deadline_arg) noexcept
{
    try {
        std::uint64_t deadline{};
        auto parsed = std::from_chars(deadline_arg.data(), deadline_arg.data() + deadline_arg.size(), deadline);
        require(parsed.ec == std::errc{} && parsed.ptr == deadline_arg.data() + deadline_arg.size());
        auto const steady_now = std::chrono::steady_clock::now();
        auto const monotonic_now = monotonic_ns();
        require(deadline > monotonic_now && deadline - monotonic_now <= 10 * second);
        NativeLayout::Cancelled stop = [&] { return cancel_ready() || monotonic_ns() >= deadline; };

        check_pipe(frames_fd, O_RDONLY);
        check_pipe(projections_fd, O_RDONLY);
        check_pipe(cancel_fd, O_RDONLY);
        check_pipe(result_fd, O_WRONLY);
        check_pipe(pull_fd, O_WRONLY);
        require(signal(SIGPIPE, SIG_IGN) != SIG_ERR);

        auto job = descriptor(PipeIO(stop), steady_now + std::chrono::nanoseconds(deadline - monotonic_now));
        std::string frame;
        std::string projection;
        auto projection_bytes = job.projection_limit.projection_bytes;
        int ordinal = 0;
        NativeSet set(job);
        auto result = set.qualify(
            [&](NativeLayout::Cancelled const& checkpoint) -> NativeSetInput {
                std::string{}.swap(frame);
                std::string{}.swap(projection);
                PipeIO input(checkpoint);
                if (ordinal == job.document_count) {
                    input.eof(frames_fd);
                    input.eof(projections_fd);
                    return {NativeSetInput::Kind::end, {}, {}};
                }
                auto const credit = static_cast<unsigned char>(ordinal);
                input.send(pull_fd, &credit, 1);
                auto const& slot = job.slots[ordinal++];
                read_frame(input, slot, frame);
                read_projection(input, slot, job.document_count, projection_bytes, projection);
                return {NativeSetInput::Kind::slot, frame, projection};
            },
            stop);
        require(result.has_value());
        PipeIO(stop).send(result_fd, result->data(), result->size());
        return 0;
    } catch (...) {
        return 1;
    }
}
