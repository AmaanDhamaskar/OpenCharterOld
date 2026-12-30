// SPDX-License-Identifier: AGPL-3.0-or-later
// Included only in the private plan-and-grant qualification probe.

constexpr std::string_view grantMagic{"OCPDRAW\x01", 8};
constexpr std::string_view grantSettings{"144;crop;top-down;rgb8;white;no-aa;no-annot"};
constexpr std::size_t deadlineOffset = 40;
constexpr std::size_t profileOffset = 48;
constexpr std::size_t settingsOffset = 80;
constexpr std::size_t contextSize = settingsOffset + grantSettings.size();
constexpr std::size_t grantLimit = 4096;
constexpr char grantDenied[] = "Poppler draw grant denied with zero bitmap allocations.\n";
using DrawContext = std::array<unsigned char, contextSize>;

#ifdef POPPLER_CHECKED_DRAW
bool checkedRole(std::string_view role);
#endif

bool grantRole(std::string_view role)
{
#ifdef POPPLER_CHECKED_DRAW
    if (checkedRole(role)) {
        return true;
    }
#endif
    return role == "draw-grant" || role == "draw-grant-cancel" || role == "draw-grant-source-deny";
}

bool readGrantRecord(const char *path, std::span<unsigned char> bytes)
{
    FILE *file = std::fopen(path, "rb");
    if (!file) {
        return false;
    }
    const bool exact = std::fread(bytes.data(), 1, bytes.size(), file) == bytes.size()
        && std::fgetc(file) == EOF && !std::ferror(file);
    const bool closed = std::fclose(file) == 0;
    return exact && closed;
}

void takeGrantContext(DrawContext &context)
{
    const int fd = open("/draw-context", O_RDWR | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) {
        result(grantDenied, 30);
    }
    struct stat state {};
    if (fstat(fd, &state) != 0 || !S_ISREG(state.st_mode) || flock(fd, LOCK_EX | LOCK_NB) != 0) {
        result(grantDenied, 30);
    }
    // Keep the lock until the shared record is empty, even when its length is wrong.
    unsigned char excess{};
    const bool exact = pread(fd, context.data(), context.size(), 0) == static_cast<ssize_t>(context.size())
        && pread(fd, &excess, 1, context.size()) == 0;
    const bool retired = ftruncate(fd, 0) == 0;
    const bool closed = close(fd) == 0;
    if (!exact || !retired || !closed) {
        result(grantDenied, 30);
    }
}

#ifdef POPPLER_CHECKED_DRAW
bool liveGrant(std::span<const unsigned char, 8> deadline, Bits clockAdvance = 0)
#else
bool liveGrant(std::span<const unsigned char, 8> deadline)
#endif
{
    Bits expires = 0;
    for (const unsigned char byte : deadline) {
        expires = (expires << 8) | byte;
    }
    struct timespec now {};
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0 || now.tv_sec < 0) {
        return false;
    }
    const Bits millis = static_cast<Bits>(now.tv_sec) * 1000 + now.tv_nsec / 1000000;
#ifdef POPPLER_CHECKED_DRAW
    return millis < expires && clockAdvance < expires - millis;
#else
    return millis < expires;
#endif
}

#ifdef POPPLER_CHECKED_DRAW
void acceptGrant(const DrawContext &context, std::span<const unsigned char> frame, bool draw = false)
#else
[[noreturn]] void acceptGrant(const DrawContext &context, std::span<const unsigned char> frame)
#endif
{
    std::array<unsigned char, grantLimit> grant{};
    const auto expected = std::span(context);
    require(contextSize + frame.size() <= grant.size() && frame.size() >= setBytes, invalidJob);
    const auto record = std::span(grant).first(contextSize + frame.size());
    if (!std::ranges::equal(expected.first<8>(), grantMagic)
        || !std::ranges::equal(expected.subspan<settingsOffset>(), grantSettings)
        || !std::ranges::equal(expected.subspan<profileOffset, digestBytes>(), frame.subspan(10, digestBytes))
        || !liveGrant(expected.subspan<deadlineOffset, 8>())
        || !readGrantRecord("/draw-grant", record)
        || !std::ranges::equal(record.first<contextSize>(), expected)
        || !std::ranges::equal(record.subspan<contextSize>(), frame)
        || !liveGrant(expected.subspan<deadlineOffset, 8>())) {
        requireActive();
        result(grantDenied, 30);
    }
    requireActive();
#ifdef POPPLER_CHECKED_DRAW
    if (draw) {
        return;
    }
#endif
    result("Poppler approved the complete replanned set with zero bitmap allocations.\n", 0);
}
