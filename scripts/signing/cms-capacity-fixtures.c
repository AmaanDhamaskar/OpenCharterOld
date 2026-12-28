// SPDX-License-Identifier: AGPL-3.0-or-later
#define _POSIX_C_SOURCE 200809L

#include "certificate-test-fixtures.h"
#include "qualification-report.h"

#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <openssl/cms.h>
#include <openssl/err.h>

#define LAST_UTC ((time_t)2524607999)
#define FIRST_GENERALIZED (LAST_UTC + 1)
#define VALID_FROM (LAST_UTC - 86400)
#define VALID_UNTIL (FIRST_GENERALIZED + 86400)

static time_t fixture_time;
static int checking_capacity, capacity_signatures;
static int fail_after_finalization, cleanup_verified;
static unsigned char expected_digest[OC_PDF_SEAL_DIGEST_BYTES];

static CMS_ContentInfo *observed_cms;
static struct {
    const ASN1_OCTET_STRING *value;
    const unsigned char *data;
    int length;
} observed_values[2];

time_t __real_time(time_t *result);
int __real_CMS_final_digest(CMS_ContentInfo *cms, const unsigned char *digest,
                            unsigned int length, BIO *content, unsigned int flags);
void __real_CMS_ContentInfo_free(CMS_ContentInfo *cms);

time_t __wrap_time(time_t *result)
{
    if (fixture_time == 0)
        return __real_time(result);
    if (result != NULL)
        *result = fixture_time;
    return fixture_time;
}

static int all_zero(const unsigned char *data, size_t length)
{
    for (size_t i = 0; i < length; i++)
        if (data[i] != 0)
            return 0;
    return 1;
}

int __wrap_CMS_final_digest(CMS_ContentInfo *cms, const unsigned char *digest,
                            unsigned int length, BIO *content, unsigned int flags)
{
    if (checking_capacity) {
        capacity_signatures++;
        if (length != sizeof(expected_digest) ||
            CRYPTO_memcmp(digest, expected_digest, sizeof(expected_digest)) != 0)
            return 0;
    }
    if (!__real_CMS_final_digest(cms, digest, length, content, flags))
        return 0;

    CMS_SignerInfo *signer = sk_CMS_SignerInfo_value(CMS_get0_SignerInfos(cms), 0);
    if (signer == NULL)
        return 0;
    const ASN1_OCTET_STRING *values[] = {
        CMS_SignerInfo_get0_signature(signer),
        CMS_signed_get0_data_by_OBJ(signer, OBJ_nid2obj(NID_pkcs9_messageDigest),
                                   -3, V_ASN1_OCTET_STRING)
    };
    for (size_t i = 0; i < sizeof(values) / sizeof(values[0]); i++) {
        if (values[i] == NULL || ASN1_STRING_length(values[i]) <= 0)
            return 0;
        const unsigned char *data = ASN1_STRING_get0_data(values[i]);
        if (data == NULL || all_zero(data, (size_t)ASN1_STRING_length(values[i])))
            return 0;
        observed_values[i].value = values[i];
        observed_values[i].data = data;
        observed_values[i].length = ASN1_STRING_length(values[i]);
    }
    observed_cms = cms;
    if (fail_after_finalization) {
        ERR_raise(ERR_LIB_USER, 1);
        return 0;
    }
    return 1;
}

void __wrap_CMS_ContentInfo_free(CMS_ContentInfo *cms)
{
    if (cms != NULL && cms == observed_cms) {
        cleanup_verified = 1;
        for (size_t i = 0; i < sizeof(observed_values) / sizeof(observed_values[0]); i++) {
            const ASN1_OCTET_STRING *value = observed_values[i].value;
            const unsigned char *data = ASN1_STRING_get0_data(value);
            /* Read the original extent only after confirming the pinned setter
             * shrank the value in place. The old last byte is its terminator. */
            cleanup_verified &= ASN1_STRING_length(value) == observed_values[i].length - 1 &&
                                data == observed_values[i].data &&
                                all_zero(data, (size_t)observed_values[i].length);
        }
        observed_cms = NULL;
        OPENSSL_cleanse(observed_values, sizeof(observed_values));
    }
    __real_CMS_ContentInfo_free(cms);
}

