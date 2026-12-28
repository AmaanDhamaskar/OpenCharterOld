#include "certificate-policy.h"

#include <string.h>

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/x509v3.h>

#define SEAL_RSA_MIN_BITS 3072
#define ISSUER_RSA_MIN_BITS 2048
#define KEY_ID_MAX_BYTES 64

static int null_algorithm(const X509_ALGOR *algorithm)
{
    const ASN1_OBJECT *oid;
    int parameter_type;
    X509_ALGOR_get0(&oid, &parameter_type, NULL, algorithm);
    return parameter_type == V_ASN1_NULL ? OBJ_obj2nid(oid) : NID_undef;
}

static int rsa_profile(EVP_PKEY *key, int minimum_bits)
{
    BIGNUM *exponent = NULL;
    int ok = key != NULL && EVP_PKEY_is_a(key, "RSA") &&
             EVP_PKEY_get_bits(key) >= minimum_bits && EVP_PKEY_get_bits(key) <= OC_SEAL_RSA_MAX_BITS &&
             EVP_PKEY_get_bn_param(key, OSSL_PKEY_PARAM_RSA_E, &exponent) &&
             BN_is_word(exponent, 65537);
    BN_free(exponent);
    return ok;
}

static int valid_key_id(const ASN1_OCTET_STRING *id)
{
    return id != NULL && ASN1_STRING_length(id) > 0 &&
           ASN1_STRING_length(id) <= KEY_ID_MAX_BYTES;
}

static int valid_extension_value(int nid, const void *value, int ca)
{
    switch (nid) {
    case NID_basic_constraints: {
        const BASIC_CONSTRAINTS *constraints = value;
        int64_t path_length;
        return (constraints->ca != 0) == ca &&
               (constraints->pathlen == NULL ||
                (ca && ASN1_INTEGER_get_int64(&path_length, constraints->pathlen) &&
                 path_length >= 0));
    }
    case NID_key_usage: {
        const ASN1_BIT_STRING *usage = value;
        if (ASN1_STRING_length(usage) != 1)
            return 0;
        unsigned char bits = ASN1_STRING_get0_data(usage)[0];
        return ca ? bits == KU_KEY_CERT_SIGN || bits == (KU_KEY_CERT_SIGN | KU_CRL_SIGN)
                  : bits == KU_DIGITAL_SIGNATURE;
    }
    case NID_subject_key_identifier:
        return valid_key_id(value);
    case NID_authority_key_identifier: {
        const AUTHORITY_KEYID *authority = value;
        return valid_key_id(authority->keyid) && authority->issuer == NULL &&
               authority->serial == NULL;
    }
    default:
        return 0;
    }
}

static int valid_extension(X509_EXTENSION *extension, int nid, int ca)
{
    int critical = X509_EXTENSION_get_critical(extension);
    if (nid == NID_basic_constraints || nid == NID_key_usage) {
        if (!critical)
            return 0;
    } else if (critical || (nid != NID_subject_key_identifier && nid != NID_authority_key_identifier)) {
        return 0;
    }

    const X509V3_EXT_METHOD *method = X509V3_EXT_get(extension);
    if (method == NULL || method->it == NULL)
        return 0;
    const ASN1_ITEM *item = ASN1_ITEM_ptr(method->it);
    const ASN1_OCTET_STRING *encoded = X509_EXTENSION_get_data(extension);
    const unsigned char *start = ASN1_STRING_get0_data(encoded);
    int length = ASN1_STRING_length(encoded);
    if (start == NULL || length <= 0)
        return 0;

    const unsigned char *cursor = start;
    ASN1_VALUE *value = ASN1_item_d2i(NULL, &cursor, length, item);
    unsigned char *canonical = NULL;
    int ok = value != NULL && cursor == start + length && valid_extension_value(nid, value, ca) &&
             ASN1_item_i2d(value, &canonical, item) == length &&
             memcmp(start, canonical, (size_t)length) == 0;
    OPENSSL_free(canonical);
    ASN1_item_free(value, item);
    return ok;
}

static int valid_extensions(X509 *certificate, int ca)
{
    int count = X509_get_ext_count(certificate);
    if (count < 2 || count > 4 ||
        X509_get_ext_by_NID(certificate, NID_basic_constraints, -1) < 0 ||
        X509_get_ext_by_NID(certificate, NID_key_usage, -1) < 0)
        return 0;

    for (int i = 0; i < count; i++) {
        X509_EXTENSION *extension = X509_get_ext(certificate, i);
        int nid = OBJ_obj2nid(X509_EXTENSION_get_object(extension));
        if (X509_get_ext_by_NID(certificate, nid, i) >= 0 || !valid_extension(extension, nid, ca))
            return 0;
    }
    return 1;
}

