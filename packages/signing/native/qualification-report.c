// SPDX-License-Identifier: AGPL-3.0-or-later
#include "qualification-report.h"

#include <stdint.h>
#include <string.h>

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/param_build.h>

static const char report_domain[] = "opencharter:document-seal:qualification-report:v1";
static const char set_domain[] = "opencharter:document-seal:certificate-set:v1";
static const char runtime_profile[] =
    "opencharter:document-seal:runtime:openssl-3.5.10:"
    "809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03:native-static-default-v1";
static const char qualification_policy[] =
    "opencharter:document-seal:qualification-policy:pkcs12-t24-v1:x509-t25-v1:cms-t37-v1:lifetime-capacity-t107-v1";

#define MAX_TIME_SECONDS INT64_C(253402300799)
#define MIN_CERTIFICATE_SECONDS (-INT64_C(62167219200))
#define HASH_BYTES OC_SEAL_FINGERPRINT_BYTES
#define REPORT_HEADER_BYTES (sizeof(report_domain) + 8 + 2 + 4 + 6 * HASH_BYTES)
#define MAX_SET_FRAME_BYTES (sizeof(set_domain) + 1 + 4 * OC_BUNDLE_MAX_CERTIFICATES + OC_BUNDLE_MAX_BYTES)

_Static_assert(sizeof(time_t) >= sizeof(int64_t), "Qualification requires a 64-bit time_t");
_Static_assert(REPORT_HEADER_BYTES + MAX_SET_FRAME_BYTES + 16 * OC_BUNDLE_MAX_CERTIFICATES
               <= OC_QUALIFICATION_REPORT_MAX_BYTES, "Qualification report capacity");

static void write_unsigned(unsigned char *output, uint64_t value, size_t width)
{
    while (width > 0) {
        output[--width] = (unsigned char)value;
        value >>= 8;
    }
}

static int sha256(const void *input, size_t length, unsigned char output[HASH_BYTES])
{
    unsigned int written;
    return EVP_Digest(input, length, output, &written, EVP_sha256(), NULL) &&
           written == HASH_BYTES;
}

size_t oc_frame_certificate_set(const struct oc_public_certificate_der *certificates,
                                size_t count, unsigned char *output, size_t capacity)
{
    if (certificates == NULL || output == NULL || count == 0 || count > OC_BUNDLE_MAX_CERTIFICATES)
        return 0;

    size_t der_bytes = 0;
    for (size_t i = 0; i < count; i++) {
        const struct oc_public_certificate_der *certificate = &certificates[i];
        if (certificate->bytes == NULL || certificate->length == 0 ||
            certificate->length > OC_BUNDLE_MAX_BYTES - der_bytes)
            return 0;
        for (size_t j = 0; j < i; j++) {
            if (certificate->length == certificates[j].length &&
                memcmp(certificate->bytes, certificates[j].bytes, certificate->length) == 0)
                return 0;
        }
        der_bytes += certificate->length;
    }

    size_t frame_length = sizeof(set_domain) + 1 + 4 * count + der_bytes;
    if (frame_length > capacity)
        return 0;

    memcpy(output, set_domain, sizeof(set_domain));
    unsigned char *cursor = output + sizeof(set_domain);
    *cursor++ = (unsigned char)count;
    for (size_t i = 0; i < count; i++) {
        write_unsigned(cursor, certificates[i].length, 4);
        cursor += 4;
        memcpy(cursor, certificates[i].bytes, certificates[i].length);
        cursor += certificates[i].length;
    }
    return frame_length;
}

