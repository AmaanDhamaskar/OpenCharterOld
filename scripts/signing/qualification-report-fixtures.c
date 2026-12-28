// SPDX-License-Identifier: AGPL-3.0-or-later
#define _POSIX_C_SOURCE 200809L

#include "certificate-test-fixtures.h"
#include "qualification-report.h"

#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <openssl/err.h>

static const unsigned char *private_bundle;
static const unsigned char *private_pass;
static size_t private_bundle_length;
static int bundle_clear, pass_clear, fail_after_encoding;

int __real_oc_inspect_exact_bundle(const unsigned char *data, size_t length,
                                   const char *password, size_t password_length,
                                   struct oc_certificate_bundle *result);
void __real_OPENSSL_cleanse(void *pointer, size_t length);
int __real_EVP_Digest(const void *data, size_t length, unsigned char *output,
                      unsigned int *output_length, const EVP_MD *type, ENGINE *engine);

static int all_zero(const unsigned char *data, size_t length)
{
    for (size_t i = 0; i < length; i++)
        if (data[i] != 0)
            return 0;
    return 1;
}

int __wrap_oc_inspect_exact_bundle(const unsigned char *data, size_t length,
                                   const char *password, size_t password_length,
                                   struct oc_certificate_bundle *result)
{
    private_bundle = data;
    private_bundle_length = length;
    private_pass = (const unsigned char *)password;
    return __real_oc_inspect_exact_bundle(data, length, password, password_length, result);
}

void __wrap_OPENSSL_cleanse(void *pointer, size_t length)
{
    __real_OPENSSL_cleanse(pointer, length);
    if (pointer == private_pass && length == OC_BUNDLE_PASSWORD_BYTES)
        pass_clear = all_zero(pointer, length);
    if (pointer == private_bundle && length == private_bundle_length)
        bundle_clear = all_zero(pointer, length);
}

int __wrap_EVP_Digest(const void *data, size_t length, unsigned char *output,
                      unsigned int *output_length, const EVP_MD *type, ENGINE *engine)
{
    static const char report[] = "opencharter:document-seal:qualification-report:v1";
    if (fail_after_encoding && length > sizeof(report) &&
        memcmp(data, report, sizeof(report)) == 0) {
        memset(output, 0xa5, OC_SEAL_FINGERPRINT_BYTES);
        ERR_raise(ERR_LIB_USER, 1);
        return 0;
    }
    return __real_EVP_Digest(data, length, output, output_length, type, engine);
}

static int set_vector(void)
{
    static const unsigned char first[] = {0x30, 0x03, 0x02, 0x01, 0x01};
    static const unsigned char second[] = {0x30, 0x04, 0x02, 0x02, 0x01, 0x00};
    static const unsigned char expected[] = {
        0x80, 0x29, 0x55, 0x26, 0x1c, 0xf2, 0x78, 0x43, 0x99, 0xd5, 0x2c, 0xc1, 0xc4, 0x4e, 0x9e, 0x8a,
        0x4c, 0xba, 0x11, 0x5c, 0x27, 0x16, 0x61, 0xa1, 0x4d, 0xe1, 0x7b, 0x50, 0x5f, 0x92, 0xa7, 0x8a
    };
    static const unsigned char canonical[] =
        "opencharter:document-seal:certificate-set:v1\0\2"
        "\0\0\0\5\x30\x03\x02\x01\x01\0\0\0\6\x30\x04\x02\x02\x01\x00";
    struct oc_public_certificate_der values[] = {{first, sizeof(first)}, {second, sizeof(second)}};
    unsigned char frame[sizeof(canonical) - 1], digest[OC_SEAL_FINGERPRINT_BYTES];
    unsigned int length;
    if (oc_frame_certificate_set(values, 2, frame, sizeof(frame)) != sizeof(frame) ||
        memcmp(frame, canonical, sizeof(frame)) != 0 ||
        !EVP_Digest(frame, sizeof(frame), digest, &length, EVP_sha256(), NULL) ||
        length != sizeof(expected) || memcmp(digest, expected, sizeof(expected)) != 0 ||
        oc_frame_certificate_set(values, 2, frame, sizeof(frame) - 1) != 0)
        return 0;

    values[1] = values[0];
    return oc_frame_certificate_set(values, 2, frame, sizeof(frame)) == 0 &&
           memcmp(frame, canonical, sizeof(frame)) == 0;
}

static int frame(const void *data, size_t size)
{
    unsigned char header[] = {size >> 24, size >> 16, size >> 8, size};
    return fwrite(header, 1, sizeof(header), stdout) == sizeof(header) &&
           fwrite(data, 1, size, stdout) == size;
}

