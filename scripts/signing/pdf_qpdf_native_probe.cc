#include <qpdf/QPDF.hh>
#include <qpdf/QPDFLogger.hh>
#include <qpdf/QPDFPageDocumentHelper.hh>

#include <link.h>
#include <unistd.h>

#include <array>
#include <cstdio>
#include <iterator>
#include <memory>
#include <set>
#include <string>
#include <string_view>

#include "native_objects.hh"

bool check_native_layout();
bool check_native_frame();
bool check_native_pages();
bool check_native_resources();
char const* check_native_payloads();
char const* check_native_contents();
char const* check_native_syntax();
char const* check_native_set();
int qualify_native_input_pipes(std::string_view deadline_arg, bool split_control) noexcept;

namespace {
constexpr std::string_view version = "12.4.4";
static_assert(QPDF_VERSION == version);

enum class Failure {
    identity, objects, xref, structure, stream, syntax, warning, recovery, layout, frame, pages, resources,
};

void require(bool condition, Failure failure)
{
    if (!condition) {
        throw failure;
    }
}

struct Mappings
{
    std::set<std::string_view> names;
    bool duplicate = false;
};

int record_object(dl_phdr_info* info, size_t, void* state)
{
    auto& mappings = *static_cast<Mappings*>(state);
    std::string_view path(info->dlpi_name);
    if (!path.empty() && path != "linux-vdso.so.1" && !mappings.names.insert(path).second) {
        mappings.duplicate = true;
    }
    return 0;
}

void check_identity(bool wrong_version)
{
    Mappings mappings;
    dl_iterate_phdr(record_object, &mappings);
    std::set<std::string_view> expected(std::begin(native_objects), std::end(native_objects));
    require(!mappings.duplicate && mappings.names == expected, Failure::objects);
    require(QPDF::QPDFVersion() == (wrong_version ? "0.0.0" : version), Failure::identity);
}

class PrivateLog: public Pipeline
{
  public:
    PrivateLog(): Pipeline("private", nullptr) {}
    void write(unsigned char const*, size_t) override { wrote = true; }
    void finish() override {}
    bool wrote = false;
};

struct Fixture
{
    static constexpr std::string_view plain = "q\nQ\n";
    static constexpr std::string_view flate{"\x78\x01\x01\x04\x00\xfb\xff\x71\x0a\x51\x0a\x02\x92\x00\xd7", 15};
    std::array<size_t, 6> offsets{};
    std::string pdf = "%PDF-1.4\n";

    Fixture()
    {
        object(1, "<< /Type /Catalog /Pages 2 0 R >>");
        object(2, "<< /Type /Pages /Kids [4 0 R 3 0 R] /Count 2 /MediaBox [0 0 72.123456 72] >>");
        object(3, "<< /Type /Page /Parent 2 0 R /Resources << >> >>");
        object(4, "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /A#ff#2f null >> >> "
                  "/ProbeName /A#ff#2f /Contents 5 0 R >>");
        object(5, "<< /Length 15 /Filter /FlateDecode >>\nstream\n" + std::string(flate) + "\nendstream");
        auto xref = pdf.size();
        pdf += "xref\n0 6\n0000000000 65535 f \n";
        for (size_t i = 1; i < offsets.size(); ++i) {
            char row[32];
            std::snprintf(row, sizeof(row), "%010zu 00000 n \n", offsets[i]);
            pdf += row;
        }
        pdf += "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + std::to_string(xref) + "\n%%EOF\n";
    }

    void object(size_t id, std::string_view body)
    {
        offsets.at(id) = pdf.size();
        pdf += std::to_string(id) + " 0 obj\n";
        pdf.append(body);
        pdf += "\nendobj\n";
    }
};

void configure(QPDF& pdf, std::shared_ptr<PrivateLog> const& sink)
{
    auto logger = QPDFLogger::create();
    logger->setInfo(sink);
    logger->setWarn(sink);
    logger->setError(sink);
    pdf.setLogger(logger);
    pdf.setAttemptRecovery(false);
    pdf.setIgnoreXRefStreams(true);
    pdf.setSuppressWarnings(true);
    pdf.setMaxWarnings(4);
}

class CompareBytes: public Pipeline
{
  public:
    explicit CompareBytes(std::string_view expected): Pipeline("compare", nullptr), expected(expected) {}