struct fixture {
    unsigned char *data;
    int length;
    unsigned char pin[OC_SEAL_FINGERPRINT_BYTES];
    struct oc_certificate_bundle bundle;
};

static int prepare(struct fixture *fixture, const char *password, EVP_PKEY *key,
                   X509 *leaf, X509 *const *issuers, int count)
{
    unsigned int pin_length;
    if (leaf == NULL || !X509_digest(leaf, EVP_sha256(), fixture->pin, &pin_length) ||
        pin_length != sizeof(fixture->pin))
        return 0;
    fixture->length = protected_fixture(password, key, leaf, issuers, count, &fixture->data);
    return fixture->length > 0 &&
           oc_inspect_bundle(fixture->data, (size_t)fixture->length, password,
                             OC_BUNDLE_PASSWORD_BYTES, &fixture->bundle);
}

static void clear_fixture(struct fixture *fixture)
{
    oc_certificate_bundle_clear(&fixture->bundle);
    OPENSSL_clear_free(fixture->data, fixture->length > 0 ? (size_t)fixture->length : 0);
    OPENSSL_cleanse(fixture, sizeof(*fixture));
}

static int issued_size(const struct fixture *fixture, time_t when, size_t *size)
{
    static const unsigned char document_digest[OC_PDF_SEAL_DIGEST_BYTES] = {0x23};
    struct oc_detached_seal issued;
    memset(&issued, 0xa5, sizeof(issued));
    ERR_raise(ERR_LIB_USER, 1);
    cleanup_verified = 0;
    fixture_time = when;
    int accepted = oc_qualify_detached_seal(&fixture->bundle, when, OC_PDF_SEAL_V1,
                                            fixture->pin, sizeof(fixture->pin), document_digest,
                                            sizeof(document_digest), &issued);
    fixture_time = 0;
    *size = issued.length;
    int ok = cleanup_verified && observed_cms == NULL && ERR_peek_error() == 0 &&
             (accepted ? issued.length > 0 && issued.length <= sizeof(issued.der)
                       : all_zero((const unsigned char *)&issued, sizeof(issued)));
    OPENSSL_cleanse(&issued, sizeof(issued));
    return ok;
}

static int expect_capacity(const unsigned char *data, size_t length, const char *password,
                           time_t when, enum oc_pdf_seal_profile profile,
                           const unsigned char *pin, size_t pin_length, size_t expected,
                           int signatures)
{
    size_t upper_bound = SIZE_MAX;
    ERR_raise(ERR_LIB_USER, 1);
    checking_capacity = 1;
    capacity_signatures = 0;
    cleanup_verified = 0;
    int accepted = oc_qualify_seal_capacity(data, length, password, OC_BUNDLE_PASSWORD_BYTES,
                                           when, profile, pin, pin_length, &upper_bound);
    checking_capacity = 0;
    return accepted == (expected != 0) && upper_bound == expected &&
           capacity_signatures == signatures && cleanup_verified == (signatures != 0) &&
           observed_cms == NULL && ERR_peek_error() == 0;
}

static int report_outcome(const struct fixture *fixture, const char *password, time_t when,
                          int expected, int signatures)
{
    struct oc_qualification_report report;
    memset(&report, 0xa5, sizeof(report));
    ERR_raise(ERR_LIB_USER, 1);
    checking_capacity = 1;
    capacity_signatures = 0;
    cleanup_verified = 0;
    int accepted = oc_build_qualification_report(fixture->data, (size_t)fixture->length,
                                                 password, OC_BUNDLE_PASSWORD_BYTES, when,
                                                 OC_PDF_SEAL_V1, fixture->pin, sizeof(fixture->pin),
                                                 &report);
    checking_capacity = 0;
    int ok = accepted == expected && cleanup_verified == (signatures != 0) &&
             capacity_signatures == signatures &&
             observed_cms == NULL && ERR_peek_error() == 0 &&
             (accepted ? report.length > 0
                       : all_zero((const unsigned char *)&report, sizeof(report)));
    OPENSSL_cleanse(&report, sizeof(report));
    return ok;
}