static int canonical_spki_hash(X509 *leaf, unsigned char output[HASH_BYTES])
{
    EVP_PKEY *source = X509_get0_pubkey(leaf);
    EVP_PKEY_CTX *context = EVP_PKEY_CTX_new_from_name(NULL, "RSA", NULL);
    OSSL_PARAM_BLD *builder = OSSL_PARAM_BLD_new();
    BIGNUM *modulus = NULL, *exponent = NULL;
    OSSL_PARAM *parameters = NULL;
    EVP_PKEY *public_key = NULL;
    unsigned char *der = NULL;
    int ok = 0;

    /* T25 has checked the algorithm, modulus size and public exponent.
     * Rebuild from just n and e to give the identity one SPKI representation. */
    if (source == NULL || context == NULL || builder == NULL ||
        !EVP_PKEY_get_bn_param(source, OSSL_PKEY_PARAM_RSA_N, &modulus) ||
        !EVP_PKEY_get_bn_param(source, OSSL_PKEY_PARAM_RSA_E, &exponent) ||
        !OSSL_PARAM_BLD_push_BN(builder, OSSL_PKEY_PARAM_RSA_N, modulus) ||
        !OSSL_PARAM_BLD_push_BN(builder, OSSL_PKEY_PARAM_RSA_E, exponent))
        goto done;

    parameters = OSSL_PARAM_BLD_to_param(builder);
    if (parameters == NULL || EVP_PKEY_fromdata_init(context) != 1 ||
        EVP_PKEY_fromdata(context, &public_key, EVP_PKEY_PUBLIC_KEY, parameters) != 1)
        goto done;
    int length = i2d_PUBKEY(public_key, &der);
    ok = length > 0 && sha256(der, (size_t)length, output);

done:
    OPENSSL_free(der);
    EVP_PKEY_free(public_key);
    OSSL_PARAM_free(parameters);
    OSSL_PARAM_BLD_free(builder);
    BN_free(modulus);
    BN_free(exponent);
    EVP_PKEY_CTX_free(context);
    return ok;
}

static int utc_seconds(const ASN1_TIME *epoch, const ASN1_TIME *time, int64_t *value)
{
    int days, seconds;
    if (!ASN1_TIME_diff(&days, &seconds, epoch, time))
        return 0;
    *value = (int64_t)days * 86400 + seconds;
    return *value >= MIN_CERTIFICATE_SECONDS && *value <= MAX_TIME_SECONDS;
}

static int encode_path(const struct oc_seal_path *path, time_t when,
                       const unsigned char pin[HASH_BYTES], unsigned char set_hash[HASH_BYTES],
                       unsigned char *output, size_t capacity, size_t *length)
{
    unsigned char *der[OC_BUNDLE_MAX_CERTIFICATES] = {0};
    struct oc_public_certificate_der certificates[OC_BUNDLE_MAX_CERTIFICATES];
    unsigned char leaf_hash[HASH_BYTES];
    ASN1_TIME *epoch = ASN1_TIME_set(NULL, 0);
    int ok = 0;
    if (epoch == NULL || path->count == 0 || path->count > OC_BUNDLE_MAX_CERTIFICATES ||
        capacity < 16 * path->count)
        goto done;

    for (size_t i = 0; i < path->count; i++) {
        int size = i2d_X509(path->certificate[i], &der[i]);
        if (size <= 0)
            goto done;
        certificates[i] = (struct oc_public_certificate_der){der[i], (size_t)size};
    }

    size_t set_length = oc_frame_certificate_set(certificates, path->count, output,
                                                 capacity - 16 * path->count);
    if (set_length == 0 || !sha256(output, set_length, set_hash) ||
        !sha256(certificates[0].bytes, certificates[0].length, leaf_hash) ||
        CRYPTO_memcmp(pin, leaf_hash, sizeof(leaf_hash)) != 0)
        goto done;

    unsigned char *interval = output + set_length;
    for (size_t i = 0; i < path->count; i++) {
        const X509 *certificate = path->certificate[i];
        int64_t start, end;
        if (!utc_seconds(epoch, X509_get0_notBefore(certificate), &start) ||
            !utc_seconds(epoch, X509_get0_notAfter(certificate), &end) ||
            start > when || end <= when)
            goto done;
        write_unsigned(interval, (uint64_t)start, 8);
        write_unsigned(interval + 8, (uint64_t)end, 8);
        interval += 16;
    }
    *length = (size_t)(interval - output);
    ok = 1;

done:
    ASN1_TIME_free(epoch);
    for (size_t i = 0; i < OC_BUNDLE_MAX_CERTIFICATES; i++)
        OPENSSL_free(der[i]);
    return ok;
}

