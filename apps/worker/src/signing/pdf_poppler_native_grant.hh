// SPDX-License-Identifier: AGPL-3.0-or-later
// Included only in the private plan-and-grant qualification probe.

constexpr std::string_view grantMagic{"OCPDRAW\x01", 8};
constexpr std::string_view grantSettings{"144;crop;top-down;rgb8;white;no-aa;no-annot"};
constexpr std::size_t deadlineOffset = 40;
constexpr std::size_t profileOffset = 48;
constexpr std::size_t settingsOffset = 80;
constexpr std::size_t contextSize = settingsOffset + grantSettings.size();
constexpr std::size_t grantLimit = 4096;

bool grantRole(std::string_view role)
{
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

bool liveGrant(std::span<const unsigned char, 8> deadline)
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
    return millis < expires;
}

[[noreturn]] void acceptGrant(std::span<const unsigned char> frame)
{
    std::array<unsigned char, contextSize> context{};
    std::array<unsigned char, grantLimit> grant{};
    const auto expected = std::span(context);
    require(contextSize + frame.size() <= grant.size() && frame.size() >= setBytes, invalidJob);
    const auto record = std::span(grant).first(contextSize + frame.size());
    if (!readGrantRecord("/draw-context", context)
        || !std::ranges::equal(expected.first<8>(), grantMagic)
        || !std::ranges::equal(expected.subspan<settingsOffset>(), grantSettings)
        || !std::ranges::equal(expected.subspan<profileOffset, digestBytes>(), frame.subspan(10, digestBytes))
        || !liveGrant(expected.subspan<deadlineOffset, 8>())
        || !readGrantRecord("/draw-grant", record)
        || !std::ranges::equal(record.first<contextSize>(), expected)
        || !std::ranges::equal(record.subspan<contextSize>(), frame)
        || !liveGrant(expected.subspan<deadlineOffset, 8>())) {
        requireActive();
        result("Poppler draw grant denied with zero bitmap allocations.\n", 30);
    }
    requireActive();
    result("Poppler approved the complete replanned set with zero bitmap allocations.\n", 0);
}