static int certificate_frame(X509 *certificate)
{
    unsigned char *der = NULL;
    int size = i2d_X509(certificate, &der);
    int ok = size > 0 && frame(der, (size_t)size);
    OPENSSL_free(der);
    return ok;
}

static int build(const unsigned char *data, size_t length, const char *password, time_t when,
                 const unsigned char *pin, struct oc_qualification_report *report, int expected)
{
    private_bundle = private_pass = NULL;
    bundle_clear = pass_clear = 0;
    memset(report, 0xa5, sizeof(*report));
    ERR_raise(ERR_LIB_USER, 1);
    int result = oc_build_qualification_report(data, length, password, OC_BUNDLE_PASSWORD_BYTES,
                                              when, OC_PDF_SEAL_V1, pin,
                                              OC_SEAL_FINGERPRINT_BYTES, report);
    int ok = result == expected && ERR_peek_error() == 0 &&
             private_bundle != NULL && private_bundle != data && bundle_clear &&
             private_pass != NULL && private_pass != (const unsigned char *)password && pass_clear &&
             (expected ? report->length > 0 && report->length <= sizeof(report->bytes) &&
                         all_zero(report->bytes + report->length, sizeof(report->bytes) - report->length)
                       : all_zero((const unsigned char *)report, sizeof(*report)));
    private_bundle = private_pass = NULL;
    return ok;
}

static int negative_controls(const unsigned char *data, size_t length, const char *password,
                             const unsigned char *pin, struct oc_qualification_report *report)
{
    char wrong_password[OC_BUNDLE_PASSWORD_BYTES];
    unsigned char wrong_pin[OC_SEAL_FINGERPRINT_BYTES];
    memcpy(wrong_password, password, sizeof(wrong_password));
    wrong_password[0] = wrong_password[0] == '0' ? '1' : '0';
    memcpy(wrong_pin, pin, sizeof(wrong_pin));
    wrong_pin[0] ^= 1;
    int ok = build(data, length, wrong_password, CHECK_TIME, pin, report, 0) &&
             build(data, length, password, CHECK_TIME, wrong_pin, report, 0) &&
             build(data, length - 1, password, CHECK_TIME, pin, report, 0) &&
             build(data, length, password, CERT_AFTER, pin, report, 0);
    OPENSSL_cleanse(wrong_password, sizeof(wrong_password));

    fail_after_encoding = 1;
    ok = ok && build(data, length, password, CHECK_TIME, pin, report, 0);
    fail_after_encoding = 0;
    return ok;
}

static int reject_non_der(const char *password, EVP_PKEY *key, X509 *certificate)
{
    unsigned char *data = NULL, pin[OC_SEAL_FINGERPRINT_BYTES];
    struct oc_qualification_report report;
    size_t bound = 0;
    unsigned int pin_length;
    int length = X509_sign(certificate, key, EVP_sha256()) > 0 ?
                 protected_fixture(password, key, certificate, NULL, 0, &data) : 0;

    /* Establish that the synthetic certificate still passes the legacy
     * inspection, policy, and capacity checks with its exact leaf pin. */
    int ok = length > 0 && X509_digest(certificate, EVP_sha256(), pin, &pin_length) &&
             pin_length == sizeof(pin) &&
             oc_qualify_seal_capacity(data, (size_t)length, password, OC_BUNDLE_PASSWORD_BYTES,
                                      CHECK_TIME, OC_PDF_SEAL_V1, pin, sizeof(pin), &bound) &&
             build(data, (size_t)length, password, CHECK_TIME, pin, &report, 0);
    OPENSSL_clear_free(data, length > 0 ? (size_t)length : 0);
    OPENSSL_cleanse(&report, sizeof(report));
    return ok;
}