    void write(unsigned char const* data, size_t size) override
    {
        require(size <= expected.size() - offset, Failure::stream);
        require(expected.substr(offset, size) == std::string_view(reinterpret_cast<char const*>(data), size),
                Failure::stream);
        offset += size;
    }

    void finish() override { finished = true; }
    bool complete() const { return finished && offset == expected.size(); }

  private:
    std::string_view expected;
    size_t offset = 0;
    bool finished = false;
};

class Syntax: public QPDFObjectHandle::ParserCallbacks
{
  public:
    explicit Syntax(size_t budget): budget(budget) {}

    void contentSize(size_t size) override { require(size == Fixture::plain.size(), Failure::syntax); }

    void handleObject(QPDFObjectHandle object, size_t offset, size_t length) override
    {
        if (count == budget) {
            limited = true;
            terminateParsing();
        }
        require(object.isOperator() && offset == count * 2 && length == 1, Failure::syntax);
        require(object.getOperatorValue() == (count == 0 ? "q" : "Q"), Failure::syntax);
        ++count;
    }

    void handleEOF() override { eof = true; }

    size_t count = 0;
    bool limited = false;
    bool eof = false;

  private:
    size_t budget;
};

void check_api(bool wrong_offset, std::shared_ptr<PrivateLog> const& sink)
{
    Fixture fixture;
    QPDF pdf;
    configure(pdf, sink);
    pdf.processMemoryFile("synthetic", fixture.pdf.data(), fixture.pdf.size());
    require(!pdf.anyWarnings() && !pdf.isEncrypted() && !pdf.isLinearized(), Failure::structure);

    auto xref = pdf.getXRefTable();
    auto free_entry = xref.find(QPDFObjGen(0, 65535));
    if (free_entry != xref.end()) {
        require(free_entry->second.getType() == 0, Failure::xref);
        xref.erase(free_entry);
    }
    require(xref.size() + 1 == fixture.offsets.size(), Failure::xref);
    for (size_t id = 1; id < fixture.offsets.size(); ++id) {
        QPDFObjGen key(static_cast<int>(id), 0);
        auto entry = xref.find(key);
        auto offset = fixture.offsets.at(id) + (wrong_offset && id == 1 ? 1 : 0);
        require(entry != xref.end() && entry->second.getType() == 1 &&
                    entry->second.getOffset() == static_cast<qpdf_offset_t>(offset) &&
                    pdf.getObject(key).getObjGen() == key, Failure::xref);
    }

    auto root = pdf.getRoot();
    require(pdf.getTrailer().getKey("/Root").getObjGen() == root.getObjGen() &&
                root.getKey("/Type").getName() == "/Catalog", Failure::structure);
    auto real = root.getKey("/Pages").getKey("/MediaBox").getArrayItem(2);
    require(real.isReal() && real.getRealValue() == "72.123456", Failure::structure);
    auto page = pdf.getObject(4, 0);
    require(page.getKey("/ProbeName").getName() == "/A\xff/", Failure::structure);
    auto names = page.getKey("/Resources").getKey("/XObject").getDictAsMap();
    require(names.size() == 1 && names.begin()->first == "/A\xff/" &&
                names.begin()->second.isDirectNull(), Failure::structure);

    auto pages = QPDFPageDocumentHelper(pdf).getAllPages();
    require(pages.size() == 2 && pages[0].getObjectHandle().getObjGen() == QPDFObjGen(4, 0) &&
                pages[1].getObjectHandle().getObjGen() == QPDFObjGen(3, 0), Failure::structure);
    auto contents = pages[0].getPageContents();
    require(contents.size() == 1 && contents[0].getObjGen() == QPDFObjGen(5, 0) &&
                pages[1].getPageContents().empty(), Failure::structure);
    auto stream = contents[0];
    require(stream.getDict().getKey("/Filter").getName() == "/FlateDecode", Failure::stream);
    CompareBytes raw(Fixture::flate);
    bool attempted = true;
    require(stream.pipeStreamData(&raw, &attempted, 0, qpdf_dl_none, false, false) &&
                !attempted && raw.complete(), Failure::stream);
    CompareBytes decoded(Fixture::plain);
    require(stream.pipeStreamData(&decoded, &attempted, 0, qpdf_dl_generalized, false, false) &&
                attempted && decoded.complete(), Failure::stream);
    require(!pdf.anyWarnings(), Failure::warning);

    Syntax syntax(2);
    pages[0].parseContents(&syntax);
    require(syntax.count == 2 && syntax.eof && !syntax.limited, Failure::syntax);
    Syntax capped(1);
    pages[0].parseContents(&capped);
    require(capped.count == 1 && !capped.eof && capped.limited, Failure::syntax);
    require(!pdf.anyWarnings() && !sink->wrote, Failure::warning);

    // This deliberate wrong-type query on a known name emits a library warning on valid bytes.
    root.getKey("/Type").getIntValue();
    require(pdf.anyWarnings() && pdf.numWarnings() == 1 && !sink->wrote, Failure::warning);
    require(pdf.getWarnings().size() == 1 && !pdf.anyWarnings(), Failure::warning);

    // Compare the same fixture with only its startxref field replaced by zero.
    auto broken = fixture.pdf.substr(0, fixture.pdf.find("startxref\n")) + "startxref\n0\n%%EOF\n";
    QPDF strict;
    configure(strict, sink);
    try {
        strict.processMemoryFile("synthetic", broken.data(), broken.size());
    } catch (QPDFExc const& error) {
        require(error.getErrorCode() == qpdf_e_damaged_pdf && !sink->wrote, Failure::recovery);
        return;
    }
    throw Failure::recovery;
}

char const* message(Failure failure)
{
    switch (failure) {
    case Failure::identity: return "identity";
    case Failure::objects: return "loaded objects";
    case Failure::xref: return "xref comparison";
    case Failure::structure: return "structure";
    case Failure::stream: return "stream comparison";
    case Failure::syntax: return "syntax";
    case Failure::warning: return "warning control";
    case Failure::recovery: return "recovery control";
    case Failure::layout: return "layout agreement";
    case Failure::frame: return "admitted frame binding";
    case Failure::pages: return "original page agreement";
    case Failure::resources: return "original resource agreement";
    }
    return "unexpected error";
}
}