static int matches_measurement(const struct fixture *fixture, const char *password,
                               time_t when, size_t expected, int signatures)
{
    return expect_capacity(fixture->data, (size_t)fixture->length, password, when,
                           OC_PDF_SEAL_V1, fixture->pin, sizeof(fixture->pin), expected,
                           signatures);
}

static int compare_widths(const struct fixture *fixture, const char *password,
                          size_t *increase)
{
    size_t utc_length, generalized_length;
    if (!issued_size(fixture, LAST_UTC, &utc_length) ||
        !issued_size(fixture, FIRST_GENERALIZED, &generalized_length) ||
        utc_length == 0 || generalized_length < utc_length + 2)
        return 0;
    *increase = generalized_length - utc_length;

    fixture_time = LAST_UTC;
    int ok = matches_measurement(fixture, password, LAST_UTC, generalized_length, 1);
    fixture_time = FIRST_GENERALIZED;
    ok = ok && matches_measurement(fixture, password, FIRST_GENERALIZED, generalized_length, 1);
    fixture_time = 0;
    return ok;
}

static int finalization_failure_control(const struct fixture *fixture, const char *password)
{
    size_t size;
    fail_after_finalization = 1;
    int ok = issued_size(fixture, LAST_UTC, &size) && size == 0;
    fixture_time = LAST_UTC;
    ok = ok && matches_measurement(fixture, password, LAST_UTC, 0, 1) &&
         report_outcome(fixture, password, LAST_UTC, 0, 1);
    fixture_time = 0;
    fail_after_finalization = 0;
    return ok;
}

static int local_controls(const char *password, EVP_PKEY *key)
{
    static const unsigned char units[] = "Synthetic organizational unit";
    const char *name = "Synthetic self-signed capacity test leaf";
    int ordinary_width = 0, length_growth = 0;
    for (int length = 1; length <= (int)sizeof(units) - 1; length++) {
        struct fixture fixture = {0};
        X509 *leaf = certificate(key, name, 1, NULL, key, LEAF, VALID_FROM, VALID_UNTIL);
        X509_NAME *subject = leaf == NULL ? NULL : X509_NAME_dup(X509_get_subject_name(leaf));
        size_t increase = 0;
        int ok = subject != NULL &&
                 X509_NAME_add_entry_by_txt(subject, "OU", MBSTRING_ASC, units, length, -1, 0) &&
                 X509_set_subject_name(leaf, subject) && X509_set_issuer_name(leaf, subject) &&
                 X509_sign(leaf, key, EVP_sha256()) > 0 &&
                 prepare(&fixture, password, key, leaf, NULL, 0) &&
                 compare_widths(&fixture, password, &increase);

        if (ok && length == 1) {
            unsigned char wrong_pin[OC_SEAL_FINGERPRINT_BYTES];
            memcpy(wrong_pin, fixture.pin, sizeof(wrong_pin));
            wrong_pin[0] ^= 1;
            ok = finalization_failure_control(&fixture, password) &&
                 expect_capacity(fixture.data, (size_t)fixture.length, password, LAST_UTC,
                                 OC_PDF_SEAL_V1, wrong_pin, sizeof(wrong_pin), 0, 0) &&
                 expect_capacity(fixture.data, (size_t)fixture.length, password, LAST_UTC,
                                 OC_PDF_SEAL_V1, NULL, 0, 0, 0) &&
                 expect_capacity(fixture.data, (size_t)fixture.length, password, LAST_UTC,
                                 OC_PDF_SEAL_V1, fixture.pin, sizeof(fixture.pin) - 1, 0, 0) &&
                 expect_capacity(fixture.data, (size_t)fixture.length, password, LAST_UTC,
                                 0, fixture.pin, sizeof(fixture.pin), 0, 0) &&
                 expect_capacity(fixture.data, (size_t)fixture.length - 1, password, LAST_UTC,
                                 OC_PDF_SEAL_V1, fixture.pin, sizeof(fixture.pin), 0, 0);
            OPENSSL_cleanse(wrong_pin, sizeof(wrong_pin));
        }

        X509_NAME_free(subject);
        X509_free(leaf);
        clear_fixture(&fixture);
        if (!ok)
            return 0;
        ordinary_width |= increase == 2;
        length_growth |= increase > 2;
        if (ordinary_width && length_growth)
            return 1;
    }
    return 0;
}