static int exact_der_controls(const char *password, EVP_PKEY *key)
{
    /* A short UTF8String encoded with a nonminimal long-form length. */
    static const unsigned char name_bytes[] = {
        0x30, 0x12, 0x31, 0x10, 0x30, 0x0e, 0x06, 0x03, 0x55, 0x04, 0x03,
        0x0c, 0x81, 0x06, 'S', 'a', 'm', 'p', 'l', 'e'
    };
    const unsigned char *cursor = name_bytes;
    X509_NAME *name = d2i_X509_NAME(NULL, &cursor, sizeof(name_bytes));
    X509 *issuer = certificate(key, "Sample", 7, NULL, key, LEAF, CERT_BEFORE, CERT_AFTER);
    X509 *subject = certificate(key, "Sample", 8, NULL, key, LEAF, CERT_BEFORE, CERT_AFTER);
    X509 *usage = certificate(key, "Sample", 9, NULL, key, LEAF, CERT_BEFORE, CERT_AFTER);
    int ok = 0;
    if (name == NULL || cursor != name_bytes + sizeof(name_bytes) ||
        issuer == NULL || subject == NULL || usage == NULL)
        goto done;

    /* Key usage is a named bit list. Retain seven trailing zero bits. */
    static const unsigned char usage_bytes[] = {0x03, 0x02, 0x00, 0x80};
    X509_EXTENSION *extension = X509_get_ext(usage, X509_get_ext_by_NID(usage, NID_key_usage, -1));
    ok = extension != NULL &&
         ASN1_OCTET_STRING_set(X509_EXTENSION_get_data(extension), usage_bytes, sizeof(usage_bytes)) &&
         X509_set_issuer_name(issuer, name) && X509_set_subject_name(subject, name) &&
         reject_non_der(password, key, issuer) && reject_non_der(password, key, subject) &&
         reject_non_der(password, key, usage);

done:
    X509_free(usage);
    X509_free(subject);
    X509_free(issuer);
    X509_NAME_free(name);
    return ok;
}

static int evaluation_time_control(const unsigned char *data, size_t length, const char *password,
                                   const unsigned char *pin, const struct oc_qualification_report *original)
{
    struct oc_qualification_report repeated;
    int ok = build(data, length, password, CHECK_TIME, pin, &repeated, 1) &&
             repeated.length == original->length &&
             memcmp(repeated.bytes, original->bytes, repeated.length) == 0 &&
             memcmp(repeated.sha256, original->sha256, sizeof(repeated.sha256)) == 0 &&
             build(data, length, password, CHECK_TIME + 1, pin, &repeated, 1) &&
             repeated.length == original->length &&
             memcmp(repeated.sha256, original->sha256, sizeof(repeated.sha256)) != 0;
    OPENSSL_cleanse(&repeated, sizeof(repeated));
    return ok;
}

static int emit_case(const struct oc_qualification_report *report, const unsigned char *bundle_hash,
                     size_t bound, X509 *leaf, X509 *const *ordered, int count)
{
    /* Only exact report bytes and independent public observations leave the fixture. */
    unsigned char bound_bytes[4] = {bound >> 24, bound >> 16, bound >> 8, bound};
    int ok = frame(report->bytes, report->length) &&
             frame(report->sha256, sizeof(report->sha256)) &&
             frame(bundle_hash, OC_SEAL_FINGERPRINT_BYTES) &&
             frame(bound_bytes, sizeof(bound_bytes)) && certificate_frame(leaf);
    for (int i = 0; ok && i < count; i++)
        ok = certificate_frame(ordered[i]);
    return ok;
}

static int observe_case(const char *password, EVP_PKEY *key, X509 *leaf, X509 *const *supplied,
                        X509 *const *ordered, int count, int negative, int requalify)
{
    unsigned char *data = NULL;
    struct oc_qualification_report report;
    unsigned char pin[OC_SEAL_FINGERPRINT_BYTES], bundle_hash[OC_SEAL_FINGERPRINT_BYTES];
    unsigned int pin_length;
    size_t bound = 0, hash_length;
    int length = protected_fixture(password, key, leaf, supplied, count, &data);
    int ok = length > 0 && X509_digest(leaf, EVP_sha256(), pin, &pin_length) &&
             pin_length == sizeof(pin) &&
             EVP_Q_digest(NULL, "SHA256", NULL, data, (size_t)length, bundle_hash, &hash_length) &&
             hash_length == sizeof(bundle_hash) &&
             oc_qualify_seal_capacity(data, (size_t)length, password, OC_BUNDLE_PASSWORD_BYTES,
                                      CHECK_TIME, OC_PDF_SEAL_V1, pin, sizeof(pin), &bound) &&
             (!negative || negative_controls(data, (size_t)length, password, pin, &report)) &&
             build(data, (size_t)length, password, CHECK_TIME, pin, &report, 1) &&
             (!negative || evaluation_time_control(data, (size_t)length, password, pin, &report)) &&
             emit_case(&report, bundle_hash, bound, leaf, ordered, count);
    /* Evaluate the same protected bytes again before releasing the bundle. */
    if (ok && requalify)
        ok = oc_qualify_seal_capacity(data, (size_t)length, password, OC_BUNDLE_PASSWORD_BYTES,
                                     CHECK_TIME + 1, OC_PDF_SEAL_V1, pin, sizeof(pin), &bound) &&
             build(data, (size_t)length, password, CHECK_TIME + 1, pin, &report, 1) &&
             emit_case(&report, bundle_hash, bound, leaf, ordered, count);
    OPENSSL_clear_free(data, length > 0 ? (size_t)length : 0);
    OPENSSL_cleanse(&report, sizeof(report));
    return ok;
}

