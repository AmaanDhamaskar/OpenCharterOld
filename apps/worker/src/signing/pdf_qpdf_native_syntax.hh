// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <qpdf/QPDFObjectHandle.hh>

#include <array>
#include <cstdint>
#include <functional>
#include <optional>
#include <string_view>
#include <vector>

namespace opencharter::signing {

inline constexpr std::size_t syntax_page_bytes = 8 * 1024 * 1024;
inline constexpr std::size_t syntax_document_operators = 100'000;
inline constexpr std::size_t syntax_document_callbacks = 7 * syntax_document_operators;

enum class ContentToken : std::uint8_t { number, name, text, q, Q, cm, Do, BT, ET, Tf, Tm, Td, Tj };

struct ContentLexeme
{
    std::uint32_t offset;
    std::uint16_t length;
    ContentToken token;
};

struct ContentLexemes
{
    std::vector<ContentLexeme> tokens;
    std::size_t operators = 0;
    bool ends_in_lf = false;
};

// A streaming allocation gate over the T178 digest-checked decoded bytes.
// Retain only positions and kinds. The T60 semantic operator gate still applies.
class ContentScan
{
  public:
    ContentScan(std::size_t& callbacks, std::size_t& operators):
        callbacks_(callbacks), operators_(operators) {}
    void write(unsigned char const* data, std::size_t size);
    std::optional<ContentLexemes> finish();

  private:
    enum class State { space, word, name, literal, hex, comment, bad };

    void take(char c);
    void end_word();
    void emit(ContentToken token, std::size_t end);

    std::size_t& callbacks_;
    std::size_t& operators_;
    ContentLexemes facts_;
    State state_ = State::space;
    std::size_t pos_ = 0;
    std::size_t start_ = 0;
    std::size_t depth_ = 0;
    bool escaped_ = false;
    std::array<char, 64> word_{};
};

struct ContentPlacement
{
    ContentLexemes const* lexemes;
    std::size_t offset;
};

void verify_page_syntax(
    QPDFObjectHandle const& page, std::size_t size, std::vector<ContentPlacement> const& plan,
    std::function<void()> const& checkpoint);

} // namespace opencharter::signing