static X509 *padded_root(EVP_PKEY *key, size_t name_growth, time_t expiry)
{
    /* Each OU contributes its value plus 11 DER bytes within the root name.
     * Keep the existing length widths stable and vary the overall name length. */
    const int unit_bytes = 48;
    const int entry_overhead = 11;
    const int entry_bytes = unit_bytes + entry_overhead;
    unsigned char value[64];
    memset(value, 'x', sizeof(value));
    X509 *root = certificate(key, "Synthetic capacity root", 2, NULL, key, CA, VALID_FROM, expiry);
    X509_NAME *name = root == NULL ? NULL : X509_NAME_dup(X509_get_subject_name(root));
    const size_t count = 140 + name_growth / (size_t)entry_bytes;
    const int remainder = (int)(name_growth % (size_t)entry_bytes);
    int ok = name != NULL;
    for (size_t i = 0; ok && i < count; i++) {
        const int extra = i == 0 && remainder <= entry_overhead ? remainder : 0;
        ok = X509_NAME_add_entry_by_txt(name, "OU", MBSTRING_ASC, value,
                                       unit_bytes + extra, -1, 0);
    }
    if (ok && remainder > entry_overhead)
        ok = X509_NAME_add_entry_by_txt(name, "OU", MBSTRING_ASC, value,
                                       remainder - entry_overhead, -1, 0);
    ok = ok && X509_set_subject_name(root, name) && X509_set_issuer_name(root, name) &&
         X509_sign(root, key, EVP_sha256()) > 0;
    X509_NAME_free(name);
    if (ok)
        return root;
    X509_free(root);
    return NULL;
}

static int replacement_controls(const char *password, EVP_PKEY *key,
                                EVP_PKEY *issuer_key, EVP_PKEY *root_key,
                                size_t *baseline, size_t target)
{
    /* The root name occurs twice in the root and once in the intermediate.
     * The leaf subject occurs only in the leaf and supplies the final 0–2 bytes. */
    const size_t growth = target == 0 ? 0 : target - *baseline;
    const int leaf_growth = (int)(growth % 3);
    char leaf_name[] = "Synthetic capacity leafXX";
    leaf_name[sizeof(leaf_name) - 3 + (size_t)leaf_growth] = '\0';
    X509 *root = padded_root(root_key, growth / 3, VALID_UNTIL);
    X509 *issuer = root == NULL ? NULL : certificate(issuer_key, "Synthetic capacity issuer",
                                      3, root, root_key, CA, VALID_FROM, VALID_UNTIL);
    X509 *leaf = issuer == NULL ? NULL : certificate(key, leaf_name, 4, issuer, issuer_key,
                                                    LEAF, VALID_FROM, VALID_UNTIL);
    X509 *chain[] = {root, issuer};
    struct fixture fixture = {0};
    int ok = prepare(&fixture, password, key, leaf, chain, 2);
    if (ok && target == 0) {
        size_t increase;
        ok = compare_widths(&fixture, password, &increase) &&
             issued_size(&fixture, FIRST_GENERALIZED, baseline) &&
             *baseline > 0 && *baseline < OC_PDF_SEAL_DER_CAPACITY;
    } else if (ok) {
        size_t utc, generalized;
        ok = issued_size(&fixture, LAST_UTC, &utc) &&
             issued_size(&fixture, FIRST_GENERALIZED, &generalized);
        fixture_time = LAST_UTC;
        if (target == OC_PDF_SEAL_DER_CAPACITY)
            ok = ok && utc > 0 && utc < target && generalized == target &&
                 matches_measurement(&fixture, password, LAST_UTC, target, 1) &&
                 report_outcome(&fixture, password, LAST_UTC, 1, 1);
        else
            ok = ok && utc == target - 2 && generalized == 0 &&
                 matches_measurement(&fixture, password, LAST_UTC, 0, 1) &&
                 report_outcome(&fixture, password, LAST_UTC, 0, 1);
        fixture_time = 0;
    }
    clear_fixture(&fixture);
    X509_free(leaf);
    X509_free(issuer);
    X509_free(root);
    return ok;
}