static int valid_certificate(X509 *certificate, int ca, time_t when)
{
    const ASN1_BIT_STRING *issuer_id, *subject_id;
    if (certificate == NULL || X509_get_version(certificate) != X509_VERSION_3 ||
        X509_NAME_entry_count(X509_get_subject_name(certificate)) <= 0 ||
        X509_NAME_entry_count(X509_get_issuer_name(certificate)) <= 0 ||
        X509_cmp_time(X509_get0_notBefore(certificate), &when) != -1 ||
        X509_cmp_time(X509_get0_notAfter(certificate), &when) != 1)
        return 0;

    const ASN1_INTEGER *serial = X509_get0_serialNumber(certificate);
    int serial_length = ASN1_STRING_length(serial);
    X509_get0_uids(certificate, &issuer_id, &subject_id);
    if (serial_length <= 0 || serial_length > 20 ||
        ASN1_STRING_type(serial) != V_ASN1_INTEGER || ASN1_STRING_get0_data(serial)[0] == 0 ||
        issuer_id != NULL || subject_id != NULL || !valid_extensions(certificate, ca))
        return 0;

    const X509_ALGOR *signature;
    X509_get0_signature(NULL, &signature, certificate);
    int signature_nid = null_algorithm(signature);
    if ((signature_nid != NID_sha256WithRSAEncryption &&
         signature_nid != NID_sha384WithRSAEncryption &&
         signature_nid != NID_sha512WithRSAEncryption) ||
        X509_ALGOR_cmp(signature, X509_get0_tbs_sigalg(certificate)) != 0)
        return 0;

    X509_ALGOR *public_algorithm;
    return X509_PUBKEY_get0_param(NULL, NULL, NULL, &public_algorithm,
                                 X509_get_X509_PUBKEY(certificate)) &&
           null_algorithm(public_algorithm) == NID_rsaEncryption &&
           rsa_profile(X509_get0_pubkey(certificate), ca ? ISSUER_RSA_MIN_BITS : SEAL_RSA_MIN_BITS);
}

static int valid_public_key(X509 *certificate)
{
    EVP_PKEY_CTX *context = EVP_PKEY_CTX_new_from_pkey(NULL, X509_get0_pubkey(certificate), NULL);
    int ok = context != NULL && EVP_PKEY_public_check(context) == 1;
    EVP_PKEY_CTX_free(context);
    return ok;
}

static int valid_private_key(const struct oc_certificate_bundle *bundle)
{
    if (!rsa_profile(bundle->key, SEAL_RSA_MIN_BITS) ||
        X509_check_private_key(bundle->leaf, bundle->key) != 1)
        return 0;

    EVP_PKEY_CTX *context = EVP_PKEY_CTX_new_from_pkey(NULL, bundle->key, NULL);
    int ok = context != NULL && EVP_PKEY_public_check(context) == 1 &&
             EVP_PKEY_private_check(context) == 1 && EVP_PKEY_pairwise_check(context) == 1;
    EVP_PKEY_CTX_free(context);
    return ok;
}

static int self_issued(const X509 *certificate)
{
    return X509_NAME_cmp(X509_get_subject_name(certificate), X509_get_issuer_name(certificate)) == 0;
}

/* Make the single candidate path explicit before handing it to OpenSSL. */
static int order_chain(X509 *leaf, const STACK_OF(X509) *supplied, X509 **ordered, int count)
{
    unsigned int used = 0;
    X509 *child = leaf;
    for (int i = 0; i < count; i++) {
        if (self_issued(child))
            return 0;

        int match = -1;
        for (int j = 0; j < count; j++) {
            X509 *candidate = sk_X509_value(supplied, j);
            if (X509_NAME_cmp(X509_get_issuer_name(child), X509_get_subject_name(candidate)) == 0) {
                if (match >= 0)
                    return 0;
                match = j;
            }
        }
        if (match < 0 || (used & (1U << match)) != 0)
            return 0;
        used |= 1U << match;
        child = ordered[i] = sk_X509_value(supplied, match);
    }
    return self_issued(child);
}