static X509 *equivalent_self_signed(EVP_PKEY *key)
{
    static const unsigned char rendered_issuer[] = " SYNTHETIC  REPORT EQUIVALENT ";
    X509 *leaf = certificate(key, "Synthetic report equivalent", 10, NULL, key, LEAF,
                             -1, CERT_AFTER);
    X509_NAME *issuer = X509_NAME_new();
    int ok = leaf != NULL && issuer != NULL &&
             X509_NAME_add_entry_by_txt(issuer, "CN", V_ASN1_PRINTABLESTRING,
                                        rendered_issuer, -1, -1, 0) &&
             X509_NAME_cmp(issuer, X509_get_subject_name(leaf)) == 0 &&
             X509_set_issuer_name(leaf, issuer) &&
             X509_sign(leaf, key, EVP_sha256()) > 0;
    X509_NAME_free(issuer);
    if (ok)
        return leaf;
    X509_free(leaf);
    return NULL;
}

int main(void)
{
    char password[OC_BUNDLE_PASSWORD_BYTES + 1] = {0};
    struct stat endpoint;
    EVP_PKEY *key = NULL, *issuer_key = NULL, *root_key = NULL;
    X509 *local = NULL, *equivalent = NULL, *root = NULL, *alt_root = NULL;
    X509 *issuer = NULL, *leaf = NULL, *reissued = NULL;
    int ok = 0;
    if (prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0 ||
        fstat(STDIN_FILENO, &endpoint) != 0 || !S_ISFIFO(endpoint.st_mode) ||
        fstat(STDOUT_FILENO, &endpoint) != 0 || !S_ISFIFO(endpoint.st_mode) ||
        setvbuf(stdin, NULL, _IONBF, 0) != 0 ||
        !OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) ||
        fread(password, 1, sizeof(password) - 1, stdin) != sizeof(password) - 1 ||
        fgetc(stdin) != EOF || ferror(stdin) || !set_vector())
        goto done;

    key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)3072);
    issuer_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    root_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    if (key == NULL || issuer_key == NULL || root_key == NULL)
        goto done;
    local = certificate(key, "Synthetic report self-signed", 1, NULL, key, LEAF, -1, CERT_AFTER);
    equivalent = equivalent_self_signed(key);
    root = certificate(root_key, "Synthetic report root", 2, NULL, root_key, CA,
                       CERT_BEFORE - 86400, CERT_AFTER + 86400);
    alt_root = certificate(root_key, "Synthetic report root", 3, NULL, root_key, CA,
                           CERT_BEFORE - 86400, CERT_AFTER + 86400);
    if (root == NULL || alt_root == NULL || equivalent == NULL)
        goto done;
    issuer = certificate(issuer_key, "Synthetic report issuer", 4, root, root_key, CA,
                         CERT_BEFORE - 43200, CERT_AFTER + 43200);
    if (issuer == NULL)
        goto done;
    leaf = certificate(key, "Synthetic report leaf", 5, issuer, issuer_key, LEAF, CERT_BEFORE, CERT_AFTER);
    reissued = certificate(key, "Synthetic report leaf", 6, issuer, issuer_key, LEAF, CERT_BEFORE, CERT_AFTER);
    X509 *ordered[] = {issuer, root};
    X509 *reordered[] = {root, issuer};
    X509 *altered[] = {issuer, alt_root};
    ok = exact_der_controls(password, key) &&
         observe_case(password, key, local, NULL, NULL, 0, 1, 0) &&
         observe_case(password, key, equivalent, NULL, NULL, 0, 0, 0) &&
         observe_case(password, key, leaf, ordered, ordered, 2, 0, 1) &&
         observe_case(password, key, leaf, reordered, ordered, 2, 0, 0) &&
         observe_case(password, key, leaf, ordered, ordered, 2, 0, 0) &&
         observe_case(password, key, leaf, altered, altered, 2, 0, 0) &&
         observe_case(password, key, reissued, ordered, ordered, 2, 0, 0);

done:
    X509_free(reissued);
    X509_free(leaf);
    X509_free(issuer);
    X509_free(alt_root);
    X509_free(root);
    X509_free(equivalent);
    X509_free(local);
    EVP_PKEY_free(root_key);
    EVP_PKEY_free(issuer_key);
    EVP_PKEY_free(key);
    OPENSSL_cleanse(password, sizeof(password));
    ERR_clear_error();
    return ok ? 0 : 1;
}