static int expired_member_control(const char *password, EVP_PKEY *key, EVP_PKEY *root_key)
{
    X509 *root = certificate(root_key, "Synthetic expired root", 5, NULL, root_key, CA,
                             VALID_FROM, FIRST_GENERALIZED);
    X509 *leaf = root == NULL ? NULL : certificate(key, "Synthetic unexpired leaf", 6, root,
                                                    root_key, LEAF, VALID_FROM, VALID_UNTIL);
    X509 *chain[] = {root};
    struct fixture fixture = {0};
    fixture_time = LAST_UTC;
    size_t size;
    int ok = prepare(&fixture, password, key, leaf, chain, 1) &&
             issued_size(&fixture, LAST_UTC, &size) && size > 0;
    fixture_time = LAST_UTC;
    ok = ok && matches_measurement(&fixture, password, FIRST_GENERALIZED, 0, 0) &&
         report_outcome(&fixture, password, FIRST_GENERALIZED, 0, 0);
    fixture_time = 0;
    clear_fixture(&fixture);
    X509_free(leaf);
    X509_free(root);
    return ok;
}

int main(void)
{
    static const char qualification_input[] = "OpenCharter document-seal capacity qualification v1";
    char password[OC_BUNDLE_PASSWORD_BYTES + 1] = {0};
    struct stat endpoint;
    unsigned int digest_length;
    size_t baseline = 0;
    EVP_PKEY *local = NULL, *replacement = NULL, *issuer = NULL, *root = NULL;
    int ok = 0;

    if (prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0 ||
        fstat(STDIN_FILENO, &endpoint) != 0 || !S_ISFIFO(endpoint.st_mode) ||
        fstat(STDOUT_FILENO, &endpoint) != 0 || !S_ISFIFO(endpoint.st_mode) ||
        setvbuf(stdin, NULL, _IONBF, 0) != 0 ||
        !OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) ||
        fread(password, 1, sizeof(password) - 1, stdin) != sizeof(password) - 1 ||
        fgetc(stdin) != EOF || ferror(stdin) ||
        !EVP_Digest(qualification_input, sizeof(qualification_input) - 1, expected_digest,
                    &digest_length, EVP_sha256(), NULL) || digest_length != sizeof(expected_digest))
        goto done;

    local = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)3072);
    replacement = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)4096);
    issuer = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    root = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    ok = local != NULL && replacement != NULL && issuer != NULL && root != NULL &&
         local_controls(password, local) &&
         replacement_controls(password, replacement, issuer, root, &baseline, 0) &&
         replacement_controls(password, replacement, issuer, root, &baseline,
                              OC_PDF_SEAL_DER_CAPACITY) &&
         replacement_controls(password, replacement, issuer, root, &baseline,
                              OC_PDF_SEAL_DER_CAPACITY + 1) &&
         expired_member_control(password, replacement, root);

done:
    EVP_PKEY_free(root);
    EVP_PKEY_free(issuer);
    EVP_PKEY_free(replacement);
    EVP_PKEY_free(local);
    OPENSSL_cleanse(password, sizeof(password));
    OPENSSL_cleanse(expected_digest, sizeof(expected_digest));
    ERR_clear_error();
    return ok ? 0 : 1;
}