static int encode_report(const unsigned char *snapshot, size_t snapshot_length,
                         const struct oc_seal_path *path, time_t when, size_t upper_bound,
                         const unsigned char pin[HASH_BYTES], struct oc_qualification_report *output)
{
    unsigned char *cursor = output->bytes;
    memcpy(cursor, report_domain, sizeof(report_domain));
    cursor += sizeof(report_domain);
    write_unsigned(cursor, (uint64_t)when * 1000, 8);
    cursor += 8;
    *cursor++ = OC_PDF_SEAL_V1;
    *cursor++ = 1; /* Capacity qualified. */
    write_unsigned(cursor, upper_bound, 4);
    cursor += 4;

    unsigned char *bundle_hash = cursor;
    unsigned char *leaf_hash = bundle_hash + HASH_BYTES;
    unsigned char *spki_hash = leaf_hash + HASH_BYTES;
    unsigned char *runtime_hash = spki_hash + HASH_BYTES;
    unsigned char *policy_hash = runtime_hash + HASH_BYTES;
    unsigned char *set_hash = policy_hash + HASH_BYTES;
    size_t path_length;
    memcpy(leaf_hash, pin, HASH_BYTES);
    if (!sha256(snapshot, snapshot_length, bundle_hash) ||
        !canonical_spki_hash(path->certificate[0], spki_hash) ||
        !sha256(runtime_profile, sizeof(runtime_profile) - 1, runtime_hash) ||
        !sha256(qualification_policy, sizeof(qualification_policy) - 1, policy_hash) ||
        !encode_path(path, when, pin, set_hash, cursor + 6 * HASH_BYTES,
                     sizeof(output->bytes) - REPORT_HEADER_BYTES, &path_length) ||
        !sha256(output->bytes, REPORT_HEADER_BYTES + path_length, output->sha256))
        return 0;

    output->length = REPORT_HEADER_BYTES + path_length;
    return 1;
}

int oc_build_qualification_report(const unsigned char *data, size_t length,
                                  const char *password, size_t password_length,
                                  time_t evaluation_time, enum oc_pdf_seal_profile profile,
                                  const unsigned char *pin, size_t pin_length,
                                  struct oc_qualification_report *output)
{
    struct oc_certificate_bundle bundle = {0};
    struct oc_seal_path path;
    unsigned char *snapshot = NULL;
    char private_pass[OC_BUNDLE_PASSWORD_BYTES] = {0};
    unsigned char exact_pin[HASH_BYTES];
    size_t upper_bound;
    int ok = 0;

    if (output == NULL)
        goto done;
    memset(output, 0, sizeof(*output));
    if (data == NULL || length == 0 || length > OC_BUNDLE_MAX_BYTES ||
        password == NULL || password_length != sizeof(private_pass) ||
        pin == NULL || pin_length != sizeof(exact_pin) ||
        evaluation_time < 0 || evaluation_time > MAX_TIME_SECONDS ||
        profile != OC_PDF_SEAL_V1 ||
        strcmp(OpenSSL_version(OPENSSL_FULL_VERSION_STRING), "3.5.10") != 0)
        goto done;

    snapshot = OPENSSL_memdup(data, length);
    if (snapshot == NULL)
        goto done;
    memcpy(private_pass, password, sizeof(private_pass));
    memcpy(exact_pin, pin, sizeof(exact_pin));
    if (!oc_inspect_exact_bundle(snapshot, length, private_pass, sizeof(private_pass), &bundle) ||
        !oc_qualify_inspected_seal_capacity(&bundle, evaluation_time, profile, exact_pin,
                                            sizeof(exact_pin), &upper_bound, &path))
        goto done;

    ok = encode_report(snapshot, length, &path, evaluation_time, upper_bound, exact_pin, output);

done:
    if (!ok && output != NULL)
        OPENSSL_cleanse(output, sizeof(*output));
    oc_certificate_bundle_clear(&bundle);
    OPENSSL_cleanse(private_pass, sizeof(private_pass));
    OPENSSL_clear_free(snapshot, length);
    ERR_clear_error();
    return ok;
}