static int verify_path(X509 *leaf, X509 *const *ordered, int count, time_t when)
{
    if (count == 0)
        return X509_self_signed(leaf, 1) == 1;

    if (X509_self_signed(ordered[count - 1], 1) != 1)
        return 0;

    X509_STORE *store = X509_STORE_new();
    X509_STORE_CTX *context = X509_STORE_CTX_new();
    STACK_OF(X509) *intermediates = sk_X509_new_null();
    int ok = 0;
    if (store == NULL || context == NULL || intermediates == NULL ||
        !X509_STORE_add_cert(store, ordered[count - 1]))
        goto done;
    for (int i = 0; i < count - 1; i++) {
        if (!sk_X509_push(intermediates, ordered[i]))
            goto done;
    }
    if (X509_STORE_CTX_init(context, store, leaf, intermediates) != 1)
        goto done;

    X509_VERIFY_PARAM *parameters = X509_STORE_CTX_get0_param(context);
    X509_VERIFY_PARAM_set_time(parameters, when);
    X509_VERIFY_PARAM_set_depth(parameters, OC_BUNDLE_MAX_CERTIFICATES - 2);
    X509_VERIFY_PARAM_set_auth_level(parameters, 2);
    if (!X509_VERIFY_PARAM_set_flags(parameters, X509_V_FLAG_X509_STRICT) ||
        X509_verify_cert(context) != 1)
        goto done;

    const STACK_OF(X509) *verified = X509_STORE_CTX_get0_chain(context);
    if (sk_X509_num(verified) != count + 1 || X509_cmp(sk_X509_value(verified, 0), leaf) != 0)
        goto done;
    for (int i = 0; i < count; i++) {
        if (X509_cmp(sk_X509_value(verified, i + 1), ordered[i]) != 0)
            goto done;
    }
    ok = 1;

done:
    X509_STORE_CTX_free(context);
    sk_X509_free(intermediates);
    X509_STORE_free(store);
    return ok;
}

int oc_check_seal_certificate_path(const struct oc_certificate_bundle *bundle,
                              time_t verification_time,
                              const unsigned char *expected, size_t expected_length,
                              unsigned char output[OC_SEAL_FINGERPRINT_BYTES],
                                   struct oc_seal_path *path)
{
    unsigned char digest[OC_SEAL_FINGERPRINT_BYTES];
    unsigned int digest_length;
    X509 *ordered[OC_BUNDLE_MAX_CERTIFICATES - 1];
    int ok = 0;
    if (path != NULL)
        *path = (struct oc_seal_path){0};
    if (output == NULL || bundle == NULL ||
        (expected == NULL ? expected_length != 0 : expected_length != sizeof(digest)) ||
        !valid_certificate(bundle->leaf, 0, verification_time))
        goto done;

    int count = bundle->chain == NULL ? 0 : sk_X509_num(bundle->chain);
    if (count < 0 || count >= OC_BUNDLE_MAX_CERTIFICATES)
        goto done;
    for (int i = 0; i < count; i++) {
        X509 *issuer = sk_X509_value(bundle->chain, i);
        if (!valid_certificate(issuer, 1, verification_time) || !valid_public_key(issuer))
            goto done;
    }

    if (!X509_digest(bundle->leaf, EVP_sha256(), digest, &digest_length) ||
        digest_length != sizeof(digest) ||
        (expected != NULL && CRYPTO_memcmp(expected, digest, sizeof(digest)) != 0) ||
        !order_chain(bundle->leaf, bundle->chain, ordered, count) ||
        !verify_path(bundle->leaf, ordered, count, verification_time) ||
        !valid_private_key(bundle))
        goto done;

    if (path != NULL) {
        path->certificate[0] = bundle->leaf;
        for (int i = 0; i < count; i++)
            path->certificate[i + 1] = ordered[i];
        path->count = (size_t)count + 1;
    }
    ok = 1;

done:
    if (output != NULL) {
        if (ok)
            memcpy(output, digest, sizeof(digest));
        else
            memset(output, 0, sizeof(digest));
    }
    ERR_clear_error();
    return ok;
}

int oc_check_seal_certificate(const struct oc_certificate_bundle *bundle,
                              time_t verification_time,
                              const unsigned char *expected, size_t expected_length,
                              unsigned char output[OC_SEAL_FINGERPRINT_BYTES])
{
    return oc_check_seal_certificate_path(bundle, verification_time, expected, expected_length,
                                          output, NULL);
}
