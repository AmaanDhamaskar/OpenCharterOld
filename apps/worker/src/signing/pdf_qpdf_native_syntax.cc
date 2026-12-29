// SPDX-License-Identifier: AGPL-3.0-or-later
#include "pdf_qpdf_native_syntax.hh"

#include <qpdf/QPDFPageObjectHelper.hh>

#include <algorithm>

namespace opencharter::signing {
namespace {

struct Rejected {};

void require(bool condition)
{
    if (!condition) {
        throw Rejected{};
    }
}

constexpr std::array<std::string_view, 10> operators{"q", "Q", "cm", "Do", "BT", "ET", "Tf", "Tm", "Td", "Tj"};

ContentToken operator_kind(std::string_view word)
{
    auto it = std::find(operators.begin(), operators.end(), word);
    return it == operators.end() ? ContentToken::number :
        static_cast<ContentToken>(static_cast<unsigned>(ContentToken::q) + (it - operators.begin()));
}

bool space(char c)
{
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

bool delimiter(char c)
{
    return space(c) || std::string_view("()<>[]{}/%").find(c) != std::string_view::npos;
}

bool digit(char c) { return c >= '0' && c <= '9'; }

bool number(std::string_view word)
{
    if (!word.empty() && (word.front() == '+' || word.front() == '-')) {
        word.remove_prefix(1);
    }
    auto dot = word.find('.');
    auto whole = word.substr(0, dot);
    auto fraction = dot == word.npos ? std::string_view{} : word.substr(dot + 1);
    return (!whole.empty() || !fraction.empty()) && fraction.size() <= 4 &&
        std::all_of(whole.begin(), whole.end(), digit) &&
        std::all_of(fraction.begin(), fraction.end(), digit);
}

class Callbacks final: public QPDFObjectHandle::ParserCallbacks
{
  public:
    Callbacks(std::size_t size, std::vector<ContentPlacement> const& plan,
              std::function<void()> const& checkpoint):
        size_(size), plan_(plan), checkpoint_(checkpoint)
    {
    }

    void contentSize(std::size_t size) override
    {
        checkpoint_();
        require(!begun_ && size == size_);
        begun_ = true;
    }

    void handleObject(QPDFObjectHandle object, std::size_t offset, std::size_t length) override
    {
        checkpoint_();
        require(begun_ && !done_);
        skip_empty();
        require(stream_ < plan_.size());
        auto const& entry = plan_[stream_];
        auto const& token = entry.lexemes->tokens[token_++];
        require(offset == entry.offset + token.offset && length == token.length &&
                object.getObjGen() == QPDFObjGen());
        switch (token.token) {
        case ContentToken::number: require(object.isInteger() || object.isReal()); break;
        case ContentToken::name: require(object.isName()); break;
        case ContentToken::text: require(object.isString()); break;
        default: {
            auto index = static_cast<unsigned>(token.token) - static_cast<unsigned>(ContentToken::q);
            require(object.isOperator() && object.getOperatorValue() == operators.at(index));
            break;
        }
        }
        checkpoint_();
    }

    void handleEOF() override
    {
        checkpoint_();
        skip_empty();
        require(begun_ && !done_ && stream_ == plan_.size());
        done_ = true;
    }

    bool complete() const { return done_; }

  private:
    void skip_empty()
    {
        while (stream_ < plan_.size() && token_ == plan_[stream_].lexemes->tokens.size()) {
            checkpoint_();
            ++stream_;
            token_ = 0;
        }
    }

    std::size_t size_;
    std::vector<ContentPlacement> const& plan_;
    std::function<void()> const& checkpoint_;
    std::size_t stream_ = 0;
    std::size_t token_ = 0;
    bool begun_ = false;
    bool done_ = false;
};

} // namespace

void ContentScan::emit(ContentToken token, std::size_t end)
{
    auto is_operator = token >= ContentToken::q;
    if (!callbacks_ || (is_operator && !operators_)) {
        state_ = State::bad;
        return;
    }
    --callbacks_;
    facts_.tokens.push_back(
        {static_cast<std::uint32_t>(start_), static_cast<std::uint16_t>(end - start_), token});
    if (is_operator) {
        --operators_;
        ++facts_.operators;
    }
    state_ = State::space;
}

void ContentScan::end_word()
{
    if (state_ == State::name) {
        if (pos_ == start_ + 1) {
            state_ = State::bad;
            return;
        }
        emit(ContentToken::name, pos_);
        return;
    }
    auto word = std::string_view(word_.data(), pos_ - start_);
    auto kind = operator_kind(word);
    if (kind == ContentToken::number && !number(word)) {
        state_ = State::bad;
        return;
    }
    emit(kind, pos_);
}

void ContentScan::take(char c)
{
    if (!space(c) && (c < 32 || c > 126)) {
        state_ = State::bad;
        return;
    }
    if (state_ == State::word || state_ == State::name) {
        if (!delimiter(c)) {
            auto size = pos_ - start_;
            if (size == word_.size() + (state_ == State::name ? 1 : 0)) {
                state_ = State::bad;
            } else if (state_ == State::word) {
                word_[size] = c;
            }
            return;
        }
        end_word();
    }
    switch (state_) {
    case State::comment:
        if (c == '\n' || c == '\r') {
            state_ = State::space;
        }
        break;
    case State::hex:
        if (pos_ - start_ >= 16 * 1024) {
            state_ = State::bad;
        } else if (c == '>') {
            emit(ContentToken::text, pos_ + 1);
        } else if (!space(c) && !digit(c) && !(c >= 'a' && c <= 'f') && !(c >= 'A' && c <= 'F')) {
            state_ = State::bad;
        }
        break;
    case State::literal:
        if (pos_ - start_ > 4097) {
            state_ = State::bad;
        } else if (escaped_) {
            escaped_ = false;
            if (space(c)) {
                state_ = State::bad;
            }
        } else if (c == '\\') {
            escaped_ = true;
        } else if (c == '(' && ++depth_ > 16) {
            state_ = State::bad;
        } else if (c == ')' && --depth_ == 0) {
            emit(ContentToken::text, pos_ + 1);
        }
        break;
    case State::space:
        if (space(c)) {
            break;
        }
        start_ = pos_;
        switch (c) {
        case '%': state_ = State::comment; break;
        case '/': state_ = State::name; break;
        case '<': state_ = State::hex; break;
        case '(': state_ = State::literal; depth_ = 1; break;
        default:
            state_ = delimiter(c) ? State::bad : State::word;
            word_[0] = c;
        }
        break;
    default: break;
    }
}

void ContentScan::write(unsigned char const* data, std::size_t size)
{
    if (state_ == State::bad || size > syntax_page_bytes - pos_) {
        state_ = State::bad;
        return;
    }
    if (size) {
        facts_.ends_in_lf = data[size - 1] == '\n';
    }
    for (std::size_t i = 0; i < size && state_ != State::bad; ++i, ++pos_) {
        take(static_cast<char>(data[i]));
    }
}

std::optional<ContentLexemes> ContentScan::finish()
{
    if (state_ == State::word || state_ == State::name) {
        end_word();
    }
    if (state_ != State::space && state_ != State::comment) {
        return std::nullopt;
    }
    return std::move(facts_);
}

void verify_page_syntax(
    QPDFObjectHandle const& page, std::size_t size, std::vector<ContentPlacement> const& plan,
    std::function<void()> const& checkpoint)
{
    checkpoint();
    Callbacks callbacks(size, plan, checkpoint);
    QPDFPageObjectHelper(page).parseContents(&callbacks);
    checkpoint();
    require(callbacks.complete());
}

} // namespace opencharter::signing