int main(int argc, char** argv)
{
    try {
        auto control = argc >= 2 ? std::string_view(argv[1]) : std::string_view{};
        if (argc == 3 && (control == "set-input" || control == "set-input-split")) {
            require(getuid() == 65532 && geteuid() == 65532, Failure::identity);
            check_identity(false);
            return qualify_native_input_pipes(argv[2], control == "set-input-split");
        }
        require(
            argc == 1 || (argc == 2 && (control == "wrong-version" || control == "wrong-offset")),
            Failure::identity);
        require(getuid() == 65532 && geteuid() == 65532, Failure::identity);
        check_identity(control == "wrong-version");
        check_api(control == "wrong-offset", std::make_shared<PrivateLog>());
        require(check_native_layout(), Failure::layout);
        require(check_native_frame(), Failure::frame);
        require(check_native_pages(), Failure::pages);
        require(check_native_resources(), Failure::resources);
        if (auto failure = check_native_payloads()) {
            std::fprintf(stderr, "Native qpdf probe failed (%s).\n", failure);
            return 1;
        }
        if (auto failure = check_native_contents()) {
            std::fprintf(stderr, "Native qpdf probe failed (%s).\n", failure);
            return 1;
        }
        if (auto failure = check_native_syntax()) {
            std::fprintf(stderr, "Native qpdf probe failed (%s).\n", failure);
            return 1;
        }
        if (auto failure = check_native_set()) {
            std::fprintf(stderr, "Native qpdf probe failed (%s).\n", failure);
            return 1;
        }
        std::puts("Native qpdf 12.4.4 public API and layout agreement controls passed.");
        std::puts("Native admitted frame binding and T99 parity controls passed.");
        std::puts("Native original page order, exact geometry and helper agreement controls passed.");
        std::puts("Native original resource declaration and typed page binding controls passed.");
        std::puts("Native unique stream payload and ordered set budget controls passed.");
        std::puts("Native original content occurrences and joined byte bounds passed.");
        std::puts("Native bounded page syntax qualification controls passed.");
        std::puts("Native complete ordered set qualification controls passed.");
        return 0;
    } catch (Failure failure) {
        std::fprintf(stderr, "Native qpdf probe failed (%s).\n", message(failure));
    } catch (...) {
        std::fputs("Native qpdf probe failed (unexpected error).\n", stderr);
    }
    return 1;
}
